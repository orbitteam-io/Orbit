import { type CSSProperties, useEffect, useRef } from "react";
import { bodyTones } from "../agent/engine.js";
import { cx } from "../cx";
import type { AgentColor } from "./AgentLook";

/**
 * Our working indicator, a small orbit: a planet with a tilted ring, and a satellite riding the ring with a fading
 * trail, passing behind the planet and in front of it. Tied to an agent it is drawn in that agent's own `bodyTones`;
 * otherwise in the text color around it (ink, the same tones as the words). One turn takes `ORBIT_TURN_MS`. Still
 * under prefers-reduced-motion. Decorative unless `label` is given: the chip or button next to it says what is
 * happening.
 */
export type PixelSpinnerSize = 14 | 16 | 24 | 32;

export interface PixelSpinnerProps {
  /** 14 (chips, rows), 16 (buttons), 24, 32. */
  size?: PixelSpinnerSize;
  /** The agent's color when the work is an agent's; neutral ink otherwise. */
  color?: AgentColor;
  /** Accessible name; without it the spinner is `aria-hidden`. */
  label?: string;
  className?: string;
}

/** One turn of the satellite. */
export const ORBIT_TURN_MS = 1100;
/** The ring's tilt, the logo's (degrees). */
const TILT = (-22 * Math.PI) / 180;
/** How far the trail reaches behind the satellite, and in how many pieces. */
const TRAIL = (Math.PI * 2) / 3;
const PIECES = 10;

/**
 * Where the satellite is at `angle` (radians, 0 at the ring's right end) on a ring of half axes `rx`, `ry` around the
 * origin, tilted like the logo, and whether it is in front of the planet (the ring's lower half).
 */
export function orbitPoint(angle: number, rx: number, ry: number): { x: number; y: number; front: boolean } {
  const ex = Math.cos(angle) * rx;
  const ey = Math.sin(angle) * ry;
  return {
    x: ex * Math.cos(TILT) - ey * Math.sin(TILT),
    y: ex * Math.sin(TILT) + ey * Math.cos(TILT),
    front: Math.sin(angle) > 0,
  };
}

const reduced = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches === true;

// One clock for every spinner on the page (not one loop each).
const draws = new Set<(angle: number) => void>();
let frame: number | null = null;
/** The still angle: the satellite low and to the right, in front. */
const STILL = Math.PI / 3;
const angleNow = () => (reduced() ? STILL : ((performance.now() % ORBIT_TURN_MS) / ORBIT_TURN_MS) * Math.PI * 2);
function tick() {
  const a = angleNow();
  for (const d of draws) d(a);
  frame = draws.size > 0 && !reduced() ? requestAnimationFrame(tick) : null;
}
function join(draw: (angle: number) => void) {
  draws.add(draw);
  draw(angleNow());
  if (frame === null && !reduced() && typeof requestAnimationFrame === "function") frame = requestAnimationFrame(tick);
  return () => {
    draws.delete(draw);
    if (draws.size === 0 && frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
    }
  };
}

function paint(canvas: HTMLCanvasElement, color: AgentColor | undefined, angle: number) {
  const ctx = canvas.getContext?.("2d");
  if (!ctx) return;
  const w = canvas.width;
  const tones = color ? bodyTones(color) : null;
  const ink = tones ? "" : getComputedStyle(canvas).color || "#151514";
  const planet = tones ? (tones[1] ?? "#888888") : ink;
  const moon = tones ? (tones[0] ?? "#888888") : ink;
  const c = w / 2;
  const rx = w * 0.46;
  const ry = w * 0.17;
  const pr = w * 0.2;
  const sr = Math.max(1, w * 0.095);
  const line = Math.max(1, w * 0.06);
  ctx.clearRect(0, 0, w, w);
  ctx.save();
  ctx.translate(c, c);
  const ring = (front: boolean) => {
    ctx.save();
    ctx.rotate(TILT);
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, front ? 0 : Math.PI, front ? Math.PI : Math.PI * 2);
    ctx.strokeStyle = ink || moon;
    ctx.globalAlpha = 0.22;
    ctx.lineWidth = line;
    ctx.stroke();
    ctx.restore();
    // The trail: pieces of the ring behind the satellite, fading.
    for (let k = PIECES; k >= 1; k--) {
      const a1 = angle - (TRAIL * (k - 1)) / PIECES;
      const a0 = angle - (TRAIL * k) / PIECES;
      const mid = (a0 + a1) / 2;
      if (Math.sin(mid) > 0 !== front) continue;
      ctx.save();
      ctx.rotate(TILT);
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, a0, a1);
      ctx.strokeStyle = moon;
      ctx.globalAlpha = 0.85 * (1 - k / (PIECES + 1));
      ctx.lineWidth = line * (1.4 - (0.6 * k) / PIECES);
      ctx.lineCap = "round";
      ctx.stroke();
      ctx.restore();
    }
    const p = orbitPoint(angle, rx, ry);
    if (p.front === front) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = moon;
      ctx.beginPath();
      ctx.arc(p.x, p.y, sr, 0, Math.PI * 2);
      ctx.fill();
    }
  };
  ring(false);
  ctx.globalAlpha = tones ? 1 : 0.9;
  ctx.fillStyle = planet;
  ctx.beginPath();
  ctx.arc(0, 0, pr, 0, Math.PI * 2);
  ctx.fill();
  ring(true);
  ctx.restore();
  ctx.globalAlpha = 1;
}

export function PixelSpinner({ size = 16, color, label, className }: PixelSpinnerProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1;
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    return join((at) => paint(canvas, color, at));
  }, [size, color]);
  return (
    <canvas
      ref={ref}
      className={cx("ac-pixspin", className)}
      style={{ width: size, height: size, "--mark-size": `${size}px` } as CSSProperties}
      data-color={color}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}
