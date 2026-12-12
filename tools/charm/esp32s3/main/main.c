#include "bsp/esp-bsp.h"
#include "cJSON.h"
#include "esp_crt_bundle.h"
#include "esp_event.h"
#include "esp_heap_caps.h"
#include "esp_netif_sntp.h"
#include "esp_opus_enc.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "esp_websocket_client.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/event_groups.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "nvs_flash.h"
#include "protocol.h"
#include "wire.h"
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

Charm charm;
static esp_websocket_client_handle_t ws;
static esp_codec_dev_handle_t mic, speaker;
static void *encoder;
static QueueHandle_t actions, incoming;
static EventGroupHandle_t wifi_link;
static atomic_bool lost, lost_touch;
static bool audio_ok, usb;
static int64_t capture_start;
static int frame_count;
static Playback playback;
_Static_assert(4 * SAMPLES >= 2 * 640, "Room for 40 ms stereo at 16 kHz");
static int16_t input[2 * SAMPLES], mono[SAMPLES], output[4 * SAMPLES];
static uint8_t packet[1276];
static char *partial;
static int received;
typedef struct {
    int op, n;
    char *data;
} Message;
static int64_t deadline;
static int64_t now_ms(void) { return esp_timer_get_time() / 1000; }

static const char *value(cJSON *obj, const char *key) {
    const char *v = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(obj, key));
    return v ? v : "";
}
void set_mode(Mode mode, const char *note) {
    charm.mode = mode;
    snprintf(charm.status, sizeof charm.status, "%s", note);
    if (mode != RECORD)
        charm.held = false;
    draw();
}
void take_action(Action a) {
    if (xQueueSend(actions, &a, 0) != pdTRUE)
        atomic_store(&lost_touch, true);
}
static void network(void *arg, esp_event_base_t base, int32_t id, void *data) {
    if (base == IP_EVENT && id == IP_EVENT_STA_GOT_IP)
        xEventGroupSetBits(wifi_link, 1);
    if (base == WIFI_EVENT && id == WIFI_EVENT_STA_DISCONNECTED) {
        xEventGroupClearBits(wifi_link, 1);
        esp_wifi_connect();
    }
}

void transport_lost(void) { atomic_store(&lost, true); }
void deliver(int type, char *owned, int length) {
    Message m = {type, length, owned};
    if (xQueueSend(incoming, &m, pdMS_TO_TICKS(100)) != pdTRUE) {
        free(owned);
        transport_lost();
    }
}
static void on_ws(void *arg, esp_event_base_t base, int32_t id, void *data) {
    esp_websocket_event_data_t *f = data;
    if (id == WEBSOCKET_EVENT_DISCONNECTED || id == WEBSOCKET_EVENT_ERROR || id == WEBSOCKET_EVENT_CLOSED) {
        atomic_store(&lost, true);
        return;
    }
    if (id != WEBSOCKET_EVENT_DATA || f->op_code >= 8)
        return;
    int length = f->payload_len;
    if ((f->op_code != 1 && f->op_code != 2) || length <= 0 || length > 32768 ||
        (f->op_code == 2 && (length > 1920 || length % 2)) || f->data_len < 0 || f->data_len > length ||
        f->payload_offset < 0 || f->payload_offset > length - f->data_len) {
        atomic_store(&lost, true);
        return;
    }
    if (!f->payload_offset) {
        free(partial);
        partial = malloc((size_t)length + 1);
        received = 0;
    }
    if (!partial || received != f->payload_offset) {
        atomic_store(&lost, true);
        return;
    }
    memcpy(partial + received, f->data_ptr, f->data_len);
    received += f->data_len;
    if (received != length)
        return;
    partial[length] = 0;
    Message m = {f->op_code, length, partial};
    partial = NULL;
    if (xQueueSend(incoming, &m, pdMS_TO_TICKS(60)) != pdTRUE) {
        free(m.data);
        atomic_store(&lost, true);
    }
}
static bool send_json(const char *p) {
    const int n = (int)strlen(p);
    if (usb) {
        if (wire_send(1, p, n))
            return true;
        transport_lost();
        return false;
    }
    if (!ws || esp_websocket_client_send_text(ws, p, n, pdMS_TO_TICKS(750)) != n) {
        atomic_store(&lost, true);
        return false;
    }
    return true;
}

