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

// 24 kHz speech to the 16 kHz I2S bus. Two phases of a 25-tap Hamming-windowed
// sinc at 7080 Hz, Q15, normalized to unity gain. Preserve phase across packets.
size_t playback_24_to_16(Playback *p, const int16_t *mono, int16_t *stereo, size_t frames) {
    static const int16_t taps[2][25] = {
        {-17, 91, -46, -206, 311, 249, -931, 215, 1815, -1988, -2620, 9851, 19320,
         9851, -2620, -1988, 1815, 215, -931, 249, 311, -206, -46, 91, -17},
        {-62, 54, 81, -224, -18, 571, -431, -873, 1583, 525, -3916, 2428, 16738,
         16476, 2314, -3611, 467, 1355, -715, -336, 421, -12, -148, 55, 46},
    };
    size_t n = 0;
    for (size_t i = 0; i < frames; i++) {
        p->history[p->cursor] = mono[i];
        if (p->phase != 1) {
            const int16_t *coeff = taps[p->phase / 2];
            int32_t v = 0;
            unsigned k = p->cursor;
            for (unsigned j = 0; j < 25; j++) {
                v += (int32_t)p->history[k] * coeff[j];
                k = k ? k - 1 : 24;
            }
            v /= 32768;
            int16_t sample = (int16_t)(v > 32767 ? 32767 : v < -32768 ? -32768 : v);
            stereo[2 * n] = stereo[2 * n + 1] = sample;
            n++;
        }
        p->cursor = (p->cursor + 1) % 25;
        p->phase = (p->phase + 1) % 3;
    }
    return n;
}
