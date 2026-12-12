#include "bsp/esp-bsp.h"
#include "lvgl.h"
#include "protocol.h"
#include <stdio.h>
#include <string.h>

static lv_obj_t *name, *orb, *eyes[2], *note, *prompt, *body, *qr, *code;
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

static void blink(lv_timer_t *timer) {
    (void)timer;
    int height = lv_tick_get() % 3800 < 140 ? 3 : 24;
    for (int i = 0; i < 2; i++)
        lv_obj_set_height(eyes[i], height);
}

void create_panel(void) {
    lv_obj_t *root = lv_screen_active();
    lv_obj_set_style_bg_color(root, lv_color_hex(0x080f20), 0);
    lv_obj_set_scrollable(root, false);
    lv_obj_add_event_cb(root, input, LV_EVENT_ALL, NULL);
    lv_obj_t *logo = label(root, 210, &lv_font_montserrat_14, 10);
    lv_obj_set_style_text_letter_space(logo, 2, 0);
    lv_label_set_text(logo, "ORBIT  /  CHARM");
    orb = lv_obj_create(root);
    lv_obj_set_size(orb, 112, 112);
    lv_obj_align(orb, LV_ALIGN_TOP_MID, 0, 44);
    lv_obj_set_clickable(orb, false);
    lv_obj_set_scrollable(orb, false);
    lv_obj_set_style_radius(orb, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_border_width(orb, 2, 0);
    lv_obj_set_style_shadow_width(orb, 30, 0);
    lv_obj_set_style_bg_color(orb, lv_color_hex(0x101830), 0);
    for (int i = 0; i < 2; i++) {
        eyes[i] = lv_obj_create(orb);
        lv_obj_remove_style_all(eyes[i]);
        lv_obj_set_clickable(eyes[i], false);
        lv_obj_set_scrollable(eyes[i], false);
        lv_obj_set_size(eyes[i], 12, 24);
        lv_obj_set_style_bg_opa(eyes[i], LV_OPA_COVER, 0);
        lv_obj_set_style_radius(eyes[i], 8, 0);
        lv_obj_align(eyes[i], LV_ALIGN_CENTER, i ? 17 : -17, 0);
    }
    lv_timer_create(blink, 100, NULL);
    name = label(root, 214, &lv_font_montserrat_18, 165);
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
    note = label(root, 218, &lv_font_montserrat_14, 187);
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
    const lv_color_t tint = lv_color_hex(a ? a->tint : 0x77cfff);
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
    lv_obj_set_style_border_color(orb, tint, 0);
    lv_obj_set_style_shadow_color(orb, tint, 0);
    for (int i = 0; i < 2; i++)
        lv_obj_set_style_bg_color(eyes[i], tint, 0);
    lv_label_set_text(name, a ? a->name : "Orbit");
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
