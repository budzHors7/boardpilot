#include "boardpilot_protocol.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

static bp_session session;
#define FRAME(id, method) "{\"v\":1,\"id\":\"" id "\",\"method\":\"" method "\",\"params\":{}}\n"
#define RESULT(id, result) "{\"v\":1,\"id\":\"" id "\",\"ok\":true,\"result\":" result "}\n"

static bp_event feed(const char *data, size_t size) {
    for (size_t i = 0; i + 1 < size; ++i) assert(bp_receive(&session, (uint8_t)data[i]) == BP_SILENT);
    return bp_receive(&session, (uint8_t)data[size - 1]);
}

static void success(const char *request, const char *response, bp_event event) {
    assert(feed(request, strlen(request)) == event);
    assert(strcmp(session.response, response) == 0);
}

static void error(const char *request, size_t size, const char *id, const char *code) {
    char prefix[192];
    snprintf(prefix, sizeof(prefix), "{\"v\":1,\"id\":\"%s\",\"ok\":false,\"error\":{\"code\":\"%s\",\"message\":\"", id, code);
    assert(feed(request, size) == BP_REPLY);
    assert(strncmp(session.response, prefix, strlen(prefix)) == 0);
    assert(strlen(session.response) > strlen(prefix) + 4);
    assert(strcmp(session.response + strlen(session.response) - 4, "\"}}\n") == 0);
}

#define ERROR(request, id, code) error(request, sizeof(request) - 1, id, code)
#define CAPS "\"capabilities\":{\"led.rgb\":false,\"usb.pio\":false,\"firmware.uf2\":true},\"resources\":{\"nativeUsbRole\":\"device\",\"pioUsbRole\":\"inactive\"},\"maxFrameBytes\":4096"
#define STATE RESULT("1", "{\"status\":\"ready\"}")

int main(void) {
    success(FRAME("1", "hello"), RESULT("1", "{\"chip\":\"RP2350A\",\"boardId\":\"" BOARDPILOT_BOARD_ID "\",\"boardRevision\":null,\"firmware\":\"0.1.0\",\"flashBytes\":2097152,\"transports\":[\"usb\"]," CAPS "}"), BP_REPLY);
    success(FRAME("1", "capabilities.get"), RESULT("1", "{" CAPS "}"), BP_REPLY);
    success(FRAME("1", "state.get"), STATE, BP_REPLY);
    success(FRAME("1", "firmware.status"), RESULT("1", "{\"boardId\":\"" BOARDPILOT_BOARD_ID "\",\"firmware\":\"0.1.0\",\"flashBytes\":2097152}"), BP_REPLY);
    success(FRAME("update", "firmware.prepare"), RESULT("update", "{\"rebootingTo\":\"bootsel\"}"), BP_PREPARE);
    ERROR(FRAME("\\u0075pdate", "firmware.prepare"), "update", "duplicate_request");
    ERROR(FRAME("x", "other"), "x", "unsupported");
    ERROR("{\"id\":\"x\",\"v\":2,\"method\":\"hello\",\"params\":{}}\n", "x", "version_mismatch");
    ERROR("{\"id\":\"x\",\"v\":1,\"method\":\"hello\",\"params\":{\"nested\":[1,true,null]}}\n", "x", "invalid_argument");
    ERROR("{\"id\":\"x\",\"v\":1,\"method\":\"hello\"}\n", "x", "invalid_argument");
    ERROR("{\"id\":\"x\",\"v\":1,\"v\":1,\"method\":\"hello\",\"params\":{}}\n", "x", "invalid_argument");
    ERROR("{\"id\":\"x\",\"method\":\"\xc0\xaf\"}\n", "x", "invalid_json");
    ERROR("{\"id\":\"x\",\"method\":\"\xed\xa0\x80\"}\n", "x", "invalid_json");
    ERROR("{\"id\":\"x\",\"params\":{\"k\":01}}\n", "x", "invalid_json");
    ERROR("{\"id\":\"x\",\"params\":{\"k\":trueish}}\n", "x", "invalid_json");
    ERROR("{\"id\":\"x\",\"params\":[1,]}\n", "x", "invalid_json");
    ERROR("{\"id\":\"x\",\"v\" 1}\n", "x", "invalid_json");
    ERROR("{\"id\":\"x\",\0\"v\":1}\n", "x", "invalid_json");
    const char *silent[] = {"nonsense\n", "{\"id\":null}\n", "{\"id\":\"bad\xc0\xaf\"}\n", "{\"id\":\"x\",\"id\":\"y\"}\n", "{\"params\":{\"id\":\"nested\"},oops}\n"};
    for (size_t i = 0; i < sizeof(silent) / sizeof(*silent); ++i) assert(feed(silent[i], strlen(silent[i])) == BP_SILENT);
    success("{\"params\":{},\"method\":\"state.get\",\"id\":\"\\ud83d\\ude80\\n\\\"\",\"v\":1}\r\n", RESULT("\xf0\x9f\x9a\x80\\u000a\\\"", "{\"status\":\"ready\"}"), BP_REPLY);

    char frame[4097];
    const char *request = FRAME("1", "state.get");
    size_t prefix = strlen(request) - 1;
    memcpy(frame, request, prefix);
    memset(frame + prefix, ' ', sizeof(frame) - prefix);
    frame[4095] = '\n';
    assert(feed(frame, 4096) == BP_REPLY && strcmp(session.response, STATE) == 0);
    frame[4095] = ' ';
    frame[4096] = '\n';
    error(frame, sizeof(frame), "1", "frame_too_large");
    success(request, STATE, BP_REPLY);

    for (unsigned i = 0; i < BP_RECENT_IDS; ++i) {
        char unique[100];
        snprintf(unique, sizeof(unique), FRAME("req-%u", "firmware.prepare"), i);
        assert(feed(unique, strlen(unique)) == BP_PREPARE);
    }
    success(FRAME("update", "firmware.prepare"), RESULT("update", "{\"rebootingTo\":\"bootsel\"}"), BP_PREPARE);
    puts("Protocol tests passed for " BOARDPILOT_BOARD_ID);
}
