#ifndef BOARDPILOT_TEST_TUSB_H
#define BOARDPILOT_TEST_TUSB_H

#include <stdbool.h>
#include <stdint.h>

typedef struct { int role, speed; } tusb_rhport_init_t;
enum { TUSB_ROLE_DEVICE, TUSB_SPEED_FULL };

bool tud_deinit(uint8_t port);
bool tud_rhport_init(uint8_t port, const tusb_rhport_init_t *config);
void tud_task_ext(uint32_t timeout_ms, bool in_isr);
bool tud_cdc_connected(void);
int32_t tud_cdc_read_char(void);
void tud_cdc_read_flush(void);
bool tud_cdc_write_clear(void);
uint32_t tud_cdc_write(const void *data, uint32_t size);
uint32_t tud_cdc_write_flush(void);

void tud_cdc_line_state_cb(uint8_t interface, bool dtr, bool rts);
void tud_cdc_rx_cb(uint8_t interface);
void tud_cdc_tx_complete_cb(uint8_t interface);

#endif
