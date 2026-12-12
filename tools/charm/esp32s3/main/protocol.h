#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

enum { RATE = 24000, SAMPLES = 480, MAX_PACKETS = 1500, MAX_AGENTS = 128 };
typedef struct {
    char id[37], name[129];
    uint32_t tint;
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
void draw(void);
void create_panel(void);
void set_mode(Mode m, const char *note);
void take_action(Action a);
