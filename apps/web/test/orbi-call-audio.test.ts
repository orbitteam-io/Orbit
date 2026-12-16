import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";
import { listenForTurn, speakTurn } from "../src/lib/orbi-call-audio";

import { playReply } from "../src/lib/orbi-call-media";

setupDom();
const restore: (() => void)[] = [];
function replace(key: string, value: unknown) {
  const original = Object.getOwnPropertyDescriptor(window, key);
  Object.defineProperty(window, key, { configurable: true, value });
  restore.push(() => {
    if (original) Object.defineProperty(window, key, original);
    else Reflect.deleteProperty(window, key);
  });
}
const timers = new Map<number, () => void>();
function tick() {
  const [id, callback] = Array.from(timers.entries())[0] ?? [];
  if (!callback || !id) throw new Error("No pending timer");
  timers.delete(id);
  callback();
}
beforeEach(() => {
  let next = 0;
  replace("setTimeout", (fn: () => void) => {
    timers.set(++next, fn);
    return next;
  });
  replace("clearTimeout", (id: number) => timers.delete(id));
});
afterEach(() => {
  for (const reset of restore.splice(0).reverse()) reset();
  timers.clear();
});

class FakeSpeech {
  static available = mock(async () => "available");
  processLocally = false;
  lang = "";
  continuous = false;
  interimResults = false;
  onend?: () => void;
  onerror?: (event: { error: string }) => void;
  onresult?: (event: { results: { isFinal: boolean; 0: { transcript: string } }[] }) => void;
  stop = mock();
  abort = mock();
  start() {
    started.push(this);
  }
  result(transcript: string, isFinal: boolean) {
    this.onresult?.({ results: [{ 0: { transcript }, isFinal }] });
  }
}
const started: FakeSpeech[] = [];
function listen(recognizer: unknown = FakeSpeech) {
  started.length = 0;
  replace("SpeechRecognition", recognizer);
  const partial = mock();
  const complete = mock();
  const failed = mock();
  const cancel = listenForTurn("pt", partial, complete, failed);
  return { partial, complete, failed, cancel };
}

test("local continuous captions pause for finalization, release the mic and emit one complete turn", async () => {
  const callbacks = listen();
  await Promise.resolve();
  const rec = started[0];
  if (!rec) throw new Error("Expected local recognition to start");
  expect(FakeSpeech.available).toHaveBeenCalledWith({ langs: ["pt-BR"], processLocally: true });
  expect([rec.lang, rec.processLocally, rec.continuous, rec.interimResults]).toEqual(["pt-BR", true, true, true]);
  rec.result("um", false);
  expect(callbacks.partial).toHaveBeenCalledWith("um");
  tick();
  expect(rec.stop).toHaveBeenCalledTimes(1);
  expect(callbacks.complete).not.toHaveBeenCalled();
  rec.result(" um teste ", true);
  rec.result("late", true);
  callbacks.cancel();
  expect(callbacks.complete.mock.calls).toEqual([["um teste"]]);
  expect(callbacks.failed).not.toHaveBeenCalled();
  expect(rec.abort).toHaveBeenCalledTimes(1);
  expect(timers.size).toBe(0);
});

test("silent ends retry with a bound and never submit an empty turn", async () => {
  const callbacks = listen();
  await Promise.resolve();
  for (let i = 0; i < 3; i++) {
    started[i]?.onerror?.({ error: "no-speech" });
    tick();
    await Promise.resolve();
  }
  started[3]?.onend?.();
  expect(started).toHaveLength(4);
  expect(callbacks.failed).toHaveBeenCalledTimes(1);
  expect(callbacks.complete).not.toHaveBeenCalled();
  expect(timers.size).toBe(0);
});

test("cancel while checking availability or capturing prevents late callbacks and clears timeouts", async () => {
  const first = listen();
  first.cancel();
  await Promise.resolve();
  expect(started).toHaveLength(0);
  const second = listen();
  await Promise.resolve();
  const rec = started[0];
  if (!rec) throw new Error("Expected local recognition to start");
  rec.result("unfinished", false);
  second.cancel();
  rec.onend?.();
  expect(rec.abort).toHaveBeenCalledTimes(1);
  expect(second.failed).not.toHaveBeenCalled();
  expect(second.complete).not.toHaveBeenCalled();
  expect(timers.size).toBe(0);
});