static bool init_audio(void) {
    speaker = bsp_audio_codec_speaker_init();
    mic = bsp_audio_codec_microphone_init();
    // Both codecs support 16 kHz at the BSP's default MCLK ratio of 256.
    esp_codec_dev_sample_info_t fs = {.bits_per_sample = 16, .channel = 2, .sample_rate = RATE};
    if (!mic || !speaker || esp_codec_dev_open(speaker, &fs) != 0 || esp_codec_dev_open(mic, &fs) != 0)
        return false;
    if (esp_codec_dev_set_out_vol(speaker, 75) != 0 || esp_codec_dev_set_in_gain(mic, 30) != 0)
        return false;
    esp_opus_enc_config_t options = ESP_OPUS_ENC_CONFIG_DEFAULT();
    options.sample_rate = RATE;
    options.channel = 1;
    options.bits_per_sample = 16;
    options.bitrate = 20000;
    options.complexity = 3;
    options.enable_vbr = true;
    int in_bytes = 0, out_bytes = 0;
    return esp_opus_enc_open(&options, sizeof(options), &encoder) == 0 &&
           esp_opus_enc_get_frame_size(encoder, &in_bytes, &out_bytes) == 0 && in_bytes == (int)sizeof(mono) &&
           out_bytes <= (int)sizeof(packet);
}
static bool capture(void) {
    // Discard DMA buffers from before the hold. Never send audio read ahead of elapsed capture time.
    do {
        if (esp_codec_dev_read(mic, input, sizeof input) != 0)
            return false;
    } while (now_ms() - capture_start < (int64_t)(frame_count + 1) * 20);
    pcm_mono(input, mono, SAMPLES);
    esp_audio_enc_in_frame_t in = {.buffer = (uint8_t *)mono, .len = sizeof mono};
    esp_audio_enc_out_frame_t out = {.buffer = packet, .len = sizeof packet};
    if (esp_opus_enc_process(encoder, &in, &out) != 0 || !out.encoded_bytes ||
        out.encoded_bytes > sizeof packet)
        return false;
    const int len = (int)out.encoded_bytes;
    if (usb)
        return wire_send(2, packet, len);
    return esp_websocket_client_send_bin(ws, (const char *)packet, len, pdMS_TO_TICKS(500)) == len;
}
static char sound_report[140];
static unsigned sound_tests;
static int chime(void) {
    // Two soft tones to check the speaker independently of the microphone.
    static const int16_t cycle[16] = {0, 2296, 4243, 5543, 6000, 5543, 4243, 2296,
                                    0, -2296, -4243, -5543, -6000, -5543, -4243, -2296};
    for (int n = 0; n < 26; n++) {
        for (int j = 0; j < SAMPLES; j++)
            mono[j] = n < 3 || n >= 21 ? 0 : cycle[(n < 12 ? j / 2 : j) % 16];
        pcm_stereo(mono, output, SAMPLES);
        int rc = esp_codec_dev_write(speaker, output, sizeof mono * 2);
        if (rc)
            return rc;
    }
    return 0;
}

