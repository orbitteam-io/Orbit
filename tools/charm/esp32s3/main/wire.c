#include "wire.h"
#include "driver/usb_serial_jtag.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "mbedtls/base64.h"
#include <stdlib.h>
#include <string.h>

void wire_init(void) {
    usb_serial_jtag_driver_config_t cfg = {.tx_buffer_size = 4096, .rx_buffer_size = 16384};
    ESP_ERROR_CHECK(usb_serial_jtag_driver_install(&cfg));
}
static bool transmit(const void *p, size_t n) {
    return usb_serial_jtag_write_bytes(p, n, pdMS_TO_TICKS(600)) == (int)n;
}
bool wire_line(const char *line) { return transmit(line, strlen(line)) && transmit("\n", 1); }
int wire_read(char *buf, int len, int wait_ms) {
    return usb_serial_jtag_read_bytes(buf, len, pdMS_TO_TICKS(wait_ms));
}
bool wire_send(int type, const void *bytes, size_t n) {
    uint8_t out[2048];
    size_t size = 0;
    out[0] = type == 2 ? 'B' : 'T';
    if (mbedtls_base64_encode(out + 1, sizeof out - 2, &size, bytes, n) != 0)
        return false;
    out[size + 1] = '\n';
    return transmit(out, size + 2);
}
static void rx(void *arg) {
    char *line = malloc(44000);
    if (!line) {
        transport_lost();
        vTaskDelete(NULL);
        return;
    }
    size_t n = 0;
    char data[1024];
    while (true) {
        int got = wire_read(data, sizeof data, 15000);
        if (got <= 0)
            goto end;
        for (int i = 0; i < got; i++) {
            if (data[i] == '\r')
                continue;
            if (data[i] != '\n') {
                if (n >= 43999)
                    goto end;
                line[n++] = data[i];
                continue;
            }
            if (n == 1 && line[0] == 'P') {
                n = 0;
                continue;
            }
            if (n < 2 || (line[0] != 'T' && line[0] != 'B'))
                goto end;
            const int op = line[0] == 'B' ? 2 : 1;
            char *decoded = malloc(n + 1);
            size_t len = 0;
            if (!decoded)
                goto end;
            if (mbedtls_base64_decode((unsigned char *)decoded, n, &len, (unsigned char *)line + 1, n - 1) !=
                    0 ||
                !len || len > 32768 || (op == 2 && (len % 2 || len > 1920))) {
                free(decoded);
                goto end;
            }
            decoded[len] = 0;
            deliver(op, decoded, (int)len);
            n = 0;
        }
    }
end:
    free(line);
    transport_lost();
    vTaskDelete(NULL);
}
void wire_start(void) {
    if (xTaskCreate(rx, "orbit_usb", 5120, NULL, 6, NULL) != pdPASS)
        transport_lost();
}
