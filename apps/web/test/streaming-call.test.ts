import { afterEach, expect, mock, test } from "bun:test";
import { callCheck } from "../src/lib/call-check";
import { playReply, spokenReply } from "../src/lib/orbi-call-media";

const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});
function playback() {
  let writer!: ReadableStreamDefaultController<Uint8Array>;
  const cancelled = mock();
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      writer = c;
    },
    cancel: cancelled,
  });
  const requests: RequestInit[] = [];
  globalThis.fetch = (async (_: RequestInfo | URL, options: RequestInit) => {
    requests.push(options);
    return new Response(stream, { headers: { "Content-Type": "audio/pcm;rate=24000" } });
  }) as typeof fetch;
  const players: { onended: null | (() => void); start: ReturnType<typeof mock>; stop: ReturnType<typeof mock> }[] = [];
  const data: Float32Array[] = [];
  const context = {
    state: "running",
    currentTime: 1,
    createBuffer: (channels: number, size: number, rate: number) => {
      expect([channels, rate]).toEqual([1, 24000]);
      const block = new Float32Array(size);
      data.push(block);
      return { duration: size / rate, getChannelData: () => block };
    },
    createBufferSource: () => {
      const player = { start: mock(), stop: mock(), connect: mock(), disconnect: mock(), onended: null };
      players.push(player);
      return player;
    },
  } as unknown as AudioContext;
  const done = mock(),
    failed = mock(),
    playing = mock();
  const cancel = playReply(
    { context, url: "/call", language: "pt", voiceSlot: 5 },
    "Olá",
    done,
    failed,
    undefined,
    undefined,
    playing,
  );
  return { requests, players, writer, done, failed, playing, cancel, cancelled, data };
}
test("plays PCM before EOF, reconstructs odd packets and waits for all scheduled audio", async () => {
  const c = playback();
  c.writer.enqueue(Uint8Array.of(0, 128, 255));
  await Bun.sleep(5);
  expect(c.playing).toHaveBeenCalledTimes(1);
  expect(c.players[0]?.start).toHaveBeenCalledWith(1);
  expect(new Headers(c.requests[0]?.headers).get("accept")).toBe("audio/pcm");
  expect(JSON.parse(String(c.requests[0]?.body))).toEqual({ voiceSlot: 5, text: "Olá", language: "pt" });
  c.writer.enqueue(Uint8Array.of(127, 0, 64));
  c.writer.close();
  await Bun.sleep(5);
  expect(c.players[1]?.start).toHaveBeenCalledWith(1 + 1 / 24000);
  expect(c.data.flatMap((d) => Array.from(d))).toEqual([-1, 32767 / 32768, 0.5]);
  expect(c.playing).toHaveBeenCalledTimes(1);
  c.players[0]?.onended?.();
  await Bun.sleep(1);
  expect(c.done).not.toHaveBeenCalled();
  c.players[1]?.onended?.();
  await Bun.sleep(1);
  expect(c.done).toHaveBeenCalledTimes(1);
  expect(c.failed).not.toHaveBeenCalled();
});
test("barge-in cancels the response reader and every scheduled PCM source", async () => {
  const c = playback();
  c.writer.enqueue(Uint8Array.of(0, 1));
  c.writer.enqueue(Uint8Array.of(0, 2));
  await Bun.sleep(5);
  c.cancel();
  await Bun.sleep(1);
  expect(c.cancelled).toHaveBeenCalledTimes(1);
  expect(c.players).toHaveLength(2);
  for (const player of c.players) expect(player.stop).toHaveBeenCalledTimes(1);
  expect(c.done).not.toHaveBeenCalled();
  expect(c.failed).not.toHaveBeenCalled();
});
test("a truncated last sample indicates partial playback to prevent replay", async () => {
  const c = playback();
  c.writer.enqueue(Uint8Array.of(0, 1, 2));
  c.writer.close();
  await Bun.sleep(5);
  expect(c.failed).toHaveBeenCalledWith(true);
  expect(c.done).not.toHaveBeenCalled();
});

test("starts the first sentence before completion and never overlaps or repeats it", async () => {
  const heard: string[] = [];
  let release!: () => void;
  const speech = spokenReply(async (text) => {
    heard.push(text);
    if (heard.length === 1)
      await new Promise<void>((resolve) => {
        release = resolve;
      });
  });
  speech.delta("The total is 1.");
  expect(heard).toEqual([]);
  speech.delta("25. ");
  expect(heard).toEqual(["The total is 1.25."]);
  speech.delta("Next.");
  const finished = speech.finish("The total is 1.25. Next.");
  expect(heard).toHaveLength(1);
  release();
  await finished;
  expect(heard).toEqual(["The total is 1.25.", "Next."]);
});

test("rejected fragments never invalidate a completed interruption or authorize another reply", async () => {
  const sources: { onended?: () => void }[] = [];
  const context = {
    createMediaStreamDestination: () => ({ stream: { getTracks: () => [] } }),
    createBufferSource: () => {
      const source = { start: mock(), stop: mock(), connect: mock(), onended: undefined };
      sources.push(source);
      return source;
    },
    decodeAudioData: async () => ({}),
  } as unknown as AudioContext;
  globalThis.fetch = (async () => new Response("audio")) as unknown as typeof fetch;
  const failed = mock();
  const check = callCheck({ context, url: "/test", language: "en" }, failed);
  await Bun.sleep(5);
  expect(check.playing()).toBe(true);
  sources[0]?.onended?.();
  expect(check.playing()).toBe(false);
  expect(check.accept()).toBe(true);
  expect(check.accept()).toBe(false);
  check.playback();
  check.pause();
  sources[1]?.onended?.();
  expect(check.accept()).toBe(true);
  expect(check.expectingInput()).toBe(false);
  expect(check.accept()).toBe(false);
  expect(check.passed()).toBe(false);
  check.playback();
  expect(check.passed()).toBe(true);
  expect(check.accept()).toBe(false);
  expect(check.passed()).toBe(true);
  expect(failed).not.toHaveBeenCalled();
  check.stop();
});