static void sound_test(void) {
    if (!audio_ok) {
        set_mode(SETUP, "Falha no audio. Reinicie.");
        return;
    }
    enum { FRAMES = RATE * 3 };
    int16_t *buf = heap_caps_malloc(FRAMES * 4, MALLOC_CAP_SPIRAM);
    if (!buf) {
        set_mode(SETUP, "Sem memoria. Reinicie.");
        return;
    }
    set_mode(TESTING, "Som de teste");
    int tone_rc = chime();
    int peak[2] = {0};
    int rc = 0;
    // Discard old DMA blocks and the chime before testing the microphones.
    for (int j = 0; j < 20 && !rc; j++)
        rc = esp_codec_dev_read(mic, input, sizeof input);
    int64_t start = now_ms();
    for (int i = 0; i < FRAMES && !rc; i += SAMPLES) {
        if (i % RATE == 0)
            set_mode(TESTING, i == 0 ? "Fale agora: 3 s" : i == RATE ? "Fale agora: 2 s" : "Fale agora: 1 s");
        rc = esp_codec_dev_read(mic, buf + 2 * i, sizeof input);
        if (rc)
            break;
        for (int j = 2 * i; j < 2 * (i + SAMPLES); j++) {
            int value = abs((int)buf[j]);
            if (value > peak[j % 2])
                peak[j % 2] = value;
        }
    }
    int duration = (int)(now_ms() - start);
    const int use = peak[1] > peak[0];
    int gain = peak[use] > 0 ? 15000 / peak[use] : 1;
    if (gain < 1)
        gain = 1;
    if (gain > 12)
        gain = 12;
    int play_rc = 0;
    if (!rc) {
        set_mode(TESTING, "Reproduzindo sua voz");
        for (int i = 0; i < FRAMES && !play_rc; i += SAMPLES) {
            for (int j = 0; j < SAMPLES; j++)
                mono[j] = (int16_t)(gain * buf[(i + j) * 2 + use]);
            pcm_stereo(mono, output, SAMPLES);
            play_rc = esp_codec_dev_write(speaker, output, sizeof mono * 2);
        }
        memset(output, 0, sizeof output);
        if (!play_rc)
            play_rc = esp_codec_dev_write(speaker, output, sizeof output);
    }
    memset(mono, 0, sizeof mono);
    memset(input, 0, sizeof input);
    memset(buf, 0, FRAMES * 4);
    free(buf);
    snprintf(sound_report, sizeof sound_report,
             "ORBIT-CHARM-183 TEST %u TONE=%d MIC=%d PLAY=%d MS=%d PEAK=%d,%d GAIN=%d",
             ++sound_tests, tone_rc, rc, play_rc, duration, peak[0], peak[1], gain);
    set_mode(SETUP, rc || play_rc || tone_rc ? "Falha no audio. Reinicie." :
             peak[use] < 100 ? "Mic baixo. Fale mais perto" : "Teste concluido");
}
static void ring(void) {
    if (charm.mode == SPEAK || charm.mode == RECORD || !audio_ok)
        return;
    for (int i = 0; i < SAMPLES; i++)
        mono[i] = i % 32 < 16 ? 2100 : -2100;
    pcm_stereo(mono, output, SAMPLES);
    for (int j = 0; j < 14; j++)
        esp_codec_dev_write(speaker, output, sizeof mono * 2);
}
static void handle_message(Message *m) {
    if (m->op == 2) {
        if (charm.mode != SPEAK || !audio_ok)
            return;
        size_t frames = playback_24_to_16(&playback, (const int16_t *)m->data, output, (size_t)m->n / 2);
        if (frames && esp_codec_dev_write(speaker, output, (int)frames * 4) != 0)
            audio_ok = false;
        deadline = now_ms() + 45000;
        return;
    }
    cJSON *obj = cJSON_Parse(m->data);
    if (!obj)
        return;
    const char *kind = value(obj, "type");
    if (!strcmp(kind, "pair") && charm.mode == CONNECTING) {
        const char *p = value(obj, "code");
        if (strlen(p) == 6 && strspn(p, "ABCDEFGHJKLMNPQRSTUVWXYZ") == 6) {
            memcpy(charm.code, p, 7);
            set_mode(PAIR, "Digite no app em 3 min");
        }
    } else if (!strcmp(kind, "agent") && charm.mode == PAIR && charm.count < MAX_AGENTS) {
        const char *id = value(obj, "id");
        if (valid_id(id)) {
            Agent *a = &charm.agents[charm.count++];
            memcpy(a->id, id, 37);
            snprintf(a->name, sizeof a->name, "%s", value(obj, "name"));
            a->tint = color_for(value(obj, "color"));
            choose_art(a, value(obj, "orbi"), value(obj, "world"), value(obj, "color"), value(obj, "eyes"));
        }
    } else if (!strcmp(kind, "ready") && charm.mode == PAIR && charm.count) {
        memset(charm.code, 0, sizeof charm.code);
        set_mode(READY, audio_ok ? "Deslize para trocar" : "Falha no audio. Reinicie.");
    } else if (!strcmp(kind, "reply") && charm.mode == WAIT) {
        snprintf(charm.text, sizeof charm.text, "%s", value(obj, "text"));
        memset(&playback, 0, sizeof playback);
        deadline = now_ms() + 125000;
        set_mode(SPEAK, "Resposta");
    } else if (!strcmp(kind, "done") && charm.mode == SPEAK) {
        set_mode(READY, cJSON_IsTrue(cJSON_GetObjectItem(obj, "sound")) && audio_ok ? "Deslize para trocar"
                                                                                    : "Resposta em texto");
    } else if (!strcmp(kind, "ring"))
        ring();
    else if (!strcmp(kind, "error") && charm.count) {
        const char *why = value(obj, "reason");
        const char *msg = "Abra a conversa no Orbit";
        if (!strcmp(why, "silent") || !strcmp(why, "voice.bad_duration"))
            msg = "Fale novamente";
        if (!strcmp(why, "voice.plan"))
            msg = "Confira o plano no app";
        if (!strcmp(why, "voice.unavailable"))
            msg = "Ative a voz no app";
        if (!strcmp(why, "rate_limited") || !strcmp(why, "voice.limit"))
            msg = "Tente mais tarde";
        set_mode(READY, msg);
    }
    cJSON_Delete(obj);
}
static void stop_take(void) {
    send_json("{\"type\":\"cancel\"}");
    charm.text[0] = 0;
    set_mode(READY, "Interrompido");
}
static void finish_take(void) {
    if (frame_count < 15) {
        send_json("{\"type\":\"cancel\"}");
        set_mode(READY, "Segure por mais tempo");
        return;
    }
    if (send_json("{\"type\":\"finish\"}")) {
        deadline = now_ms() + 135000;
        set_mode(WAIT, "Aguardando resposta");
    }
}
static void handle_action(Action a) {
    if (charm.mode == SETUP && (a == NEXT || a == BACK)) {
        preview_step(a == NEXT ? 1 : -1);
        return;
    }
    if (charm.mode == SETUP && a == PRESS) {
        sound_test();
        return;
    }
    if (charm.mode == LOST && a == PRESS) {
        esp_restart();
        return;
    }
    if (a == PRESS && (charm.mode == SPEAK || charm.mode == WAIT))
        a = ABORT;
    if (!event(&charm, a))
        return;
    if (a == NEXT || a == BACK) {
        set_mode(READY, "Deslize para trocar");
        return;
    }
    if (a == ABORT) {
        stop_take();
        return;
    }
    if (a == RELEASE) {
        finish_take();
        return;
    }
    if (!audio_ok || esp_opus_enc_reset(encoder) != 0) {
        set_mode(READY, "Falha no audio. Reinicie.");
        return;
    }
    frame_count = 0;
    capture_start = now_ms();
    char msg[120];
    snprintf(msg, sizeof msg, "{\"type\":\"begin\",\"agent\":\"%s\",\"codec\":\"opus\"}",
             charm.agents[charm.index].id);
    if (send_json(msg)) {
        deadline = now_ms() + 30000;
        set_mode(RECORD, "Ouvindo...");
    }
}

