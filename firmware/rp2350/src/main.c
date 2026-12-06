#include "boardpilot_protocol.h"
#include "pico/bootrom.h"
#include "pico/stdlib.h"
#include "tusb.h"
#include <string.h>

_Static_assert(PICO_RP2350A && PICO_FLASH_SIZE_BYTES == 2097152, "Expected RP2350A with 2 MiB flash");

// Short full-speed packets avoid an automatic flush or a trailing zero-length packet.
enum { CDC_CHUNK_BYTES = 63, RESPONSE_TIMEOUT_US = 250000 };
static bp_session session;
static uint32_t session_generation;
static bool port_open, tx_pending, tx_faulted, restart_link;

static void reset_session(bool open) {
    memset(&session, 0, sizeof(session));
    port_open = open;
    tx_faulted = false;
    ++session_generation;
}

void tud_mount_cb(void) {
    tx_pending = false;
    reset_session(false);
}

void tud_umount_cb(void) {
    tud_mount_cb();
}

void tud_cdc_line_state_cb(uint8_t interface, bool dtr, bool rts) {
    (void)interface;
    (void)rts;
    if (dtr == port_open) return;

    // An armed IN transfer lives outside the FIFO. Reset the controller before
    // serving a different DTR session if that transfer has yet to complete.
    if (tx_pending) restart_link = true;
    tud_cdc_read_flush();
    tud_cdc_write_clear();
    reset_session(dtr);
}

void tud_cdc_rx_cb(uint8_t interface) {
    (void)interface;
    if (!port_open || restart_link) tud_cdc_read_flush();
}

void tud_cdc_tx_complete_cb(uint8_t interface) {
    (void)interface;
    // The pinned RP2350 DCD reports data completions after the hardware transfer.
    // Its reset/unplug path discards transfers through the mount callbacks instead.
    tx_pending = false;
}

static bool send_response(void) {
    const uint32_t generation = session_generation;
    const uint64_t deadline = time_us_64() + RESPONSE_TIMEOUT_US;
    const char *next = session.response;
    size_t remaining = strlen(next);
    while (remaining) {
        if (!tud_cdc_connected() || time_us_64() >= deadline) return false;
        uint32_t chunk = remaining > CDC_CHUNK_BYTES ? CDC_CHUNK_BYTES : (uint32_t)remaining;
        if (tud_cdc_write(next, chunk) != chunk) {
            tud_cdc_write_clear();
            return false;
        }
        uint32_t flushed = tud_cdc_write_flush();
        tx_pending = flushed != 0;
        if (flushed != chunk) {
            tud_cdc_write_clear();
            return false;
        }
        while (tx_pending && tud_cdc_connected() && session_generation == generation && time_us_64() < deadline) {
            tud_task_ext(0, false);
        }
        if (tx_pending || !tud_cdc_connected() || session_generation != generation) return false;
        next += chunk;
        remaining -= chunk;
    }
    return true;
}

int main(void) {
    const tusb_rhport_init_t usb_config = { .role = TUSB_ROLE_DEVICE, .speed = TUSB_SPEED_FULL };
    if (!tud_rhport_init(0, &usb_config)) return 1;
    for (;;) {
        tud_task_ext(0, false);
        if (restart_link) {
            tud_deinit(0);
            tx_pending = false;
            restart_link = false;
            reset_session(false);
            sleep_ms(30);
            if (!tud_rhport_init(0, &usb_config)) return 1;
        }
        if (!port_open || tx_faulted || !tud_cdc_connected()) {
            sleep_ms(1);
            continue;
        }
        // Start serving immediately. The 1500 ms handshake deadline belongs to the mobile client.
        int32_t byte = tud_cdc_read_char();
        if (byte < 0) {
            sleep_ms(1);
            continue;
        }
        bp_event event = bp_receive(&session, (uint8_t)byte);
        if (event == BP_SILENT) continue;
        uint32_t generation = session_generation;
        if (!send_response()) {
            // A partial frame cannot share the wire with another response.
            if (session_generation == generation) tx_faulted = true;
            continue;
        }
        if (event == BP_PREPARE) {
            sleep_ms(250);
            reset_usb_boot(0, 0);
        }
    }
}
