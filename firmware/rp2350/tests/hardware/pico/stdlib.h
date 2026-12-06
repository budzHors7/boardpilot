#include <stdbool.h>
#include <stdint.h>

#define PICO_RP2350A 1
#define PICO_FLASH_SIZE_BYTES 2097152

uint64_t time_us_64(void);
void sleep_ms(uint32_t duration);
