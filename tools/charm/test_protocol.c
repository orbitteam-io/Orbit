#include "esp32s3/main/protocol.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>
int main(void) {
    Charm s = {0};
    assert(!event(&s, PRESS) && !s.held);
    s.mode = READY;
    s.count = 3;
    assert(event(&s, BACK) && s.index == 2);
    assert(event(&s, NEXT) && s.index == 0);
    assert(event(&s, PRESS) && s.held);
    assert(!event(&s, NEXT) && s.index == 0);
    assert(event(&s, RELEASE) && !s.held);
    s.mode = WAIT;
    assert(!event(&s, PRESS));
    assert(event(&s, ABORT) && s.mode == READY);
    assert(event(&s, PRESS) && event(&s, ABORT) && !s.held);
    assert(valid_id("003931af-2e11-4109-8036-632a13dda198"));
    assert(!valid_id("003931af-2e11-4109-8036-632a13dda19X"));
    assert(!valid_id(NULL));
    assert(color_for("#fce0ff") == 0xfce0ff);
    assert(color_for("rose") != color_for("teal"));
    int16_t in[] = {32767, 32767, -32768, -32768, 500, 400}, out[6] = {0}, mono[3] = {0};
    pcm_mono(in, mono, 3);
    pcm_stereo(mono, out, 3);
    assert(mono[0] == 32767 && mono[1] == -32768 && mono[2] == 450);
    assert(out[1] == 32767 && out[2] == -32768 && out[5] == 450);
    Playback a = {0}, b = {0};
    int16_t voice[960], whole[1280], split[1280];
    assert(SAMPLES == 320 && RATE == 16000);
    for (size_t j = 0; j < 960; j++)
        voice[j] = j < 450 ? 30000 : (j % 2 ? 30000 : -30000);
    assert(playback_24_to_16(&a, voice, whole, 960) == 640);
    size_t n = 0;
    for (size_t j = 0; j < 960; j++)
        n += playback_24_to_16(&b, voice + j, split + 2 * n, 1);
    assert(n == 640 && !memcmp(whole, split, sizeof whole));
    assert(whole[100] == 30000 && whole[101] == 30000);
    for (size_t j = 800; j < 1280; j++)
        assert(whole[j] < 200 && whole[j] > -200);
    puts("Orbit Charm core: controls, identity, colors and audio passed");
    return 0;
}
