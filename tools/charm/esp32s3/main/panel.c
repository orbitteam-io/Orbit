#include "bsp/esp-bsp.h"
#include "lvgl.h"
#include "protocol.h"
#include "orbis_data.h"
#include "esp_heap_caps.h"
#include <stdio.h>
#include <string.h>

static lv_obj_t *name, *orb, *note, *prompt, *body, *qr, *code;
static int x0, y0;
static bool pressed;

static lv_obj_t *label(lv_obj_t *parent, int width, const lv_font_t *font, int y) {
    lv_obj_t *l = lv_label_create(parent);
    lv_obj_set_width(l, width);
    lv_obj_set_style_text_font(l, font, 0);
    lv_obj_set_style_text_color(l, lv_color_hex(0xf0f7ff), 0);
    lv_obj_set_style_text_align(l, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_align(l, LV_ALIGN_TOP_MID, 0, y);
    lv_label_set_text(l, "");
    return l;
}

static void visible(lv_obj_t *obj, bool on) { lv_obj_set_hidden(obj, !on); }

static void input(lv_event_t *e) {
    lv_event_code_t kind = lv_event_get_code(e);
    if (kind != LV_EVENT_PRESSED && kind != LV_EVENT_RELEASED && kind != LV_EVENT_PRESS_LOST)
        return;
    lv_indev_t *dev = lv_indev_active();
    if (!dev)
        return;
    lv_point_t p;
    lv_indev_get_point(dev, &p);
    switch (lv_event_get_code(e)) {
    case LV_EVENT_PRESSED:
        x0 = p.x;
        y0 = p.y;
        pressed = true;
        if (y0 >= 218)
            take_action(PRESS);
        break;
    case LV_EVENT_PRESS_LOST:
        if (pressed && y0 >= 218)
            take_action(ABORT);
        pressed = false;
        break;
    case LV_EVENT_RELEASED:
        if (!pressed)
            break;
        pressed = false;
        if (y0 >= 218)
            take_action(p.y < 184 ? ABORT : RELEASE);
        else if (p.x - x0 > 38)
            take_action(BACK);
        else if (x0 - p.x > 38)
            take_action(NEXT);
        break;
    default:
        break;
    }
}

extern const uint8_t art[] asm("_binary_orbis_bin_start");
static int preview, current, pose, last_pose = -1, last_art = -1;
static uint16_t *pixels;
static bool showing;
static uint32_t changed;
static int reaction;

void choose_art(Agent *a, const char *portrait, const char *world, const char *color, const char *eyes) {
    a->eyes = !strcmp(eyes, "wide") ? 2 : !strcmp(eyes, "sleepy") ? 3 :
              !strcmp(eyes, "happy") ? 4 : !strcmp(eyes, "dots") ? 5 : 0;
    for (int k = 0; k < ART_COUNT; k++) {
        if (!strcmp(portrait, portraits[k].id)) {
            a->portrait = k;
            return;
        }
    }
    const char *keys[] = {world, color};
    for (int j = 0; j < 2; j++)
        for (size_t k = 0; k < sizeof looks / sizeof looks[0]; k++)
            if (!strcmp(keys[j], looks[k].key)) {
                a->portrait = looks[k].index;
                return;
            }
    a->portrait = 1;
}

void preview_step(int delta) {
    preview = (preview + delta + ART_COUNT) % ART_COUNT;
    set_mode(SETUP, "Deslize para trocar");
}

// The app renders the paintings and LEDs at build time. Only the visor pixels differ by expression.
static void render(lv_timer_t *timer) {
    (void)timer;
    if (!showing)
        return;
    uint32_t elapsed = lv_tick_elaps(changed);
    int face = reaction && elapsed < 650 ? reaction : elapsed % 3770 >= 3620 ? 1 : pose;
    if (last_pose == face && last_art == current)
        return;
    last_art = current;
    last_pose = face;
    const uint32_t *offsets = portraits[current].offsets;
    memcpy(pixels, art + offsets[0], 2 * ART_W * ART_H);
    if (face) {
        size_t pos = offsets[face];
        while (pos + 4 <= ART_SIZE) {
            uint16_t start = art[pos] | (art[pos + 1] << 8);
            uint16_t len = art[pos + 2] | (art[pos + 3] << 8);
            pos += 4;
            if (!len || start + len > ART_W * ART_H || pos + 2 * len > ART_SIZE)
                break;
            memcpy(pixels + start, art + pos, len * 2);
            pos += len * 2;
        }
    }
    lv_obj_invalidate(orb);
}

void create_panel(void) {
    lv_obj_t *root = lv_screen_active();
    lv_obj_set_style_bg_color(root, lv_color_hex(0x080f20), 0);
    lv_obj_set_scrollable(root, false);
    lv_obj_add_event_cb(root, input, LV_EVENT_ALL, NULL);
    lv_obj_t *logo = label(root, 210, &lv_font_montserrat_14, 10);
    lv_obj_set_style_text_letter_space(logo, 2, 0);
    lv_label_set_text(logo, "ORBIT  /  CHARM");
    pixels = heap_caps_calloc(ART_W * ART_H, 2, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (!pixels)
        abort();
    orb = lv_canvas_create(root);
    lv_canvas_set_buffer(orb, pixels, ART_W, ART_H, LV_COLOR_FORMAT_RGB565);
    lv_obj_align(orb, LV_ALIGN_TOP_MID, 0, 25);
    lv_obj_set_clickable(orb, false);
    lv_obj_set_scrollable(orb, false);
    lv_timer_create(render, 70, NULL);
    name = label(root, 214, &lv_font_montserrat_18, 166);
    lv_label_set_long_mode(name, LV_LABEL_LONG_SCROLL_CIRCULAR);
    code = label(root, 224, &lv_font_montserrat_28, 149);
    qr = lv_qrcode_create(root);
    lv_qrcode_set_size(qr, 92);
    lv_obj_set_style_border_width(qr, 8, 0);
    lv_obj_set_style_border_color(qr, lv_color_white(), 0);
    lv_obj_align(qr, LV_ALIGN_TOP_MID, 0, 36);
    body = lv_obj_create(root);
    lv_obj_set_size(body, 226, 150);
    lv_obj_align(body, LV_ALIGN_TOP_MID, 0, 32);
    lv_obj_set_style_pad_all(body, 7, 0);
    lv_obj_set_style_border_width(body, 0, 0);
    lv_obj_set_style_bg_color(body, lv_color_hex(0x101830), 0);
    lv_obj_set_scroll_dir(body, LV_DIR_VER);
    lv_obj_set_event_bubble(body, true);
    lv_obj_t *txt = label(body, 200, &lv_font_montserrat_14, 0);
    lv_obj_set_style_text_align(txt, LV_TEXT_ALIGN_LEFT, 0);
    note = label(root, 218, &lv_font_montserrat_14, 192);
    prompt = label(root, 208, &lv_font_montserrat_14, 226);
    lv_obj_set_style_radius(prompt, 20, 0);
    lv_obj_set_style_pad_ver(prompt, 11, 0);
    lv_obj_set_style_bg_opa(prompt, LV_OPA_COVER, 0);
}

void draw(void) {
    if (!bsp_display_lock(500))
        return;
    const bool pairing = charm.mode == PAIR;
    const bool reading = charm.text[0] && (charm.mode == READY || charm.mode == SPEAK);
    const Agent *a = charm.count ? &charm.agents[charm.index] : NULL;
    showing = !reading && !pairing;
    int next = a ? a->portrait : preview;
    reaction = next != current ? (next % 2 ? 6 : 7) : 0;
    current = next;
    changed = lv_tick_get();
    pose = charm.mode == RECORD || charm.mode == TESTING ? 2 : charm.mode == WAIT ? 8 : a ? a->eyes : 0;
    render(NULL);
    visible(orb, !reading && !pairing);
    visible(name, !reading && !pairing);
    visible(code, pairing);
    visible(qr, pairing);
    visible(body, reading);
    if (pairing) {
        lv_label_set_text(code, charm.code);
        lv_qrcode_update(qr, charm.code, strlen(charm.code));
    }
    if (reading) {
        lv_label_set_text(lv_obj_get_child(body, 0), charm.text);
        lv_obj_scroll_to_y(body, 0, LV_ANIM_OFF);
    }
    lv_label_set_text(name, a ? a->name : portraits[preview].name);
    lv_obj_set_style_text_color(name, lv_color_hex(a ? a->tint : 0xe1f2ff), 0);
    lv_label_set_text(note, charm.status);
    lv_obj_set_style_bg_color(prompt, lv_color_hex(charm.mode == RECORD ? 0xae404d : 0x253d70), 0);
    const char *caption = "";
    switch (charm.mode) {
    case SETUP:
        caption = "Testar audio";
        break;
    case TESTING:
        caption = "Teste local";
        break;
    case LOST:
        caption = "Reconectar";
        break;
    case PAIR:
        caption = "Dispositivos > Charm";
        break;
    case READY:
        caption = "Segure para falar";
        break;
    case RECORD:
        caption = "Solte para enviar";
        break;
    case SPEAK:
    case WAIT:
        caption = "Parar";
        break;
    default:
        caption = "Conectando...";
        break;
    }
    lv_label_set_text(prompt, caption);
    bsp_display_unlock();
}
