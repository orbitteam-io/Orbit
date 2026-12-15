/**
 * The agents' stickers (ADR 0091): each agent of a workspace has one per mood, drawn from its own look by the
 * agent engine (engine.js), so nothing is uploaded and a new agent has its stickers at once. A sticker is a moment
 * of a loop: `drawSticker` draws the frame at time `t` (seconds) on a square of side `S` (canvas pixels).
 *
 * It draws with the engine's `Ctx2D` subset only (no clearing, no global alpha): the phone app replays the same
 * drawing on Skia. The caller clears the square first.
 */
import {
  type AgentColorName,
  type Ctx2D,
  drawAccessory,
  drawAgent,
  type EyeStyle,
  gradientOf,
  type Pose,
  rgbOf,
} from "./engine.js";
import { drawOrbi } from "./painted";

/** The moods, in the picker's order (the server's `STICKER_MOODS`). */
export const STICKER_MOODS = ["celebrate", "love", "deal", "thinking", "wow", "dizzy", "wave"] as const;
export type StickerMood = (typeof STICKER_MOODS)[number];

/**
 * One hail: the sticker sends its signal this long, then rests as long. The right hand's hello on a
 * person's first visit to its DM (ADR 0137 §6) plays one wave and stops on its still frame.
 */
export const WAVE_SECONDS = 1.6;

/** An agent's look as stored (unknown values draw the default look). */
export interface StickerLook {
  orbi?: string;
  portrait?: number;
  color?: string;
  eyes?: string;
  accessory?: string;
  world?: string;
  navigator?: boolean;
}

/** The frame shown when nothing moves (reduced motion): a moment where every mood reads at a glance. */
export const STICKER_STILL_T = 0.6;

/**
 * The moods' props, drawn as smooth vector shapes in the agent's own tones. Each is laid out in a unit box (0..1) at
 * (x, y) with side `u`: a heart, a question mark, a bang, a four-point spark, a check, and the hail's signal arcs.
 */
function heart(ctx: Ctx2D, x: number, y: number, u: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x + u * 0.5, y + u * 0.92);
  ctx.bezierCurveTo(x + u * 0.06, y + u * 0.6, x - u * 0.04, y + u * 0.18, x + u * 0.28, y + u * 0.1);
  ctx.bezierCurveTo(x + u * 0.42, y + u * 0.06, x + u * 0.5, y + u * 0.2, x + u * 0.5, y + u * 0.26);
  ctx.bezierCurveTo(x + u * 0.5, y + u * 0.2, x + u * 0.58, y + u * 0.06, x + u * 0.72, y + u * 0.1);
  ctx.bezierCurveTo(x + u * 1.04, y + u * 0.18, x + u * 0.94, y + u * 0.6, x + u * 0.5, y + u * 0.92);
  ctx.closePath();
  ctx.fill();
}

function line(ctx: Ctx2D, color: string, width: number) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
}

function dot(ctx: Ctx2D, x: number, y: number, r: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, r, r, 0, 0, Math.PI * 2);
  ctx.fill();
}

function question(ctx: Ctx2D, x: number, y: number, u: number, color: string) {
  line(ctx, color, u * 0.16);
  ctx.beginPath();
  ctx.moveTo(x + u * 0.24, y + u * 0.3);
  ctx.bezierCurveTo(x + u * 0.24, y + u * 0.04, x + u * 0.76, y + u * 0.04, x + u * 0.76, y + u * 0.3);
  ctx.bezierCurveTo(x + u * 0.76, y + u * 0.5, x + u * 0.5, y + u * 0.48, x + u * 0.5, y + u * 0.66);
  ctx.stroke();
  dot(ctx, x + u * 0.5, y + u * 0.9, u * 0.09, color);
}

function bang(ctx: Ctx2D, x: number, y: number, u: number, color: string) {
  line(ctx, color, u * 0.18);
  ctx.beginPath();
  ctx.moveTo(x + u * 0.5, y + u * 0.08);
  ctx.lineTo(x + u * 0.5, y + u * 0.62);
  ctx.stroke();
  dot(ctx, x + u * 0.5, y + u * 0.9, u * 0.1, color);
}

/** A four-point spark, the brand's star. */
function spark(ctx: Ctx2D, x: number, y: number, u: number, color: string) {
  const cx = x + u / 2;
  const cy = y + u / 2;
  const k = u * 0.1;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx, y);
  ctx.quadraticCurveTo(cx + k, cy - k, x + u, cy);
  ctx.quadraticCurveTo(cx + k, cy + k, cx, y + u);
  ctx.quadraticCurveTo(cx - k, cy + k, x, cy);
  ctx.quadraticCurveTo(cx - k, cy - k, cx, y);
  ctx.closePath();
  ctx.fill();
}

function check(ctx: Ctx2D, x: number, y: number, u: number, color: string) {
  line(ctx, color, u * 0.17);
  ctx.beginPath();
  ctx.moveTo(x + u * 0.1, y + u * 0.55);
  ctx.lineTo(x + u * 0.38, y + u * 0.82);
  ctx.lineTo(x + u * 0.92, y + u * 0.2);
  ctx.stroke();
}

/** The hail: signal arcs going out from beside the agent, the newest strongest. `p` (0..1) moves them outward. */
function hail(ctx: Ctx2D, x: number, y: number, u: number, p: number, color: string) {
  for (let i = 0; i < 3; i++) {
    const k = (i + p) / 3;
    const r = u * (0.25 + k * 0.75);
    line(ctx, faded(color, 1 - k * 0.8), u * 0.11);
    ctx.beginPath();
    ctx.ellipse(x, y, r, r, 0, -Math.PI * 0.32, Math.PI * 0.32);
    ctx.stroke();
  }
  dot(ctx, x, y, u * 0.1, color);
}

