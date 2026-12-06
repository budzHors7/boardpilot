#include "boardpilot_protocol.h"
#include <stdio.h>
#include <string.h>
#define JSMN_STATIC
#define JSMN_STRICT
#include "jsmn.h"

#define CAPS "\"capabilities\":{\"led.rgb\":false,\"usb.pio\":false,\"firmware.uf2\":true}," \
             "\"resources\":{\"nativeUsbRole\":\"device\",\"pioUsbRole\":\"inactive\"},\"maxFrameBytes\":4096"
#define IDENTITY "\"boardId\":\"" BOARDPILOT_BOARD_ID "\""
#define VERSION "\"firmware\":\"0.1.0\",\"flashBytes\":2097152"

typedef struct { const uint8_t *p, *end; } cursor;
typedef enum { OTHER, V = 1, ID = 2, METHOD = 4, PARAMS = 8 } field;
typedef struct {
    bp_id id, method;
    unsigned seen;
    bool bad_args, wrong_version, ambiguous_id;
} request;

static bool equal(const bp_id *s, const char *literal) {
    return s->size == strlen(literal) && memcmp(s->bytes, literal, s->size) == 0;
}

static void append(bp_id *s, uint8_t byte) {
    if (s->size < BP_ID_BYTES) s->bytes[s->size] = byte;
    ++s->size; // The full length distinguishes an overlong value from a valid prefix.
}

static unsigned hex4(const uint8_t *s) {
    unsigned value = 0;
    for (size_t i = 0; i < 4; ++i) {
        unsigned digit = s[i] <= '9' ? s[i] - '0' : (s[i] | 32) - 'a' + 10;
        value = value * 16 + digit;
    }
    return value;
}

static void encode_scalar(bp_id *s, unsigned cp) {
    if (cp < 0x80) {
        append(s, (uint8_t)cp);
        return;
    }
    unsigned shift = cp < 0x800 ? 6 : cp < 0x10000 ? 12 : 18;
    unsigned lead = shift == 6 ? 0xc0 : shift == 12 ? 0xe0 : 0xf0;
    append(s, (uint8_t)(lead | (cp >> shift)));
    while (shift) {
        shift -= 6;
        append(s, (uint8_t)(0x80 | ((cp >> shift) & 63)));
    }
}

static bool read_utf8(cursor *c, uint8_t lead, bp_id *s) {
    if (lead < 0xc2 || lead > 0xf4) return false;
    unsigned n = lead < 0xe0 ? 1 : lead < 0xf0 ? 2 : 3;
    unsigned cp = lead & (0x7f >> (n + 1));
    if ((size_t)(c->end - c->p) < n) return false;
    for (unsigned i = 0; i < n; ++i) {
        uint8_t x = *c->p++;
        if ((x & 0xc0) != 0x80) return false;
        cp = (cp << 6) | (x & 63);
    }
    if ((n == 2 && cp < 0x800) || (n == 3 && cp < 0x10000) ||
        (cp >= 0xd800 && cp <= 0xdfff) || cp > 0x10ffff) return false;
    encode_scalar(s, cp);
    return true;
}

// Tokenize one string at a time. An invalid suffix cannot erase an already read ID.
// jsmn checks JSON escapes. Scalar validation below also covers unescaped UTF-8.
static bool read_string(cursor *frame, bp_id *s) {
    const uint8_t *start = frame->p++;
    while (frame->p < frame->end && *frame->p != '"') {
        if (*frame->p++ == '\\' && frame->p < frame->end) ++frame->p;
    }
    if (frame->p == frame->end) return false;
    cursor body = {start + 1, frame->p++};
    jsmn_parser parser;
    jsmntok_t token;
    jsmn_init(&parser);
    size_t length = (size_t)(frame->p - start);
    if (jsmn_parse(&parser, (const char *)start, length, &token, 1) != 1 ||
        token.type != JSMN_STRING || token.end != (int)length - 1) return false;
    s->size = 0;
    while (body.p < body.end) {
        uint8_t b = *body.p++;
        if (b < 32) return false;
        if (b >= 0x80) {
            if (!read_utf8(&body, b, s)) return false;
        } else if (b != '\\') {
            append(s, b);
        } else {
            b = *body.p++;
            if (b != 'u') {
                static const char escapes[] = "bfnrt";
                static const char values[] = "\b\f\n\r\t";
                const char *match = strchr(escapes, b);
                append(s, match ? (uint8_t)values[match - escapes] : b);
                continue;
            }
            unsigned cp = hex4(body.p);
            body.p += 4;
            if (cp >= 0xd800 && cp <= 0xdbff) {
                if (body.end - body.p < 6 || body.p[0] != '\\' || body.p[1] != 'u') return false;
                unsigned low = hex4(body.p + 2);
                if (low < 0xdc00 || low > 0xdfff) return false;
                cp = 0x10000 + ((cp - 0xd800) << 10) + low - 0xdc00;
                body.p += 6;
            } else if (cp >= 0xdc00 && cp <= 0xdfff) return false;
            encode_scalar(s, cp);
        }
    }
    return true;
}

