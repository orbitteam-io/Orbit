import { afterEach, expect, mock, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";
import { roomSpeech } from "../src/lib/orbi-call";
import { recordTurn } from "../src/lib/orbi-call-media";

setupDom();
const reset: (() => void)[] = [];
afterEach(() => {
  for (const restore of reset.splice(0).reverse()) restore();
});
function patch(obj: object, key: string, value: unknown) {
  const before = Object.getOwnPropertyDescriptor(obj, key);
  Object.defineProperty(obj, key, { value, configurable: true });
  reset.push(() => {
    if (before) Object.defineProperty(obj, key, before);
    else Reflect.deleteProperty(obj, key);
  });
}
function capture(syntheticPlaying?: () => boolean) {
  let clock = 0,
    level = 0,
    started = 0;
  let tick = () => {};
  const track = { stop: mock() };
  const stream = { getTracks: () => [track] } as unknown as MediaStream;
  const context = {
    state: "running",
    createMediaStreamSource: () => ({ connect: mock(), disconnect: mock() }),
    createAnalyser: () => ({ getFloatTimeDomainData: (samples: Float32Array) => samples.fill(level) }),
  } as unknown as AudioContext;
  patch(window, "setInterval", (fn: () => void) => {
    tick = fn;
    return 12345;
  });
  patch(window, "clearInterval", () => {
    tick = () => {};
  });
  patch(performance, "now", () => clock);
  patch(
    globalThis,
    "MediaRecorder",
    class {
      static isTypeSupported() {
        return true;
      }
      mimeType = "audio/webm";
      state = "inactive";
      ondataavailable?: (event: { data: Blob }) => void;
      onstop?: () => void;
      start() {
        this.state = "recording";
        started++;
      }
      stop() {
        this.state = "inactive";
        queueMicrotask(() => {
          this.ondataavailable?.({ data: new Blob(["voice"]) });
          this.onstop?.();
        });
      }
    },
  );
  const requests: { signal: AbortSignal; respond: (text: string) => void }[] = [];
  patch(
    globalThis,
    "fetch",
    (_: string, options: RequestInit) =>
      new Promise((resolve) =>
        requests.push({
          signal: options.signal as AbortSignal,
          respond: (text) => resolve(Response.json({ text })),
        }),
      ),
  );
  const onSpeech = mock(),
    complete = mock(),
    failed = mock();
  const stop = recordTurn({ context, url: "/call", language: "en" }, () => {}, complete, failed, false, stream, {
    onSpeech,
    syntheticPlaying,
  });
  reset.push(stop);
  function advance(n: number, volume: number) {
    level = volume;
    for (let i = 0; i < n; i++) {
      clock += 50;
      tick();
    }
  }
  async function phrase() {
    advance(6, 0.1);
    advance(10, 0);
    await Bun.sleep(1);
  }
  return { onSpeech, complete, failed, stop, requests, track, phrase, advance, started: () => started };
}
test("continuous capture detects interruptions while the preceding speech is still being transcribed", async () => {
  const c = capture();
  c.advance(2, 0.1);
  c.advance(2, 0);
  c.advance(2, 0.1);
  c.advance(2, 0);
  expect(c.onSpeech).not.toHaveBeenCalled();
  await c.phrase();
  await c.phrase();
  expect(c.onSpeech).toHaveBeenCalledTimes(2);
  expect(c.started()).toBe(3);
  expect(c.requests).toHaveLength(1);
  c.requests[0]?.respond("first");
  await Bun.sleep(1);
  expect(c.requests).toHaveLength(2);
  c.requests[1]?.respond("second");
  await Bun.sleep(1);
  expect(c.complete.mock.calls).toEqual([["first"], ["second"]]);
  expect(c.failed).not.toHaveBeenCalled();
  c.stop();
  expect(c.track.stop).not.toHaveBeenCalled();
});
test("revoking a microphone cancels active and pending transcriptions and ignores late text", async () => {
  const c = capture();
  await c.phrase();
  await c.phrase();
  c.stop();
  expect(c.requests[0]?.signal.aborted).toBe(true);
  c.requests[0]?.respond("late");
  await Bun.sleep(1);
  expect(c.requests).toHaveLength(1);
  expect(c.complete).not.toHaveBeenCalled();
  expect(c.track.stop).not.toHaveBeenCalled();
});
test("overloaded transcription fails closed rather than sending a stale backlog", async () => {
  const c = capture();
  for (let i = 0; i < 5; i++) await c.phrase();
  expect(c.failed).toHaveBeenCalledWith("backlog");
  expect(c.requests[0]?.signal.aborted).toBe(true);
  expect(c.requests).toHaveLength(1);
});

test("overlapping participants are heard in onset order even when transcription finishes in reverse", () => {
  const deliver = mock();
  const room = roomSpeech(deliver);
  const host = room.start(new AbortController().signal);
  const guest = room.start(new AbortController().signal, "Guest");
  guest("What about Tuesday?");
  expect(deliver).not.toHaveBeenCalled();
  host("We are closed Monday.");
  expect(deliver.mock.calls).toEqual([
    [
      [
        { text: "We are closed Monday.", guest: undefined },
        { text: "What about Tuesday?", guest: "Guest" },
      ],
    ],
  ]);
  guest("late");
  expect(deliver).toHaveBeenCalledTimes(1);
});

test("a withdrawn guest cannot contribute buffered text or hold up another speaker", async () => {
  const deliver = mock();
  const room = roomSpeech(deliver);
  const guest = new AbortController();
  const host = room.start(new AbortController().signal);
  room.start(guest.signal, "Guest")("withdrawn");
  guest.abort();
  host("Still here.");
  await Promise.resolve();
  expect(deliver.mock.calls).toEqual([[[{ text: "Still here.", guest: undefined }]]]);
  const stale = room.start(new AbortController().signal);
  room.reset();
  stale("after ending");
  expect(deliver).toHaveBeenCalledTimes(1);
});

test("a prolonged overlap is bounded and stale speech cannot trigger a new reply", () => {
  const deliver = mock();
  const overflow = mock();
  const room = roomSpeech(deliver, overflow);
  const old = Array.from({ length: 16 }, () => room.start(new AbortController().signal));
  const next = room.start(new AbortController().signal);
  for (const finish of old) finish("stale");
  expect(overflow).toHaveBeenCalledTimes(1);
  expect(deliver).not.toHaveBeenCalled();
  next("new");
  expect(deliver).toHaveBeenCalledTimes(1);
});

test("a pause inside a synthetic question cannot create a third transcription", async () => {
  let playing = true;
  const c = capture(() => playing);
  await c.phrase();
  expect(c.requests).toHaveLength(0);
  c.advance(6, 0.1);
  playing = false;
  c.advance(10, 0);
  await Bun.sleep(1);
  expect(c.requests).toHaveLength(1);
  expect(c.onSpeech).toHaveBeenCalledTimes(1);
});