test("legacy recognizers and missing language packs never start, even if a cloud service exists", async () => {
  class Legacy {
    static available = FakeSpeech.available;
    start = mock();
  }
  class MissingPack extends FakeSpeech {
    static available = mock(async () => "downloadable");
  }
  for (const engine of [Legacy, MissingPack, class {}]) {
    const callbacks = listen(engine);
    await Promise.resolve();
    expect(callbacks.failed).toHaveBeenCalledTimes(1);
    expect(started).toHaveLength(0);
  }
});

function playback() {
  const voices = [
    { localService: false, lang: "pt-BR" },
    { localService: true, lang: "en-US" },
  ];
  const synth = Object.assign(new window.EventTarget(), { getVoices: () => voices, speak: mock(), cancel: mock() });
  replace("speechSynthesis", synth);
  replace(
    "SpeechSynthesisUtterance",
    class {
      constructor(public text: string) {}
    },
  );
  const done = mock();
  const failed = mock();
  const cancel = speakTurn("pt", "Olá", 1, done, failed);
  return { synth, voices, done, failed, cancel };
}

test("waits for installed voices, uses the agent's local voice and completes once", () => {
  const { synth, voices, done, failed, cancel } = playback();
  expect(synth.speak).not.toHaveBeenCalled();
  voices.push({ localService: true, lang: "pt-BR" }, { localService: true, lang: "pt-BR" });
  synth.dispatchEvent(new window.Event("voiceschanged"));
  const utterance = synth.speak.mock.calls[0]?.[0];
  expect(utterance.voice).toBe(voices[3]);
  expect(utterance.text).toBe("Olá");
  utterance.onend();
  cancel();
  expect(done).toHaveBeenCalledTimes(1);
  expect(failed).not.toHaveBeenCalled();
  expect(synth.cancel).not.toHaveBeenCalled();
  expect(timers.size).toBe(0);
});

test("remote-only voices fail closed and cannot play after timeout", () => {
  const { synth, voices, failed } = playback();
  tick();
  voices.push({ localService: true, lang: "pt-BR" });
  synth.dispatchEvent(new window.Event("voiceschanged"));
  expect(failed).toHaveBeenCalledTimes(1);
  expect(synth.speak).not.toHaveBeenCalled();
});

test("cancel silences playback and suppresses both callbacks", () => {
  const { synth, voices, done, failed, cancel } = playback();
  voices.push({ localService: true, lang: "pt" });
  synth.dispatchEvent(new window.Event("voiceschanged"));
  const late = synth.speak.mock.calls[0]?.[0].onend;
  cancel();
  late();
  expect(synth.cancel).toHaveBeenCalledTimes(1);
  expect(done).not.toHaveBeenCalled();
  expect(failed).not.toHaveBeenCalled();
});

test("a silent speech engine times out and never blocks the next turn", () => {
  const { synth, voices, done, failed } = playback();
  voices.push({ localService: true, lang: "pt-BR" });
  synth.dispatchEvent(new window.Event("voiceschanged"));
  tick();
  expect(synth.cancel).toHaveBeenCalledTimes(1);
  expect(failed).toHaveBeenCalledTimes(1);
  expect(done).not.toHaveBeenCalled();
});

test("Orbit playback only plays the active reply and cancels a late decode", async () => {
  const original = globalThis.fetch;
  const start = mock(),
    stop = mock(),
    failed = mock(),
    done = mock();
  const node = { start, stop, disconnect: mock(), connect: mock(), onended: null as null | (() => void) };
  const context = {
    state: "running",
    decodeAudioData: async () => ({ duration: 2 }),
    createBufferSource: () => node,
  } as unknown as AudioContext;
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return new Response(new Uint8Array([1, 2]));
  }) as typeof fetch;
  try {
    const audio = { context, url: "/lens/calls/test", language: "en" as const };
    const first = playReply(audio, "one", done, failed);
    first();
    await Bun.sleep(5);
    expect(start).not.toHaveBeenCalled();
    const room = { id: "room" } as unknown as AudioNode;
    const monitor = { id: "local" } as unknown as AudioNode;
    const second = playReply(audio, "two", done, failed, room, monitor);

    await Bun.sleep(5);
    expect(start).toHaveBeenCalledTimes(1);
    expect(node.connect.mock.calls).toEqual([[monitor], [room]]);
    expect(calls).toEqual(["/lens/calls/test/speak", "/lens/calls/test/speak"]);
    second();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(done).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
  } finally {
    globalThis.fetch = original;
  }
});
