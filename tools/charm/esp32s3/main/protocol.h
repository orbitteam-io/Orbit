#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

enum { RATE = 16000, SAMPLES = RATE / 50, MAX_PACKETS = 1500, MAX_AGENTS = 128 };
typedef struct {
    char id[37], name[129];
    uint32_t tint;
    uint8_t portrait, eyes;
} Agent;
typedef enum { SETUP, CONNECTING, PAIR, READY, RECORD, WAIT, SPEAK, LOST, TESTING } Mode;
typedef enum { NONE, PRESS, RELEASE, BACK, NEXT, ABORT } Action;
typedef struct {
    Mode mode;
    int count, index;
    Agent agents[MAX_AGENTS];
    char code[7];
    char text[16384];
    char status[100];
    bool held;
    bool changed;
} Charm;
extern Charm charm;
bool valid_id(const char *id);
uint32_t color_for(const char *name);
bool event(Charm *s, Action a);
void pcm_mono(const int16_t *stereo, int16_t *mono, size_t frames);
void pcm_stereo(const int16_t *mono, int16_t *stereo, size_t frames);
// Output has room for two channels and ceil(2 * frames / 3) sample pairs.
typedef struct {
    int16_t history[25];
    unsigned cursor, phase;
} Playback;
size_t playback_24_to_16(Playback *p, const int16_t *mono, int16_t *stereo, size_t frames);
void choose_art(Agent *a, const char *portrait, const char *world, const char *color, const char *eyes);
void preview_step(int delta);
void draw(void);
void create_panel(void);
void set_mode(Mode m, const char *note);
void take_action(Action a);
