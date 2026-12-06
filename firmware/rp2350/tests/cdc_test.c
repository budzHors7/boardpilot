#include <assert.h>
#include <setjmp.h>
#include <stdio.h>
#include <string.h>
#include "tusb.h"

#define main firmware_main
#include "../src/main.c"
#undef main

#define CHECK(condition) do { if (!(condition)) { fprintf(stderr, "Failed: %s\n", #condition); return 1; } } while (0)
#define FRAME(id, method) "{\"v\":1,\"id\":\"" id "\",\"method\":\"" method "\",\"params\":{}}\n"

static const char prepare_frame[] = FRAME("old", "firmware.prepare");
static const char state_frame[] = FRAME("new", "state.get");
static const char prepare_ack[] = "{\"v\":1,\"id\":\"old\",\"ok\":true,\"result\":{\"rebootingTo\":\"bootsel\"}}\n";
static const char state_reply[] = "{\"v\":1,\"id\":\"new\",\"ok\":true,\"result\":{\"status\":\"ready\"}}\n";
static jmp_buf finish;
static const char *scenario;
static const char *incoming;
static char delivered[1024], packet[128], trace[64];
static size_t delivered_size, packet_size, trace_size;
static bool connected_now, in_flight, reopened;
static uint64_t now;

static bool is(const char *name) { return strcmp(scenario, name) == 0; }
static void record(char event) { assert(trace_size < sizeof(trace) - 1); trace[trace_size++] = event; }
static void set_dtr(bool open) { connected_now = open; tud_cdc_line_state_cb(0, open, false); }

bool tud_deinit(uint8_t port) { (void)port; in_flight = false; return true; }
bool tud_rhport_init(uint8_t port, const tusb_rhport_init_t *config) { (void)port; (void)config; return true; }
bool tud_cdc_connected(void) { return connected_now; }
int32_t tud_cdc_read_char(void) { return *incoming ? (uint8_t)*incoming++ : -1; }
void tud_cdc_read_flush(void) { incoming = ""; }
bool tud_cdc_write_clear(void) { if (!in_flight) packet_size = 0; return true; }
uint64_t time_us_64(void) { return now; }

uint32_t tud_cdc_write(const void *data, uint32_t size) {
    record('W');
    assert(!in_flight && size < sizeof(packet));
    packet_size = is("short-write") ? size - 1 : size;
    memcpy(packet, data, packet_size);
    return (uint32_t)packet_size;
}

uint32_t tud_cdc_write_flush(void) {
    record('F');
    if (is("flush-failure")) return 0;
    in_flight = true;
    return (uint32_t)packet_size;
}

void tud_task_ext(uint32_t timeout_ms, bool in_isr) {
    (void)timeout_ms;
    (void)in_isr;
    now += 1000;
    if (now >= 1000000) longjmp(finish, 1);
    if (in_flight && is("disconnect") && connected_now) set_dtr(false);
    if (in_flight && !is("stalled") && connected_now) {
        record('T');
        memcpy(delivered + delivered_size, packet, packet_size);
        delivered_size += packet_size;
        packet_size = 0;
        in_flight = false;
        tud_cdc_tx_complete_cb(0);
    }
    if (!reopened && !*incoming && is("reconnect")) {
        set_dtr(false);
        incoming = prepare_frame;
        tud_cdc_rx_cb(0);
        set_dtr(true);
        if (!*incoming) incoming = state_frame;
        reopened = true;
    }
}

void sleep_ms(uint32_t duration) {
    if (duration == 250) record('D');
    now += (uint64_t)duration * 1000;
    if (now >= 1000000) longjmp(finish, 1);
}

void reset_usb_boot(unsigned led_mask, unsigned disable_mask) {
    (void)led_mask;
    (void)disable_mask;
    record('R');
    longjmp(finish, 1);
}

int main(int argc, char **argv) {
    CHECK(argc == 2);
    scenario = argv[1];
    bool completed = is("complete");
    bool reconnect = is("reconnect");
    set_dtr(true);
    incoming = reconnect ? "{\"v\":1," : prepare_frame;
    if (!setjmp(finish)) firmware_main();
    if (completed) {
        CHECK(strcmp(trace, "WFTWFTDR") == 0);
        CHECK(strcmp(delivered, prepare_ack) == 0);
    } else if (reconnect) {
        CHECK(strcmp(delivered, state_reply) == 0);
        CHECK(strchr(trace, 'R') == NULL);
    } else {
        CHECK(strchr(trace, 'D') == NULL && strchr(trace, 'R') == NULL);
    }
    return 0;
}
