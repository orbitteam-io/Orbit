import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import type { Message } from "@cyryx-orbit/client";
import { fakeMicrophone } from "@cyryx-orbit/ui/testing";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { ALYA_ID, createFakeApi, ENG_ID, ORG_ID, seedDm, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

const restore: (() => void)[] = [];
afterEach(() => {
  cleanup();
  for (const undo of restore.splice(0).reverse()) undo();
});

function install(on: object, key: string, value: unknown) {
  const was = Object.getOwnPropertyDescriptor(on, key);
  Object.defineProperty(on, key, { configurable: true, value });
  restore.push(() => {
    if (was) Object.defineProperty(on, key, was);
    else Reflect.deleteProperty(on, key);
  });
}

const start = "Ouvir em voz alta as respostas aos meus áudios";
const button = (name: string) => screen().getByRole("button", { name });
const click = (name: string) => act(async () => fireEvent.click(button(name)));

async function open(server = true, blockAutoplay = false) {
  restore.push(fakeMicrophone());
  const played: string[] = [];
  const paused: string[] = [];
  install(
    globalThis,
    "Audio",
    class extends EventTarget {
      constructor(public src: string) {
        super();
      }
      async play() {
        if (this.src?.includes("/messages/")) played.push(this.src);
        if (blockAutoplay && played.length === 1) throw new Error("Autoplay blocked");
      }
      pause() {
        if (this.src?.includes("/messages/")) paused.push(this.src);
      }
      removeAttribute() {}
    },
  );
  const state = seedState({ media: { voiceAvailable: true }, authConfig: { readAloud: server ? ["pt-BR"] : [] } });
  const channelId = seedDm(state, { type: "agent", id: ALYA_ID });
  const r = await renderApp(`/org/${ORG_ID}/dm/agent/${ALYA_ID}`, { api: createFakeApi(state) });
  await settle(7);
  const socket = r.sockets.last();
  await act(async () => socket.open());
  await act(async () => socket.push({ type: "subscribed", channelId }));
  await settle(3);
  const push = (event: Record<string, unknown>) =>
    act(async () => socket.push({ type: "event", channelId, event: { channelId, ...event } }));
  const post = (message: Message) => push({ type: "message.created", messageId: message.id, message });
  const record = async () => {
    await act(async () => {
      fireEvent.pointerDown(button("Gravar áudio"), { button: 0 });
      fireEvent.pointerUp(window);
    });
    await act(() => Bun.sleep(800));
  };
  const send = async () => {
    await record();
    await click("Enviar áudio");
    await settle(4);
    const clientId = state.calls.findLast((c) => c.method === "voice.send")?.args[1] as string;
    expect(clientId).toBeTruthy();
    await post({
      id: "take",
      clientId,
      channelId,
      threadId: null,
      author: { type: "person", id: "u-walter" },
      body: "Minha pergunta",
      meta: { voice: { clipId: "clip", durationMs: 810, peaks: [] } },
      mentionedAgentIds: [],
      agentRunId: null,
      createdAt: new Date().toISOString(),
    });
    await push({ type: "message.handled", messageId: "take", agentId: ALYA_ID, runId: "answer", status: "done" });
    await settle(4);
  };
  const reply = async (id: string, run = "answer", meta?: Message["meta"]) => {
    await post({
      id,
      channelId,
      threadId: null,
      author: { type: "agent", id: ALYA_ID },
      body: `Resposta ${id}`,
      mentionedAgentIds: [],
      agentRunId: run,
      createdAt: new Date().toISOString(),
      meta,
    });
    await settle(4);
  };
  return { record, send, reply, state, played, paused, router: r.router, socket, sockets: r.sockets };
}

describe("spoken turns in an agent DM", () => {
  test("on-device dictation is live, interruptible, and drafts text without uploading audio", async () => {
    const { state } = await open();
    let result: ((value: unknown) => void) | undefined;
    let released = 0;
    const track = Object.assign(new EventTarget(), {
      readyState: "live",
      stop: () => {
        released++;
      },
    });
    install(
      window,
      "SpeechRecognition",
      class {
        static available = async () => "available";
        processLocally = false;
        onresult?: (value: unknown) => void;
        start(t: unknown) {
          if (t === track && this.processLocally) result = this.onresult;
        }
        abort() {}
      },
    );
    install(navigator.mediaDevices, "getUserMedia", async () => ({
      getTracks: () => [track],
      getAudioTracks: () => [track],
    }));
    await click(start);
    await settle(2);
    await click("Ditar neste dispositivo");
    await act(async () => result?.({ results: [[{ transcript: "Preparar apresentação" }]] }));
    expect(document.querySelector(".ac-composer__voice-caption")?.textContent).toBe("Preparar apresentação");
    await click("Parar ditado");
    expect(released).toBe(1);
    const composer = document.querySelector(".ac-composer textarea") as HTMLTextAreaElement;
    expect(composer.value).toBe("");
    await click("Usar no rascunho");
    expect(composer.value).toBe("Preparar apresentação");
    expect(state.calls.some((c) => c.method === "chat.post" || c.method === "voice.send")).toBe(false);
    await act(async () => fireEvent.keyDown(composer, { key: "Enter" }));
    await settle(4);
    expect(state.calls.filter((c) => c.method === "chat.post")).toHaveLength(1);
    expect(state.calls.some((c) => c.method === "voice.send")).toBe(false);
    await click("Ditar neste dispositivo");
    await act(async () => fireEvent.keyDown(window, { key: "Escape" }));
    expect(released).toBe(2);
    expect(document.querySelector(".ac-composer__voice-caption")).toBeNull();
  });

  test("a missing language pack never falls back to a cloud recognizer or installs anything", async () => {
    const { record } = await open();
    let attempts = 0;
    install(
      window,
      "SpeechRecognition",
      class {
        static available = async () => "downloadable";
        static install = () => {
          attempts++;
        };
        processLocally = false;
        start() {
          attempts++;
        }
      },
    );
    const track = Object.assign(new EventTarget(), { readyState: "live", stop() {} });
    install(navigator.mediaDevices, "getUserMedia", async () => ({
      getTracks: () => [track],
      getAudioTracks: () => [track],
    }));
    await click(start);
    await record();
    expect(screen().queryByRole("button", { name: "Ditar neste dispositivo" })).toBeNull();
    expect(attempts).toBe(0);
    await click("Encerrar voz");
  });
  test("a tap interrupts speech instantly, before the next take asks permission", async () => {
    const { played, paused, send, reply, state } = await open();
    await click(start);
    await send();
    expect(document.querySelector(".ac-composer__voice-caption")?.textContent).toBe("Minha pergunta");
    await reply("right");
    expect(document.querySelector(".ac-composer__voice-caption")?.textContent).toBe("Resposta right");
    await act(async () => fireEvent.pointerDown(button("Gravar áudio"), { button: 0 }));
    expect(paused).toEqual(played);
    await act(async () => fireEvent.pointerCancel(window));
    expect(state.calls.filter((c) => c.method === "voice.send")).toHaveLength(1);
  });

  test("a network loss during playback never re-posts the take or replays on reconnect", async () => {
    const { played, paused, send, reply, state, socket, sockets } = await open();
    await click(start);
    await send();
    await reply("right");
    await act(async () => socket.drop());
    expect(paused).toEqual(played);
    for (let i = 0; i < 50 && sockets.last() === socket; i++) await act(() => Bun.sleep(50));
    expect(sockets.last()).not.toBe(socket);
    await act(async () => sockets.last().open());
    await settle(4);
    expect(played).toHaveLength(1);
    expect(state.calls.filter((c) => c.method === "voice.send")).toHaveLength(1);
    await click("Encerrar voz");
  });

  test("a voice approval stays visual and never triggers a decision or another upload", async () => {
    const { played, send, reply, state } = await open();
    await click(start);
    await send();
    await reply("approval", "answer", { approvalId: "ap-merge" });
    expect(button("Ver pedido de aprovação")).toBeTruthy();
    expect(played).toEqual([]);
    expect(state.calls.some((c) => c.method.startsWith("approvals.decide"))).toBe(false);
    expect(state.calls.filter((c) => c.method === "voice.send")).toHaveLength(1);
  });

  test("a selected device is exact, captions only use its live track and unplug cancels the take", async () => {
    const { state, record } = await open();
    const track = Object.assign(new EventTarget(), { readyState: "live", stop() {} });
    let input: MediaStreamConstraints | undefined;
    let recognizer: Local | undefined;
    let from: unknown;
    let aborted = 0;
    class Local {
      static available = async () => "available";
      processLocally = false;
      onresult?: (event: unknown) => void;
      start(t: unknown) {
        if (this.processLocally) from = t;
        recognizer = this;
      }
      abort() {
        aborted++;
      }
    }
    install(window, "SpeechRecognition", Local);
    install(navigator.mediaDevices, "enumerateDevices", async () => [
      { kind: "audioinput", deviceId: "headset", label: "USB" },
      { kind: "videoinput", deviceId: "camera", label: "Camera" },
    ]);
    install(navigator.mediaDevices, "getUserMedia", async (c: MediaStreamConstraints) => {
      input = c;
      return { getTracks: () => [track], getAudioTracks: () => [track] };
    });
    await click(start);
    await settle(2);
    expect(input).toBeUndefined();
    await act(async () =>
      fireEvent.change(screen().getByRole("combobox", { name: "Microfone" }), { target: { value: "headset" } }),
    );
    await record();
    expect(input?.audio).toMatchObject({ deviceId: { exact: "headset" }, echoCancellation: true });
    expect(from).toBe(track);
    await act(async () => recognizer?.onresult?.({ results: [[{ transcript: "teste local" }]] }));
    expect(document.querySelector(".ac-composer__voice-caption")?.textContent).toBe("teste local");
    await act(async () => track.dispatchEvent(new Event("ended")));
    expect(aborted).toBe(1);
    expect(document.querySelector(".ac-composer__voice")).toBeNull();
    expect(document.querySelector(".ac-composer__voice-caption")).toBeNull();
    expect(state.calls.some((c) => c.method === "voice.send")).toBe(false);
  });
  test("only the selected agent's actual reply to the sent recording plays, once, and the user can stop it", async () => {
    const { played, paused, send, reply } = await open();
    await click(start);
    expect(document.querySelector(".ac-composer__voice")).toBeNull();
    await send();
    await reply("unrelated", "other");
    await reply("progress", "answer", { sayNow: true });
    expect(played).toEqual([]);
    await reply("right");
    await reply("later");
    expect(played).toEqual([`/api/app/organizations/${ORG_ID}/messages/right/audio?language=pt-BR`]);
    await click("Parar leitura");
    expect(paused).toEqual(played);
    await click("Encerrar voz");
    expect(button(start)).toBeTruthy();
  });

  test("ordinary voice notes never trigger playback", async () => {
    const { send, reply, played } = await open();
    await send();
    await reply("ordinary");
    expect(played).toEqual([]);
  });

  test("when autoplay is blocked the same reply can be played with a click, with no new upload", async () => {
    const { send, reply, played, state } = await open(true, true);
    await click(start);
    await send();
    await reply("blocked");
    await click("Ouvir resposta");
    expect(played).toHaveLength(2);
    expect(played[0]).toBe(played[1]);
    expect(state.calls.filter((c) => c.method === "voice.send")).toHaveLength(1);
    await click("Encerrar voz");
    expect(button(start)).toBeTruthy();
  });

  test("ending mode before a reply arrives leaves the message in chat without playing it", async () => {
    const { send, reply, played } = await open();
    await click(start);
    await send();
    await click("Encerrar voz");
    await reply("delayed");
    expect(played).toEqual([]);
    expect(button(start)).toBeTruthy();
  });

  test("leaving the DM stops playback and no voice-mode switch appears in a public channel", async () => {
    const { send, reply, played, paused, router } = await open();
    await click(start);
    await send();
    await reply("right");
    expect(played).toHaveLength(1);
    await act(async () =>
      router.navigate({ to: "/org/$orgId/c/$channelId", params: { orgId: ORG_ID, channelId: ENG_ID } }),
    );
    await settle(6);
    expect(paused).toEqual(played);
    expect(screen().queryByRole("button", { name: start })).toBeNull();
  });

  test("a page hidden while recording cancels the take without sending it", async () => {
    const { record, state } = await open();
    await click(start);
    await record();
    expect(document.querySelector(".ac-composer__voice")).toBeTruthy();
    install(document, "visibilityState", "hidden");
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(document.querySelector(".ac-composer__voice")).toBeNull();
    expect(state.calls.some((c) => c.method === "voice.send")).toBe(false);
    expect(button(start)).toBeTruthy();
  });

  test("without a server voice, a matching local voice is required and cancellable", async () => {
    const synth = new EventTarget();
    const voices = [{ lang: "pt-BR", localService: false }];
    const spoken: { voice: unknown; text: string }[] = [];
    let stopped = false;
    install(
      window,
      "speechSynthesis",
      Object.assign(synth, {
        getVoices: () => voices,
        speak: (utterance: SpeechSynthesisUtterance) => spoken.push(utterance),
        cancel: () => {
          stopped = true;
        },
      }),
    );
    install(
      window,
      "SpeechSynthesisUtterance",
      class {
        constructor(public text: string) {}
      },
    );
    const { reply, send, played } = await open(false);
    expect(screen().queryByRole("button", { name: start })).toBeNull();
    const local = { lang: "pt-BR", localService: true };
    voices.push(local);
    await act(async () => synth.dispatchEvent(new Event("voiceschanged")));
    await click(start);
    await send();
    await reply("local");
    expect(spoken[0]?.text).toBe("Resposta local");
    expect(spoken[0]?.voice).toBe(local);
    expect(played).toEqual([]);
    await click("Parar leitura");
    expect(stopped).toBe(true);
  });
});
