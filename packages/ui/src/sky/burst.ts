/**
 * A short burst of sparks (and a few small planets) from a point on screen,
 * for the moments that unblock work (an approval). It draws for about a
 * second on a fixed canvas around the point (so the element that started it
 * may re-render or go away) and then removes it. Reduced motion or no 2D
 * context: nothing happens.
 */
import { gradientOf } from "../agent/engine.js";
import { prefersReducedMotion } from "./engine";
import { SKY_TONES } from "./math";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
  size: number;
  sprite: boolean;
}

/** `at` in viewport coordinates; `tones` the agent's colors; `body` the little agents' body (their eyes are white). */
export function pixelBurst(at: { x: number; y: number }, tones: readonly string[], body: string) {
  if (prefersReducedMotion() || typeof requestAnimationFrame !== "function" || typeof document === "undefined") return;
  const canvas = document.createElement("canvas");
  const ctx = context2d(canvas);
  if (!ctx || tones.length === 0) return;
  const W = 420;
  const H = 300;
  const k = density();
  canvas.className = "ac-sky-burst";
  canvas.setAttribute("aria-hidden", "true");
  canvas.width = W * k;
  canvas.height = H * k;
  canvas.style.left = `${Math.round(at.x - W / 2)}px`;
  canvas.style.top = `${Math.round(at.y - H * 0.75)}px`;
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;
  document.body.append(canvas);
  const cx = W / 2;
  const cy = H * 0.75;
  const parts: Particle[] = [];
  for (let i = 0; i < 64; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.6;
    const sp = 60 + Math.random() * 210;
    parts.push({
      x: cx,
      y: cy,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp,
      life: 0.6 + Math.random() * 0.7,
      color: tones[(Math.random() * tones.length) | 0] ?? "#ffffff",
      size: Math.random() < 0.15 ? 4.5 : 2.4,
      sprite: false,
    });
  }
  for (let i = 0; i < 3; i++)
    parts.push({
      x: cx + (Math.random() - 0.5) * 90,
      y: cy - 12,
      vx: (Math.random() - 0.5) * 30,
      vy: -54 - Math.random() * 30,
      life: 1.5,
      color: body,
      size: 9,
      sprite: true,
    });
  let last = performance.now();
  let alive = parts;
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.clearRect(0, 0, W, H);
    alive = alive.filter((p) => {
      p.life -= dt;
      return p.life > 0;
    });
    for (const p of alive) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (!p.sprite) {
        p.vx *= 0.96;
        p.vy = p.vy * 0.96 - 18 * dt;
      }
      ctx.globalAlpha = Math.min(1, p.life * 2.2);
      if (p.sprite) planet(ctx, p.x, p.y, p.size, p.color);
      else if (p.size > 3) spark(ctx, p.x, p.y, p.size, p.color);
      else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, p.size / 2, p.size / 2, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (alive.length) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
}

/* The screen's density, for a canvas drawn in CSS pixels. */
const density = () => Math.min(3, Math.max(1, typeof devicePixelRatio === "number" ? devicePixelRatio : 1));

/* A four-point spark: two crossed slim diamonds. */
function spark(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.fill();
}

