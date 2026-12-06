#ifndef BOARDPILOT_PROTOCOL_H
#define BOARDPILOT_PROTOCOL_H

#include <stdbool.h>
#include <stdint.h>
#include <stddef.h>

#define BP_MAX_FRAME 4096
#define BP_ID_BYTES 64
#define BP_RECENT_IDS 16

typedef struct {
    uint8_t bytes[BP_ID_BYTES];
    size_t size;
} bp_id;

// Zero-initialize once per CDC connection. Line and ID storage is fixed.
typedef struct {
    char line[BP_MAX_FRAME];
    size_t used;
    bool oversized;
    bp_id recent[BP_RECENT_IDS];
    size_t next_id;
    char response[1024];
} bp_session;

typedef enum { BP_SILENT, BP_REPLY, BP_PREPARE } bp_event;
// BP_PREPARE requires transmitting response, flushing, then waiting 250 ms before BOOTSEL.
bp_event bp_receive(bp_session *session, uint8_t byte);

#endif