/** A hex tone at `alpha` (0..1), for a prop that fades (the hearts rising). */
const faded = (hex: string, alpha: number) => {
  const [r, g, b] = rgbOf(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
};

/** A seed from an id or a name, so stickers side by side don't move in step (0..10). */
export function stickerSeed(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return (h % 1000) / 100;
}

/**
 * One frame of a sticker: the agent in its mood (pose and face), its shadow on the floor and the mood's props
 * in the agent's tones. `S` is the square's side in canvas pixels; `t` seconds (a seed added keeps neighbors apart).
 */
export function drawSticker(ctx: Ctx2D, look: StickerLook, mood: StickerMood, t: number, S: number): void {
  const [c1, c2] = gradientOf(look.color);
  const s = Math.round(S * 0.56);
  const cell = S / 64;
  let bounce = 0;
  let ox = 0;
  let pose: Pose = {};
  // The wave's rock in steps (-1, 0, 1): none at the still frame and while it rests, so both draw the same.
  const lean = mood === "wave" && t % (WAVE_SECONDS * 2) < WAVE_SECONDS ? Math.round(Math.sin(t * Math.PI * 5)) : 0;
  switch (mood) {
    case "celebrate": {
      const k = Math.abs(Math.sin(t * 5));
      bounce = k * S * 0.12;
      pose = { expression: "star", squash: k < 0.15 ? 1.4 : -0.5 };
      break;
    }
    case "love":
      pose = { expression: "heart", turn: [Math.sin(t * 2) * 0.5, 0], squash: Math.sin(t * 4) * 0.4 };
      break;
    case "deal":
      pose = { expression: "happy", turn: [0, Math.sin(t * 6) * 0.7] };
      break;
    case "thinking":
      pose = { look: [0.06, -0.06], turn: [0.6 + Math.sin(t) * 0.15, -0.5], squash: Math.sin(t * 1.5) * 0.3 };
      break;
    case "wow":
      pose = { expression: "surprised", squash: -1 };
      ox = Math.sin(t * 38) * S * 0.012;
      bounce = S * 0.03;
      break;
    case "dizzy":
      pose = { expression: "dizzy", turn: [Math.cos(t * 3) * 0.8, Math.sin(t * 3) * 0.4] };
      break;
    case "wave":
      pose = { expression: "happy", turn: [0.2 + lean * 0.15, 0] };
      break;
  }
  const x0 = Math.round((S - s) / 2 + ox);
  const y0 = Math.round(S - s - S * 0.06 - bounce);
  // Its shadow on the floor, smaller while it is up in the air.
  ctx.fillStyle = "rgba(0, 0, 0, 0.14)";
  ctx.beginPath();
  ctx.ellipse(S / 2, S - S * 0.055, s * 0.42 * (1 - bounce / S), S * 0.025, 0, 0, Math.PI * 2);
  ctx.fill();
  const accessory = look.accessory && look.accessory !== "none" ? look.accessory : undefined;
  // The agent's painted Orbi (ADR 0280), the drawn planet with its accessory only where no painting can come.
  drawOrbi(ctx as unknown as CanvasRenderingContext2D, x0, y0, s, { ...look, accessory, pose }, () =>
    drawAgent(ctx, x0, y0, s, {
      color: look.color as AgentColorName | undefined,
      eyes: look.eyes as EyeStyle | undefined,
      pose,
      after: accessory ? (g, side, frame) => drawAccessory(g, side, accessory, frame, t) : undefined,
    }),
  );
  switch (mood) {
    case "celebrate":
      // Confetti of its two tones going round.
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + t;
        const r = S * (0.3 + 0.12 * ((t * 1.3 + i * 0.37) % 1));
        const side = cell * 4;
        spark(
          ctx,
          S / 2 + Math.cos(a) * r - side / 2,
          S * 0.38 + Math.sin(a) * r * 0.6 - side / 2,
          side,
          i % 2 ? c1 : c2,
        );
      }
      break;
    case "love":
      // Three hearts rising and fading.
      for (let i = 0; i < 3; i++) {
        const p = (t * 0.5 + i / 3) % 1;
        const x = S * (0.62 + i * 0.1) + Math.sin(t * 3 + i) * cell * 3;
        heart(ctx, x, S * 0.4 - p * S * 0.35, cell * 11, faded(i % 2 ? c1 : c2, 1 - p));
      }
      break;
    case "deal":
      check(ctx, S * 0.72, S * 0.12, cell * 15, c2);
      break;
    case "thinking":
      question(ctx, S * 0.7, S * 0.06 + Math.sin(t * 2) * cell * 2, cell * 15, c2);
      break;
    case "wow":
      bang(ctx, S * 0.74, S * 0.1, cell * 15, c2);
      break;
    case "dizzy":
      // Stars going round its head.
      for (let i = 0; i < 3; i++) {
        const a = t * 3 + i * 2.09;
        const x = S / 2 + Math.cos(a) * S * 0.26 - cell * 4;
        spark(ctx, x, S * 0.2 + Math.sin(a) * S * 0.06, cell * 8, i % 2 ? c1 : c2);
      }
      break;
    case "wave": {
      // Its hail: signal arcs going out beside it, pulsing while it waves and still while it rests.
      // Still at the middle step while it rests (and at the still frame), out or in with each rock of the wave.
      const p = lean === 0 ? 0.5 : lean > 0 ? 0.8 : 0.2;
      hail(ctx, S * 0.76, S * 0.3, cell * 16, p, c2);
      break;
    }
  }
}