/* A small planet with its ring, in the agent's color, eyes white. */
function planet(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = "rgba(255,255,255,.75)";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 1.6, r * 0.42, -0.3, Math.PI, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(0, 0, r / 2 + 2, r / 2 + 2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 1.6, r * 0.42, -0.3, 0, Math.PI);
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  for (const dx of [-2, 2]) {
    ctx.beginPath();
    ctx.ellipse(dx, -0.8, 0.9, 1.3, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** How long the confetti falls, in seconds. */
const CONFETTI_SECONDS = 1.2;

/**
 * A veil in `tones` over `el` that sweeps off it, left to right with a soft edge, in `ms` (a row that
 * draws itself in: a team's new channel or agent landing in the sidebar). It draws on a fixed canvas over the element's
 * box, so the element itself stays real and clickable under it. Reduced motion or no 2D context: nothing, at once.
 */
export function pixelVeil(el: Element, tones: readonly string[], ms = 220): Promise<void> {
  if (prefersReducedMotion() || typeof requestAnimationFrame !== "function" || typeof document === "undefined") {
    return Promise.resolve();
  }
  const box = el.getBoundingClientRect();
  const canvas = document.createElement("canvas");
  const ctx = context2d(canvas);
  if (!ctx || tones.length === 0 || box.width < 1 || box.height < 1) return Promise.resolve();
  const k = density();
  canvas.className = "ac-sky-burst";
  canvas.setAttribute("aria-hidden", "true");
  canvas.width = Math.ceil(box.width * k);
  canvas.height = Math.ceil(box.height * k);
  canvas.style.left = `${box.left}px`;
  canvas.style.top = `${box.top}px`;
  canvas.style.width = `${box.width}px`;
  canvas.style.height = `${box.height}px`;
  document.body.append(canvas);
  const radius = Math.min(10, box.height / 2);
  const start = performance.now();
  return new Promise((done) => {
    const frame = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      ctx.setTransform(k, 0, 0, k, 0, 0);
      ctx.clearRect(0, 0, box.width, box.height);
      // What is left of the veil: from the sweep's soft edge to the right end, the tones blended along it.
      const edge = box.width * (t * 1.25 - 0.25);
      const from = Math.max(0, edge);
      if (from < box.width) {
        const g = ctx.createLinearGradient(edge, 0, box.width, 0);
        g.addColorStop(0, "rgba(255,255,255,0)");
        tones.forEach((c, i) => {
          g.addColorStop(Math.min(1, 0.2 + (0.8 * (i + 1)) / tones.length), c);
        });
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.roundRect(from, 0, box.width - from, box.height, radius);
        ctx.fill();
      }
      if (t < 1) requestAnimationFrame(frame);
      else {
        canvas.remove();
        done();
      }
    };
    requestAnimationFrame(frame);
  });
}

/**
 * Confetti from a point on screen, for a moment that ends something well (the invitations sent, ADR 0090): small
 * rounded pieces and sparks in space's and the agents' colors and the page's ink, thrown up and falling for about a
 * second on a canvas over the whole window, then removed. Reduced motion or no 2D context: nothing happens.
 */
export function pixelConfetti(at: { x: number; y: number }) {
  if (prefersReducedMotion() || typeof requestAnimationFrame !== "function" || typeof document === "undefined") return;
  const canvas = document.createElement("canvas");
  const ctx = context2d(canvas);
  if (!ctx) return;
  const W = window.innerWidth;
  const H = window.innerHeight;
  canvas.className = "ac-sky-burst";
  canvas.setAttribute("aria-hidden", "true");
  const k = density();
  canvas.width = W * k;
  canvas.height = H * k;
  canvas.style.left = "0px";
  canvas.style.top = "0px";
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;
  document.body.append(canvas);
  const ink = getComputedStyle(document.documentElement).getPropertyValue("--ink").trim() || "#151514";
  const tones = [
    SKY_TONES[3],
    SKY_TONES[4],
    SKY_TONES[2],
    gradientOf("green")[0],
    gradientOf("amber")[0],
    gradientOf("rose")[0],
    ink,
  ] as string[];
  // In pixels per second: thrown up and a little to the right, slowed by the air, pulled down.
  const parts = Array.from({ length: 46 }, (_, i) => {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4;
    const sp = (3 + Math.random() * 4.5) * 60;
    return {
      x: at.x,
      y: at.y,
      vx: Math.cos(a) * sp + 72,
      vy: Math.sin(a) * sp,
      color: tones[i % tones.length] ?? ink,
      size: Math.random() < 0.5 ? 4 : 6,
      spin: Math.random() * Math.PI,
      turn: (Math.random() - 0.5) * 14,
      star: Math.random() < 0.25,
    };
  });
  const start = performance.now();
  let last = start;
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    const t = (now - start) / 1000;
    last = now;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.globalAlpha = Math.max(0, 1 - t / (CONFETTI_SECONDS - 0.03));
    const drag = 0.985 ** (dt * 60);
    for (const p of parts) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 576 * dt;
      p.vx *= drag;
      if (p.star) {
        spark(ctx, p.x, p.y, p.size * 0.8, p.color);
        continue;
      }
      // A piece turning as it falls, its width foreshortened as it shows its edge.
      const a = p.spin + t * p.turn;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(a);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.roundRect(
        (-p.size * Math.abs(Math.cos(a * 1.7))) / 2,
        -p.size / 2,
        Math.max(1, p.size * Math.abs(Math.cos(a * 1.7))),
        p.size,
        1.2,
      );
      ctx.fill();
      ctx.restore();
    }
    if (t < CONFETTI_SECONDS) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  try {
    return canvas.getContext("2d");
  } catch {
    return null;
  }
}
