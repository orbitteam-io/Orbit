import { expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

/** Web Audio as far as the app's sounds use it: counts what starts, resumes and suspends. */
class FakeAudio {
  static made: FakeAudio[] = [];
  state: "suspended" | "running" = "suspended";
  currentTime = 0;
  destination = {};
  started = 0;
  resumes = 0;
  suspends = 0;
  constructor() {
    FakeAudio.made.push(this);
  }
  gains: number[] = [];
  createGain() {
    const node = { gain: { value: 1 }, connect() {} };
    queueMicrotask(() => this.gains.push(node.gain.value));
    return node;
  }
  createBuffer(_channels: number, length: number, rate: number) {
    return { duration: length / rate, getChannelData: () => new Float32Array(length) };
  }
  createBufferSource() {
    const audio = this;
    return {
      buffer: null,
      connect() {},
      start() {
        audio.started++;
      },
    };
  }
  resume() {
    this.resumes++;
    this.state = "running";
    return Promise.resolve();
  }
  suspend() {
    this.suspends++;
    this.state = "suspended";
    return Promise.resolve();
  }
}
(globalThis as { AudioContext?: unknown }).AudioContext = FakeAudio;

const { installSounds, setSoundChoice, soundChoice } = await import("../src/lib/sounds");
// A device that never chose plays nothing (ADR 0070 addendum of 2026-12-07): this one turns sounds on.
const choiceBefore = soundChoice();
const { playSound } = await import("@cyryx-orbit/client/lib/sounds");

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("sounds are off until the person turns them on", () => {
  expect(choiceBefore).toBe("off");
  setSoundChoice("tactile");
  expect(soundChoice()).toBe("tactile");
});

test("audio is on only to play: off a moment after the last sound, on again for the next one", async () => {
  installSounds();
  // Before the person's first click or key nothing plays.
  playSound("mention");
  const audio = FakeAudio.made[0];
  expect(audio?.started).toBe(0);
  window.dispatchEvent(new Event("pointerdown"));
  await wait(0);
  expect(audio?.state).toBe("running");
  // Nothing to play yet: the device is let go.
  await wait(1600);
  expect(audio?.state).toBe("suspended");
  expect(audio?.suspends).toBe(1);
  // A sound turns it on again and plays, then it goes off once the sound is over.
  playSound("reply");
  await wait(0);
  expect(audio?.state).toBe("running");
  expect(audio?.started).toBe(1);
  // A sound lasts under 1.6 s (sfx.test.ts), then 1.5 s more.
  await wait(3300);
  expect(audio?.state).toBe("suspended");
  expect(audio?.suspends).toBe(2);
  expect(FakeAudio.made).toHaveLength(1);
}, 10_000);

test("a request that waits on the person plays louder than the rest", async () => {
  const audio = FakeAudio.made[0];
  if (!audio) throw new Error("no audio");
  audio.gains.length = 0;
  playSound("attention");
  await wait(0);
  await wait(0);
  expect(audio.gains.some((g) => g > 1)).toBe(true);
}, 10_000);
