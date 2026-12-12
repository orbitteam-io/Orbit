#include "protocol.h"
#include <ctype.h>
#include <stdlib.h>
#include <string.h>

bool valid_id(const char *id) {
    if (!id || strlen(id) != 36)
        return false;
    for (int i = 0; i < 36; i++) {
        bool dash = (i == 8 || i == 13 || i == 18 || i == 23);
        if (dash ? id[i] != '-' : !isxdigit((unsigned char)id[i]))
            return false;
    }
    return true;
}

uint32_t color_for(const char *name) {
    static const struct {
        const char *key;
        uint32_t rgb;
    } colors[] = {{"sky", 0x65cbff},   {"indigo", 0x728aff}, {"violet", 0xad80ff}, {"rose", 0xff7f9c},
                  {"amber", 0xffbc54}, {"green", 0x69d898},  {"teal", 0x4cddcd},   {"graphite", 0xa4b1c9}};
    if (name && *name == '#' && strlen(name) == 7 && strspn(name + 1, "0123456789abcdefABCDEF") == 6)
        return (uint32_t)strtoul(name + 1, NULL, 16);
    for (size_t i = 0; name && i < sizeof(colors) / sizeof(colors[0]); i++)
        if (strcmp(name, colors[i].key) == 0)
            return colors[i].rgb;
    return colors[0].rgb;
}

bool event(Charm *s, Action a) {
    if (a == ABORT) {
        s->held = false;
        if (s->mode != WAIT && s->mode != RECORD && s->mode != SPEAK)
            return false;
        s->mode = READY;
        return true;
    }
    if (a == RELEASE) {
        s->held = false;
        return s->mode == RECORD;
    }
    if (s->mode != READY || s->count < 1 || s->count > MAX_AGENTS)
        return false;
    if (a == PRESS) {
        s->mode = RECORD;
        s->held = true;
    } else if (a == NEXT || a == BACK) {
        s->index = (s->index + (a == NEXT ? 1 : s->count - 1)) % s->count;
    } else
        return false;
    s->text[0] = 0;
    return true;
}

void pcm_mono(const int16_t *stereo, int16_t *mono, size_t frames) {
    for (size_t i = 0; i < frames; i++)
        mono[i] = (int16_t)(((int32_t)stereo[2 * i] + stereo[2 * i + 1]) / 2);
}
void pcm_stereo(const int16_t *mono, int16_t *stereo, size_t frames) {
    for (size_t i = 0; i < frames; i++)
        stereo[2 * i] = stereo[2 * i + 1] = mono[i];
}