static void whitespace(cursor *c) {
    while (c->p < c->end && (*c->p == ' ' || *c->p == '\t' || *c->p == '\r')) ++c->p;
}

static bool take(cursor *c, uint8_t ch) {
    if (c->p == c->end || *c->p != ch) return false;
    ++c->p;
    return true;
}

static bool digits(cursor *c) {
    const uint8_t *start = c->p;
    while (c->p < c->end && *c->p >= '0' && *c->p <= '9') ++c->p;
    return c->p != start;
}

static bool number(cursor *c) {
    take(c, '-');
    if (!take(c, '0') && !digits(c)) return false;
    if (take(c, '.') && !digits(c)) return false;
    if (take(c, 'e') || take(c, 'E')) {
        if (!take(c, '+')) take(c, '-');
        return digits(c);
    }
    return true;
}

static field get_field(const bp_id *key) {
    if (equal(key, "v")) return V;
    if (equal(key, "id")) return ID;
    if (equal(key, "method")) return METHOD;
    if (equal(key, "params")) return PARAMS;
    return OTHER;
}

typedef enum { FIRST_KEY, KEY, COLON, VALUE, FIRST_ITEM, ITEM, OBJECT_END, ARRAY_END } phase;

static bool parse_request(cursor c, request *r) {
    // At most one push per input byte. Kept off the MCU stack; one CDC reader owns it.
    static uint8_t states[BP_MAX_FRAME];
    whitespace(&c);
    if (!take(&c, '{')) return false;
    size_t depth = 1;
    states[0] = FIRST_KEY;
    field key = OTHER;
    while (depth) {
        whitespace(&c);
        if (c.p == c.end) return false;
        uint8_t *state = &states[depth - 1];
        bp_id string = {0};
        if (*state == OBJECT_END || *state == ARRAY_END) {
            if (take(&c, *state == OBJECT_END ? '}' : ']')) --depth;
            else if (take(&c, ',')) *state = *state == OBJECT_END ? KEY : ITEM;
            else return false;
            continue;
        }
        if (*state == FIRST_KEY || *state == KEY) {
            if (*state == FIRST_KEY && take(&c, '}')) { --depth; continue; }
            if (*c.p != '"' || !read_string(&c, &string)) return false;
            if (depth == 1) {
                key = get_field(&string);
                if (key == OTHER || (r->seen & key)) r->bad_args = true;
                if (key == ID && (r->seen & ID)) r->ambiguous_id = true;
                r->seen |= key;
            }
            *state = COLON;
            continue;
        }
        if (*state == COLON) {
            if (!take(&c, ':')) return false;
            *state = VALUE;
            continue;
        }
        if (*state == FIRST_ITEM && take(&c, ']')) { --depth; continue; }
        const uint8_t *start = c.p;
        bool object = take(&c, '{');
        bool array = !object && take(&c, '[');
        if (!object && !array) {
            if (*start == '"') {
                if (!read_string(&c, &string)) return false;
            } else if (*start == 't' || *start == 'f' || *start == 'n') {
                const char *literal = *start == 't' ? "true" : *start == 'f' ? "false" : "null";
                size_t n = strlen(literal);
                if ((size_t)(c.end - c.p) < n || memcmp(c.p, literal, n) != 0) return false;
                c.p += n;
            } else if (!number(&c)) return false;
        }
        if (depth == 1) {
            if (key == V) {
                if (*start == '-' || (*start >= '0' && *start <= '9')) r->wrong_version = c.p - start != 1 || *start != '1';
                else r->bad_args = true;
            } else if (key == ID) {
                if (*start == '"' && string.size && string.size <= BP_ID_BYTES) r->id = string;
            } else if (key == METHOD) {
                if (*start != '"' || !string.size) r->bad_args = true;
                else r->method = string;
            } else if (key == PARAMS) {
                whitespace(&c);
                if (!object || c.p == c.end || *c.p != '}') r->bad_args = true;
            }
        }
        // Each container records whether its next delimiter is '}' or ']'.
        *state = *state == FIRST_ITEM || *state == ITEM ? ARRAY_END : OBJECT_END;
        if (object || array) states[depth++] = object ? FIRST_KEY : FIRST_ITEM;
    }
    whitespace(&c);
    return c.p == c.end;
}