// First boot. The USB helper sends credentials only after this firmware identifies itself.
static void configure_wifi(void) {
    set_mode(SETUP, "Conecte ao Orbit via USB");
    char line[768] = {0};
    size_t used = 0;
    int64_t next = 0;
    while (true) {
        if (now_ms() > next) {
            wire_line("ORBIT-CHARM-183 ORBIS_57");
            if (sound_report[0])
                wire_line(sound_report);
            wire_line(audio_ok ? "ORBIT-CHARM-183 AUDIO_OK" : "ORBIT-CHARM-183 AUDIO_ERROR");
            wire_line("ORBIT-CHARM-183 SETUP");
            next = now_ms() + 1500;
        }
        Action a;
        while (xQueueReceive(actions, &a, 0) == pdTRUE)
            handle_action(a);
        char c;
        while (wire_read(&c, 1, 0) == 1) {
            if (c == '\r')
                continue;
            if (c != '\n') {
                if (used < sizeof line - 1)
                    line[used++] = (char)c;
                continue;
            }
            line[used] = 0;
            used = 0;
            cJSON *o = cJSON_Parse(line);
            memset(line, 0, sizeof line);
            if (!o)
                continue;
            if (!strcmp(value(o, "transport"), "usb")) {
                cJSON_Delete(o);
                usb = true;
                wire_line("ORBIT-CHARM-183 USB");
                return;
            }
            const char *ssid = value(o, "ssid"), *pass = value(o, "password");
            wifi_config_t cfg = {0};
            if (strlen(ssid) > 0 && strlen(ssid) <= sizeof cfg.sta.ssid && strlen(pass) >= 8 &&
                strlen(pass) <= 63) {
                memcpy(cfg.sta.ssid, ssid, strlen(ssid));
                memcpy(cfg.sta.password, pass, strlen(pass));
                cfg.sta.threshold.authmode = WIFI_AUTH_WPA2_PSK;
                cJSON_Delete(o);
                esp_err_t rc = esp_wifi_set_config(WIFI_IF_STA, &cfg);
                memset(&cfg, 0, sizeof cfg);
                if (rc == ESP_OK) {
                    wire_line("ORBIT-CHARM-183 SAVED");
                    return;
                }
            } else
                cJSON_Delete(o);
            wire_line("ORBIT-CHARM-183 INVALID");
        }
        vTaskDelay(pdMS_TO_TICKS(20));
    }
}
static void failed(const char *reason) {
    memset(&charm, 0, sizeof charm);
    set_mode(LOST, reason);
    for (;;) {
        Action a;
        if (xQueueReceive(actions, &a, portMAX_DELAY) == pdTRUE && a == PRESS)
            esp_restart();
    }
}
void app_main(void) {
    actions = xQueueCreate(16, sizeof(Action));
    incoming = xQueueCreate(48, sizeof(Message));
    wifi_link = xEventGroupCreate();
    ESP_ERROR_CHECK(nvs_flash_init());
    wire_init();
    wire_line("ORBIT-CHARM-183 START");
    if (!actions || !incoming || !wifi_link || !bsp_display_start())
        abort();
    wire_line("ORBIT-CHARM-183 DISPLAY_OK");
    bsp_display_lock(0);
    create_panel();
    bsp_display_unlock();
    bsp_display_backlight_on();
    set_mode(CONNECTING, "Iniciando");
    audio_ok = init_audio();
    wire_line(audio_ok ? "ORBIT-CHARM-183 AUDIO_OK" : "ORBIT-CHARM-183 AUDIO_ERROR");
    ESP_ERROR_CHECK(esp_netif_init());
    ESP_ERROR_CHECK(esp_event_loop_create_default());
    esp_netif_create_default_wifi_sta();
    wifi_init_config_t defaults = WIFI_INIT_CONFIG_DEFAULT();
    ESP_ERROR_CHECK(esp_wifi_init(&defaults));
    ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_STA));
    ESP_ERROR_CHECK(esp_event_handler_register(WIFI_EVENT, WIFI_EVENT_STA_DISCONNECTED, network, NULL));
    ESP_ERROR_CHECK(esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP, network, NULL));
    wifi_config_t cfg = {0};
    ESP_ERROR_CHECK(esp_wifi_get_config(WIFI_IF_STA, &cfg));
    if (cfg.sta.ssid[0]) {
        set_mode(CONNECTING, "Toque para configurar USB");
        Action boot_action;
        if (xQueueReceive(actions, &boot_action, pdMS_TO_TICKS(2400)) == pdTRUE && boot_action == PRESS)
            configure_wifi();
    } else
        configure_wifi();
    memset(&cfg, 0, sizeof cfg);
    if (!usb) {
        ESP_ERROR_CHECK(esp_wifi_start());
        for (int attempt = 0; attempt < 2; attempt++) {
            set_mode(CONNECTING, "Wi-Fi 2.4 GHz");
            esp_wifi_connect();
            if (xEventGroupWaitBits(wifi_link, 1, pdFALSE, pdTRUE, pdMS_TO_TICKS(25000)) & 1)
                break;
            if (attempt)
                failed("Confira a rede e reinicie");
            configure_wifi();
            if (usb)
                break;
        }
    }
    if (!usb) {
        set_mode(CONNECTING, "Sincronizando hora");
        esp_sntp_config_t ntp = ESP_NETIF_SNTP_DEFAULT_CONFIG("pool.ntp.org");
        ESP_ERROR_CHECK(esp_netif_sntp_init(&ntp));
        if (esp_netif_sntp_sync_wait(pdMS_TO_TICKS(25000)) != ESP_OK)
            failed("Sem hora. Confira a rede");
        if (strncmp(CONFIG_ORBIT_CHARM_URL, "wss://", 6))
            failed("Use um servidor WSS");
        set_mode(CONNECTING, "Orbit");
        esp_websocket_client_config_t config = {.uri = CONFIG_ORBIT_CHARM_URL,
                                                .crt_bundle_attach = esp_crt_bundle_attach,
                                                .disable_auto_reconnect = true,
                                                .buffer_size = 4096,
                                                .task_stack = 8192,
                                                .network_timeout_ms = 10000};
        ws = esp_websocket_client_init(&config);
        if (!ws)
            failed("Sem memoria. Reinicie.");
        ESP_ERROR_CHECK(esp_websocket_register_events(ws, WEBSOCKET_EVENT_ANY, on_ws, NULL));
        ESP_ERROR_CHECK(esp_websocket_client_start(ws));
    } else {
        set_mode(CONNECTING, "Orbit via USB");
        wire_start();
    }
    deadline = now_ms() + 30000;
    while (!atomic_load(&lost)) {
        Action a;
        if (atomic_exchange(&lost_touch, false) && charm.mode == RECORD)
            stop_take();
        while (xQueueReceive(actions, &a, 0) == pdTRUE)
            handle_action(a);
        if (charm.mode == RECORD) {
            if (!capture()) {
                stop_take();
                set_mode(READY, "Erro de audio. Tente de novo.");
            } else if (++frame_count == MAX_PACKETS || now_ms() >= deadline)
                finish_take();
        } else if (charm.mode == CONNECTING && now_ms() > deadline)
            break;
        else if ((charm.mode == SPEAK || charm.mode == WAIT) && now_ms() > deadline)
            stop_take();
        Message m;
        if (xQueueReceive(incoming, &m, charm.mode == RECORD ? 0 : pdMS_TO_TICKS(10)) == pdTRUE) {
            handle_message(&m);
            free(m.data);
        }
    }
    if (ws) {
        esp_websocket_client_stop(ws);
        esp_websocket_client_destroy(ws);
    }
    failed("Sessao encerrada");
}
