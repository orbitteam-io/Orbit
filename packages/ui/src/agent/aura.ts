/**
 * What the living avatars (live.ts) draw around the planet on the web, never in the engine itself: the phone replays
 * the engine's calls into Skia with solid fills only, so a soft glow or a fading spark lives here, on a real canvas.
 * A halo of the agent's own colors while it works or waits, three small stars rising while it thinks, and a fan of
 * sparks above it when its work ends. Everything stays inside the canvas the avatar already has
 * (`ACCESSORY_REACH`): nothing is cut at an edge.
 */
import { ACCESSORY_REACH, gradientOf } from "./engine.js";

type State = "idle" | "thinking" | "writing" | "waiting" | "sleeping";
type Color = Parameters<typeof gradientOf>[0];

/** Below this size (CSS pixels) a halo or a spark is only noise. */
export const AURA_MIN_SIZE = 24;
/** How long the sparks of finished work last, in seconds. */
export const DONE_SECONDS = 1.2;

const rgba = (hex: string, a: number) => {
  const n = Number.parseInt(hex.replace("#", "").slice(0, 6), 16);
  if (!Number.isFinite(n)) return `rgba(255,255,255,${a})`;
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
};

/** How strong the halo is per state: none at rest or asleep. */
const HALO = { idle: 0, sleeping: 0, waiting: 0.9, thinking: 1.1, writing: 1.25 } as const;

/**
 * The halo behind the body (x, y: its top left; s: its size). Its radius is the room the canvas leaves on its
 * narrowest side, so it fades out before any edge.
 */
export function drawHalo(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, color: Color, state: State) {
  const strength = HALO[state];
  if (!strength) return;
  const [top, bottom] = gradientOf(color);
  const cx = x + s / 2;
  const cy = y + s / 2;
  const r = s * (0.5 + Math.min(ACCESSORY_REACH.left, ACCESSORY_REACH.right)) * 0.98;
  const g = ctx.createRadialGradient(cx, cy, s * 0.36, cx, cy, r);
  g.addColorStop(0, rgba(top, 0.42 * strength));
  g.addColorStop(0.55, rgba(bottom, 0.18 * strength));
  g.addColorStop(1, rgba(bottom, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
}

/** A four-pointed star. */
function star(ctx: CanvasRenderingContext2D, px: number, py: number, r: number) {
  ctx.beginPath();
  for (let k = 0; k < 8; k++) {
    const rr = k % 2 ? r * 0.38 : r;
    const a = (k * Math.PI) / 4 - Math.PI / 2;
    ctx.lineTo(px + Math.cos(a) * rr, py + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
}

/** Thinking: three small stars rising in turn above the head's right side. */
export function drawTwinkle(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, t: number, dark: boolean) {
  const ink = dark ? "#dfe8ff" : "#5b6b9a";
  for (let i = 0; i < 3; i++) {
    const ph = (t * 1.1 + i / 3) % 1;
    const a = Math.sin(ph * Math.PI);
    ctx.fillStyle = rgba(ink, 0.95 * a);
    star(ctx, x + s * (0.62 + 0.13 * i), y - s * (0.02 + 0.18 * ph), s * 0.045 * a);
  }
}

/** Work just ended (`e` seconds ago): sparks fan out above the planet and fade. */
export function drawDone(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, e: number) {
  if (e < 0 || e > DONE_SECONDS) return;
  const k = e / DONE_SECONDS;
  const cx = x + s / 2;
  const cy = y + s / 2;
  for (let i = 0; i < 7; i++) {
    // From -120° to -60°: straight up and to the sides, where the canvas has room.
    const an = -Math.PI * (2 / 3) + (i / 6) * (Math.PI / 3);
    const d = s * (0.58 + 0.34 * k);
    ctx.fillStyle = i % 2 ? rgba("#ffecaa", 1 - k) : rgba("#8cf0be", 1 - k);
    star(ctx, cx + Math.cos(an) * d, cy + Math.sin(an) * d, s * 0.05 * (1 - k * 0.7));
  }
}

/** The lift of finished work: up and back down in its first half second (a fraction of the body). */
export const doneHop = (e: number) => (e < 0 || e > 0.5 ? 0 : Math.sin((e / 0.5) * Math.PI) * 0.08);

/** The slow bob of an agent that moves (a fraction of the body). */
export const bobOf = (t: number, seed: number) => Math.sin(t * 1.25 + seed * 2) * 0.018;

/** The surface's slow sway: the planet turning. */
export const spinOf = (t: number, seed: number) => Math.sin(t * 0.35 + seed) * 0.03;

/** The satellite's trail per state: only at work. */
export const trailOf = (state: State) => (state === "writing" ? 1.4 : state === "thinking" ? 0.8 : 0);
