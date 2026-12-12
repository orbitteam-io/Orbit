#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

void wire_init(void);
bool wire_line(const char *line);
int wire_read(char *buf, int len, int wait_ms);
bool wire_send(int type, const void *bytes, size_t n);
void wire_start(void);
void deliver(int type, char *owned, int length);
void transport_lost(void);