static bp_event dispatch(bp_session *s) {
    request r = {0};
    cursor line = {(const uint8_t *)s->line, (const uint8_t *)s->line + s->used};
    bool valid = parse_request(line, &r);
    if (!r.id.size || r.ambiguous_id) return BP_SILENT;
    const char *code = NULL, *message = NULL, *result = NULL;
    bool prepare = false;
    if (s->oversized) { code = "frame_too_large"; message = "Frame exceeds 4096 bytes"; }
    else if (!valid) { code = "invalid_json"; message = "Invalid UTF-8 JSON"; }
    else if (r.bad_args || r.seen != (V | ID | METHOD | PARAMS)) { code = "invalid_argument"; message = "Invalid request envelope"; }
    else if (r.wrong_version) { code = "version_mismatch"; message = "Expected protocol version 1"; }
    else if (equal(&r.method, "hello")) result = "{\"chip\":\"RP2350A\"," IDENTITY ",\"boardRevision\":null," VERSION ",\"transports\":[\"usb\"]," CAPS "}";
    else if (equal(&r.method, "capabilities.get")) result = "{" CAPS "}";
    else if (equal(&r.method, "state.get")) result = "{\"status\":\"ready\"}";
    else if (equal(&r.method, "firmware.status")) result = "{" IDENTITY "," VERSION "}";
    else if (equal(&r.method, "firmware.prepare")) {
        for (size_t i = 0; i < BP_RECENT_IDS; ++i) {
            if (s->recent[i].size == r.id.size && memcmp(s->recent[i].bytes, r.id.bytes, r.id.size) == 0) {
                code = "duplicate_request"; message = "Prepare request already acknowledged"; break;
            }
        }
        if (!code) {
            s->recent[s->next_id] = r.id;
            s->next_id = (s->next_id + 1) % BP_RECENT_IDS;
            result = "{\"rebootingTo\":\"bootsel\"}";
            prepare = true;
        }
    } else { code = "unsupported"; message = "Unknown method"; }

    char id[BP_ID_BYTES * 6 + 1], *out = id;
    for (size_t i = 0; i < r.id.size; ++i) {
        uint8_t byte = r.id.bytes[i];
        if (byte < 32) { snprintf(out, 7, "\\u%04x", (unsigned)byte); out += 6; }
        else {
            if (byte == '\\' || byte == '"') *out++ = '\\';
            *out++ = (char)byte;
        }
    }
    *out = 0;
    if (code) snprintf(s->response, sizeof(s->response), "{\"v\":1,\"id\":\"%s\",\"ok\":false,\"error\":{\"code\":\"%s\",\"message\":\"%s\"}}\n", id, code, message);
    else snprintf(s->response, sizeof(s->response), "{\"v\":1,\"id\":\"%s\",\"ok\":true,\"result\":%s}\n", id, result);
    return prepare ? BP_PREPARE : BP_REPLY;
}

bp_event bp_receive(bp_session *s, uint8_t byte) {
    if (byte != '\n') {
        if (s->used < BP_MAX_FRAME - 1) s->line[s->used++] = (char)byte;
        else s->oversized = true;
        return BP_SILENT;
    }
    bp_event event = dispatch(s);
    s->used = 0;
    s->oversized = false;
    return event;
}
