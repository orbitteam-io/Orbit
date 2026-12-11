import { type KeyboardEvent, type ReactNode, useEffect, useRef } from "react";
import {
  AGENT_GRADIENTS,
  type AgentColorName,
  bodyTones,
  drawAgent,
  type EyeStyle,
  gradientOf,
  mixHex,
  type Pose,
  spriteGrid,
} from "../agent/engine.js";
import { drawOrbi } from "../agent/painted";
import { cx } from "../cx";
import { PAINT_ATTRS } from "../theme";
import type { AgentColor, AgentEyes } from "./AgentLook";
import { Tip } from "./Tip";

/**
 * A routine's runs as small bars: each run is a rounded
 * column in the agent's own tones, laid out on a 2px grid and drawn smooth at the screen's resolution. Height is the run's cost
 * (`weight`, 0–1, a share of the priciest recent run); nothing new is a
 * stub; a failure a column in the danger tone; a skip a short warm one.
 * Decorative canvases (nothing to read): the caller gives the words, an
 * `aria-label` on a `role="img"` wrapper.
 */
export type RunPixelStatus = "ok" | "silent" | "failed" | "skipped";
export interface RunPixel {
  status: RunPixelStatus;
  /** 0–1. */
  weight?: number;
  at?: string | Date;
}

export const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
export const CELL = 2;

export const reduced = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches === true;

/** A color token as "#rrggbb" (the mixer reads six digits: "#fff" would come out blue). */
export function token(el: Element, name: string, fallback: string) {
  const v = getComputedStyle(el).getPropertyValue(name).trim();
  if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)) return v.slice(0, 7);
  if (/^#[0-9a-f]{3,4}$/i.test(v)) return `#${[...v.slice(1, 4)].map((c) => c + c).join("")}`;
  return fallback;
}

/**
 * Sizes a canvas for a `w`×`h` drawing in units of `unit` CSS pixels, drawn smooth at the screen's resolution: whatever
 * draws next keeps working in those units.
 */
export function unitCanvas(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  unit: number,
) {
  const dpr = Math.min(3, typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1);
  const k = unit * dpr;
  const W = Math.max(1, Math.round(w * k));
  const H = Math.max(1, Math.round(h * k));
  if (canvas.width !== W) canvas.width = W;
  if (canvas.height !== H) canvas.height = H;
  ctx.setTransform?.(k, 0, 0, k, 0, 0);
  ctx.clearRect?.(0, 0, w, h);
}

/** `unitCanvas` on the 2px grid (`CELL`). */
export function cellCanvas(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, w: number, h: number) {
  unitCanvas(canvas, ctx, w, h, CELL);
}

/** A rounded rectangle path (cell units), falling back to a plain one where `roundRect` is missing. */
export function roundBox(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath?.();
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, rr);
  else ctx.rect?.(x, y, w, h);
}

/** A vertical blend through `pal` (deep at the base, light at the top) between `top` and `base`. */
export function blend(
  ctx: CanvasRenderingContext2D,
  top: number,
  base: number,
  pal: string[],
): CanvasGradient | string {
  if (typeof ctx.createLinearGradient !== "function" || pal.length < 2) return pal[0] ?? "#888888";
  const g = ctx.createLinearGradient(0, base, 0, top);
  pal.forEach((c, i) => {
    g.addColorStop(i / (pal.length - 1), c);
  });
  return g;
}

/** A horizontal blend through `pal`, from `x0` to `x1`. */
function blendX(ctx: CanvasRenderingContext2D, x0: number, x1: number, pal: string[]): CanvasGradient | string {
  if (typeof ctx.createLinearGradient !== "function" || pal.length < 2) return pal[0] ?? "#888888";
  const g = ctx.createLinearGradient(x0, 0, x1, 0);
  pal.forEach((c, i) => {
    g.addColorStop(i / (pal.length - 1), c);
  });
  return g;
}

/** A column `h` cells tall standing on `base` (its bottom row), rounded, blended deep at the base and light on top. */
export function column(ctx: CanvasRenderingContext2D, x0: number, w: number, h: number, base: number, pal: string[]) {
  if (h <= 0) return;
  const top = base + 1 - h;
  ctx.fillStyle = blend(ctx, top, base + 1, pal);
  roundBox(ctx, x0 + 0.1, top, Math.max(0.4, w - 0.2), h, Math.min(1, w / 2));
  ctx.fill();
}

/** A small round dot centred on cell (x, y). */
export function dotAt(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, r = 0.42) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x + 0.5, y + 0.5, r, r, 0, 0, Math.PI * 2);
  ctx.fill();
}

interface Palette {
  ok: string[];
  silent: string[];
  failed: string[];
  skipped: string[];
  dot: string;
  future: string;
}
function paletteFor(el: Element, color: AgentColor): Palette {
  const tones = bodyTones(color);
  const raised = token(el, "--raised", "#ffffff");
  const danger = token(el, "--danger", "#b42a20");
  const warn = token(el, "--warn", "#9a5b00");
  const t = (i: number) => tones[i] ?? "#888888";
  return {
    ok: [t(1), t(1), t(2), t(3)],
    silent: [mixHex(t(3), raised, 0.35), t(4)],
    failed: [danger, danger, mixHex(danger, raised, 0.45)],
    skipped: [warn, mixHex(warn, raised, 0.4)],
    dot: token(el, "--line-strong", "#cfcfc9"),
    future: mixHex(t(3), raised, 0.25),
  };
}

function drawRun(
  ctx: CanvasRenderingContext2D,
  p: Palette,
  x0: number,
  w: number,
  rows: number,
  base: number,
  run: RunPixel,
) {
  const tall = (min: number) => Math.max(min, Math.round(min + (run.weight ?? 1) * (rows - min)));
  if (run.status === "ok") column(ctx, x0, w, tall(Math.ceil(rows * 0.4)), base, p.ok);
  else if (run.status === "silent") column(ctx, x0, w, 2, base, p.silent);
  else if (run.status === "failed") column(ctx, x0, w, rows, base, p.failed);
  else column(ctx, x0, w, Math.ceil(rows * 0.4), base, p.skipped);
}

/** A run in progress: a bar in the sky's tones rising and falling, with a soft light at its top. */
function drawWorking(ctx: CanvasRenderingContext2D, x0: number, w: number, rows: number, base: number, t: number) {
  const [top, bottom] = AGENT_GRADIENTS.sky;
  const h = 3 + (Math.sin(t * 5) + 1) * ((rows - 3) / 2);
  column(ctx, x0, w, h, base, [bottom, top, mixHex(top, "#ffffff", 0.5)]);
}

/**
 * Runs a draw function: once (reduced motion, nothing moving) or about 12 times a second while mounted, and again as
 * the theme changes: what it draws reads the theme's colors, and a still one would keep the old ones.
 */
export function useCanvas(
  draw: (ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, t: number) => void,
  moving: boolean,
) {
  const ref = useRef<HTMLCanvasElement>(null);
  const fn = useRef(draw);
  fn.current = draw;
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext?.("2d");
    if (!canvas || !ctx) return;
    const paint = () => fn.current(ctx, canvas, performance.now() / 1000);
    paint();
    if (!moving || reduced()) return;
    const timer = setInterval(() => {
      if (!document.hidden && canvas.isConnected) paint();
    }, 80);
    return () => clearInterval(timer);
  });
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext?.("2d");
    if (!canvas || !ctx || typeof MutationObserver === "undefined") return;
    const theme = new MutationObserver(() => fn.current(ctx, canvas, performance.now() / 1000));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: PAINT_ATTRS });
    return () => theme.disconnect();
  }, []);
  return ref;
}

/** A bar's own button over the strip: its words for a screen reader, its tip for the eye, what a press does. */
export interface RunBar {
  label: string;
  tip: ReactNode;
  onPick: () => void;
}

/** Arrows move between a strip's bars: the strip is one Tab stop. */
function moveBetweenBars(e: KeyboardEvent<HTMLElement>) {
  const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
  if (!step) return;
  const bars = [...e.currentTarget.querySelectorAll("button")];
  const next = bars[bars.indexOf(document.activeElement as HTMLButtonElement) + step];
  if (!next) return;
  e.preventDefault();
  next.focus();
}

/**
 * The last runs as a strip of pixel columns, oldest left; empty slots are a dot on the line. With `bar`, each run's
 * column is a button that shows its tip (`tipLook`) on hover, on the keys' focus or on a finger's long press.
 */
export function RunStrip({
  runs,
  color = "sky",
  slots = 14,
  running = false,
  className,
  bar,
  tipLook = "ac-hint__bubble ac-glass",
}: {
  /** Newest first (as the API sends them). */
  runs: RunPixel[];
  color?: AgentColor;
  slots?: number;
  /** The newest slot shows a run in progress. */
  running?: boolean;
  className?: string;
  /** A run's button, by its index in `runs`; `-1` is the run in progress. */
  bar?: (index: number) => RunBar;
  tipLook?: string;
}) {
  const COLW = 3;
  const GAP = 1;
  const ROWS = 10;
  const width = slots * (COLW + GAP) - GAP;
  const ref = useCanvas((ctx, canvas, t) => {
    const p = paletteFor(canvas, color);
    cellCanvas(canvas, ctx, width, ROWS);
    const shown = runs.slice(0, slots - (running ? 1 : 0)).reverse();
    const pad = slots - shown.length - (running ? 1 : 0);
    for (let i = 0; i < pad; i++) dotAt(ctx, i * (COLW + GAP) + 1, ROWS - 1, p.dot);
    shown.forEach((run, j) => {
      drawRun(ctx, p, (pad + j) * (COLW + GAP), COLW, ROWS, ROWS - 1, run);
    });
    if (running) drawWorking(ctx, (slots - 1) * (COLW + GAP), COLW, ROWS, ROWS - 1, t);
  }, running);
  const canvas = (
    <canvas
      ref={ref}
      className={cx("ac-run-strip", !bar && className)}
      style={{ width: width * CELL, height: ROWS * CELL }}
    />
  );
  if (!bar) return canvas;
  // Left to right, as drawn: the shown runs oldest first, then the one in progress.
  const shown = Math.min(runs.length, slots - (running ? 1 : 0));
  const order = [...Array.from({ length: shown }, (_, k) => shown - 1 - k), ...(running ? [-1] : [])];
  const pad = slots - order.length;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrows between the bars, each a button of its own
    <span
      className={cx("ac-run-bars", className)}
      style={{ width: width * CELL, height: ROWS * CELL }}
      onKeyDown={moveBetweenBars}
    >
      {canvas}
      {order.map((index, k) => {
        const b = bar(index);
        return (
          <Tip key={index} button look={tipLook} align="center" tip={b.tip}>
            <button
              type="button"
              className="ac-run-bars__bar"
              style={{ left: (pad + k) * (COLW + GAP) * CELL, width: (COLW + GAP) * CELL }}
              aria-label={b.label}
              tabIndex={k === order.length - 1 ? 0 : -1}
              onClick={b.onPick}
            />
          </Tip>
        );
      })}
    </span>
  );
}

const SPRITES = new Map<string, string[]>();
export const spriteOf = (eyes: string) => {
  let g = SPRITES.get(eyes);
  if (!g) {
    g = spriteGrid(9, eyes);
    SPRITES.set(eyes, g);
  }
  return g;
};

/**
 * One routine's lane on the time horizon: a dotted line, past runs as small
 * columns, future runs as single pixels in the agent's light tone and the
 * next one as the agent itself, a pixel sprite on the line (it blinks and
 * hops). While it runs the sprite stands at "now" writing.
 */
export function RunLane({
  from,
  to,
  now,
  past,
  future,
  color = "sky",
  eyes = "round",
  running = false,
  className,
}: {
  from: Date;
  to: Date;
  now: Date;
  past: (RunPixel & { at: string | Date })[];
  future: (string | Date)[];
  color?: AgentColor;
  eyes?: AgentEyes;
  running?: boolean;
  className?: string;
}) {
  const ROWS = 15;
  const BASE = 11;
  const ref = useCanvas((ctx, canvas, t) => {
    const w = Math.max(10, Math.round(canvas.clientWidth / CELL) || 300);
    cellCanvas(canvas, ctx, w, ROWS);
    const span = to.getTime() - from.getTime() || 1;
    const X = (d: string | Date) => Math.round(((new Date(d).getTime() - from.getTime()) / span) * (w - 1));
    const p = paletteFor(canvas, color);
    ctx.fillStyle = p.dot;
    ctx.fillRect(0, BASE + 1.35, w, 0.3);
    for (const run of past) drawRun(ctx, p, X(run.at) - 1, 2, 8, BASE, run);
    const next = running ? undefined : future[0];
    for (const d of future) {
      if (d === next) continue;
      dotAt(ctx, X(d), BASE, p.future, 0.55);
    }
    const cx0 = running ? X(now) + 6 : next !== undefined ? Math.max(X(next), X(now) + 6) : null;
    if (cx0 === null) return;
    const still = reduced();
    const seed = color.length + eyes.length;
    const hop = !running && !still ? Math.max(0, Math.sin(((t * 1.3 + seed) % 3) * Math.PI * 2.8)) * 1.2 : 0;
    const blink = !still && (t + seed * 0.7) % 4.2 < 0.14;
    const side = 9;
    const pose: Pose = { look: running ? [0, 0.05] : [0.04, 0], blink, writing: running };
    const [ax, ay] = [cx0 - side / 2, BASE - side + 0.5 - hop];
    drawOrbi(ctx, ax, ay, side, { color, eyes, pose, working: running }, () =>
      drawAgent(ctx, ax, ay, side, { color: color as AgentColorName, eyes: eyes as EyeStyle, pose }),
    );
  }, true);
  return <canvas ref={ref} className={cx("ac-run-lane", className)} />;
}

/**
 * One routine run as a single pixel mark (4×4 cells, 8px): dithered in the
 * agent's own tones when it went fine, the danger tone when it failed, a
 * pale square when it said nothing new or is still to come. Decorative: the
 * caller gives the words (a button's `aria-label`).
 */
export function RunMark({
  color = "sky",
  status = "next",
  className,
}: {
  color?: AgentColor;
  status?: RunPixelStatus | "next";
  className?: string;
}) {
  const N = 4;
  const ref = useCanvas((ctx, canvas) => {
    const p = paletteFor(canvas, color);
    const tones = bodyTones(color);
    const next = [p.future, tones[4] ?? p.future];
    const pal =
      status === "ok"
        ? p.ok
        : status === "failed"
          ? p.failed
          : status === "skipped"
            ? p.skipped
            : status === "silent"
              ? p.silent
              : next;
    cellCanvas(canvas, ctx, N, N);
    column(ctx, 0, N, N, N - 1, pal);
  }, false);
  return (
    <canvas
      ref={ref}
      className={cx("ac-run-mark", className)}
      data-status={status}
      style={{ width: N * CELL, height: N * CELL }}
    />
  );
}

/** A legend key (3×5 cells) in neutral tones, for the horizon's legend. */
export function RunKey({ status }: { status: RunPixelStatus | "next" }) {
  const ref = useCanvas((ctx, canvas) => {
    const p = paletteFor(canvas, "graphite");
    cellCanvas(canvas, ctx, 3, 5);
    if (status === "next") dotAt(ctx, 1, 4, p.future, 0.55);
    else drawRun(ctx, p, 0, 3, 5, 4, { status, weight: 1 });
  }, false);
  return <canvas ref={ref} className="ac-run-key" style={{ width: 3 * CELL, height: 5 * CELL }} />;
}

/** A day of an agent's month: its runs and how many failed. */
export interface MonthDay {
  day: number;
  runs: number;
  failed: number;
}

/**
 * An agent's month in pixels (its Atividade tab): a dithered column per day in the agent's tones, as tall as
 * that day's runs over the busiest day's; a day with a failure wears a cap in the danger tone; a day without
 * runs, and every day to come, is a dot on the line. Decorative: the caller gives the words.
 */
export function MonthRuns({
  days,
  today,
  perDay,
  color = "sky",
  className,
}: {
  /** Days in the month. */
  days: number;
  /** Today's day of the month: later days are still to come. */
  today: number;
  /** Only the days with runs. */
  perDay: readonly MonthDay[];
  color?: AgentColor;
  className?: string;
}) {
  const ROWS = 40;
  const ref = useCanvas((ctx, canvas) => {
    const w = Math.max(days * 3, Math.round(canvas.clientWidth / CELL) || days * 8);
    cellCanvas(canvas, ctx, w, ROWS);
    const p = paletteFor(canvas, color);
    const byDay = new Map(perDay.map((d) => [d.day, d]));
    const max = Math.max(1, ...perDay.map((d) => d.runs));
    const slot = w / days;
    const colW = Math.max(2, Math.floor(slot * 0.62));
    const base = ROWS - 1;
    for (let d = 1; d <= days; d++) {
      const x0 = Math.round((d - 1) * slot + (slot - colW) / 2);
      const day = byDay.get(d);
      if (d > today || !day || day.runs === 0) {
        dotAt(ctx, x0 + colW / 2 - 0.5, base, p.dot);
        continue;
      }
      const h = Math.max(2, Math.round((day.runs / max) * (ROWS - 5)));
      column(ctx, x0, colW, h, base, p.ok);
      if (day.failed > 0)
        dotAt(ctx, x0 + colW / 2 - 0.5, base - h - 1.4, p.failed[0] ?? "#b42a20", Math.min(1, colW / 2));
    }
  }, false);
  return <canvas ref={ref} className={cx("ac-month-runs", className)} />;
}

/**
 * An agent's browser steps in pixels: one dithered column per
 * step in the agent's tones, as a routine's runs. The height says what it was: an open the whole
 * column, reading most of it, an action a stub, a print two cells; a failure the whole column in
 * the danger tone.
 */
export type BrowserPixelKind = "open" | "read" | "act" | "shot" | "failed";

function browserPalette(el: Element, color: AgentColor): Record<BrowserPixelKind, string[]> {
  const t = bodyTones(color).map((x) => x ?? "#888888");
  const raised = token(el, "--raised", "#ffffff");
  const danger = token(el, "--danger", "#b42a20");
  const at = (i: number) => t[i] ?? "#888888";
  return {
    open: [at(0), at(1), at(2)],
    read: [at(1), at(2), at(3)],
    act: [at(2), at(3), at(4)],
    shot: [mixHex(at(3), raised, 0.35), at(4)],
    failed: [danger, danger, mixHex(danger, raised, 0.45)],
  };
}

const BROWSER_HEIGHT: Record<BrowserPixelKind, number> = { open: 1, read: 0.7, act: 0.4, shot: 0, failed: 1 };
const browserRows = (kind: BrowserPixelKind, rows: number) =>
  kind === "shot" ? 2 : Math.max(3, Math.round(BROWSER_HEIGHT[kind] * rows));

/** The steps in order, oldest left (the card's header). */
export function BrowserStrip({
  kinds,
  color = "sky",
  rows: ROWS = 10,
  className,
}: {
  kinds: BrowserPixelKind[];
  color?: AgentColor;
  /** Its height in pixels: 7 sits on one line of text. */
  rows?: number;
  className?: string;
}) {
  const W = 3;
  const GAP = 1;
  const width = Math.max(1, kinds.length * (W + GAP) - GAP);
  const ref = useCanvas((ctx, canvas) => {
    const pal = browserPalette(canvas, color);
    cellCanvas(canvas, ctx, width, ROWS);
    kinds.forEach((k, i) => {
      column(ctx, i * (W + GAP), W, browserRows(k, ROWS), ROWS - 1, pal[k]);
    });
  }, false);
  return (
    <canvas ref={ref} className={cx("ac-run-strip", className)} style={{ width: width * CELL, height: ROWS * CELL }} />
  );
}

/** One step's column, marking its line in the list. */
export function BrowserMark({
  kind,
  color = "sky",
  className,
}: {
  kind: BrowserPixelKind;
  color?: AgentColor;
  className?: string;
}) {
  const W = 3;
  const ROWS = 7;
  const ref = useCanvas((ctx, canvas) => {
    cellCanvas(canvas, ctx, W, ROWS);
    column(ctx, 0, W, browserRows(kind, ROWS), ROWS - 1, browserPalette(canvas, color)[kind]);
  }, false);
  return <canvas ref={ref} className={cx("ac-run-mark", className)} style={{ width: W * CELL, height: ROWS * CELL }} />;
}

/**
 * Acceptance criteria as pixel blocks: one block per
 * criterion, done ones dithered in the assignee's tones (an agent's color;
 * a person or nobody: neutral ink), open ones a dotted outline.
 */
export function CriteriaPixels({
  done,
  color,
  className,
}: {
  done: boolean[];
  color?: AgentColor | null;
  className?: string;
}) {
  const W = 5;
  const H = 4;
  const G = 1;
  const width = Math.max(1, done.length * (W + G) - G);
  const ref = useCanvas((ctx, canvas) => {
    const raised = token(canvas, "--raised", "#ffffff");
    const ink = token(canvas, "--ink", "#151514");
    const tones = color ? bodyTones(color) : null;
    const t = (i: number) => tones?.[i] ?? "#888888";
    const pal = tones
      ? [t(1), t(2), t(3)]
      : [mixHex(ink, raised, 0.1), mixHex(ink, raised, 0.3), mixHex(ink, raised, 0.5)];
    // Open: a quiet solid block, so the row reads as slots to fill (not noise).
    const open = mixHex(raised, ink, 0.1);
    cellCanvas(canvas, ctx, width, H);
    done.forEach((d, k) => {
      const x0 = k * (W + G);
      if (d) column(ctx, x0, W, H, H - 1, pal);
      else {
        ctx.fillStyle = open;
        roundBox(ctx, x0 + 0.1, 0, W - 0.2, H, 1);
        ctx.fill();
      }
    });
  }, false);
  return (
    <canvas ref={ref} className={cx("ac-crit-pixels", className)} style={{ width: width * CELL, height: H * CELL }} />
  );
}

/**
 * An agent at work: a thin dithered sweep along the bottom of whatever holds
 * it (give the holder `position: relative`), in the agent's light tones.
 * `waiting` holds still and dim (it waits on a person).
 */
export function WorkSweep({
  color = "sky",
  waiting = false,
  className,
}: {
  color?: AgentColor;
  waiting?: boolean;
  className?: string;
}) {
  const ref = useCanvas((ctx, canvas, t) => {
    const w = Math.max(8, Math.round(canvas.clientWidth / CELL) || 120);
    cellCanvas(canvas, ctx, w, 2);
    const [top, bottom] = gradientOf(color);
    if (waiting) {
      ctx.fillStyle = mixHex(top, bottom, 0.5);
      ctx.globalAlpha = 0.35;
      ctx.fillRect(0, 0, w, 2);
      ctx.globalAlpha = 1;
      return;
    }
    // A comet of light running along the edge, its tail fading behind it.
    const c = ((t * 0.45) % 1.6) - 0.3;
    const head = c * w;
    const tail = w * 0.35;
    if (typeof ctx.createLinearGradient === "function") {
      const g = ctx.createLinearGradient(head - tail, 0, head + w * 0.04, 0);
      g.addColorStop(0, "rgba(0,0,0,0)");
      g.addColorStop(0.7, bottom);
      g.addColorStop(0.97, mixHex(top, "#ffffff", 0.45));
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
    } else ctx.fillStyle = bottom;
    ctx.globalAlpha = 0.18;
    ctx.fillRect(0, 0.6, w, 1.4);
    ctx.globalAlpha = 1;
    roundBox(ctx, head - tail, 0.4, tail + w * 0.04, 1.4, 0.7);
    ctx.fill();
  }, !waiting);
  return <canvas ref={ref} className={cx("ac-work-sweep", className)} />;
}

/** A plan cell's side in canvas pixels (square), and the gap between cells. */
export const STRIP_CELL = 7;
export const STRIP_GAP = 2;

/** A plan item's cell in the strip: done, doing, waiting for a person, stopped with the computer, dropped, to do. */
export type PlanStripCell = "done" | "doing" | "waiting" | "stopped" | "dropped" | "todo";

/**
 * One pixel of a plan cell (`null`: left empty), in the agent's tones
 * (`bodyTones`: 0 deep … 4 lightest). `t` in seconds, or null when still.
 * Every kind but dropped fills the whole square, so cells never change size.
 */
export function planCellPixel(
  kind: PlanStripCell,
  color: AgentColor,
  x: number,
  y: number,
  index = 0,
  t: number | null = null,
): { color: string; alpha: number } | null {
  const tones = bodyTones(color);
  const tone = (i: number) => tones[i] ?? "#888888";
  const last = STRIP_CELL - 1;
  const edge = x === 0 || y === 0 || x === last || y === last;
  const b = BAYER[((y & 3) << 2) | (x & 3)] ?? 0.5;
  const faint = { color: tone(3), alpha: 0.28 };
  switch (kind) {
    case "done": {
      const f = 1 - y / last;
      return { color: tone(1 + Math.min(2, Math.floor(f * 2 + b))), alpha: 1 };
    }
    case "doing": {
      const w = t == null ? 0.6 : (Math.sin(t * 4 - x * 0.7 + index) + 1) / 2;
      if (w + b * 0.8 > 0.7) return { color: tone(2 + Math.min(2, Math.floor((w + b) * 1.5))), alpha: 1 };
      return faint;
    }
    case "waiting":
      if (edge) return { color: tone(2), alpha: t == null ? 1 : 0.7 + 0.3 * ((Math.sin(t * 3) + 1) / 2) };
      return faint;
    case "stopped":
      if (edge) return { color: tone(2), alpha: 0.5 };
      return faint;
    case "dropped":
      return (x + y) % 3 === 0 ? { color: tone(3), alpha: 0.3 } : null;
    default:
      return faint;
  }
}

/**
 * A mission's plan as a pixel strip: one square
 * cell per checklist item, all the same size, in the agent's own tones. To do
 * is a faint solid cell, doing an animated dithered one, done a full dithered
 * one, waiting for a person a faint cell outlined in the agent's mid tone
 * (a slow pulse), stopped with the computer the same outline, still and dim,
 * and dropped a faint diagonal (the only broken-up look; callers usually
 * leave dropped items out). The caller gives the words: `label` on
 * `role="img"`, and `titles` (one per cell) for each cell's tooltip.
 */
export function PlanStrip({
  cells,
  color = "sky",
  label,
  titles,
  className,
}: {
  cells: PlanStripCell[];
  color?: AgentColor;
  /** "4 de 12 itens prontos". */
  label: string;
  /** Each cell's tooltip ("Push · esperando você"), in order. */
  titles?: (string | null | undefined)[];
  className?: string;
}) {
  const n = Math.max(1, cells.length);
  const width = n * STRIP_CELL + (n - 1) * STRIP_GAP;
  const moving = cells.includes("doing") || cells.includes("waiting");
  const ref = useCanvas((ctx, canvas, t) => {
    const still = reduced();
    cellCanvas(canvas, ctx, width, STRIP_CELL);
    const tones = bodyTones(color);
    const tone = (i: number) => tones[i] ?? "#888888";
    const S = STRIP_CELL;
    cells.forEach((kind, i) => {
      const x0 = i * (STRIP_CELL + STRIP_GAP);
      const box = (inset: number) => roundBox(ctx, x0 + inset, inset, S - inset * 2, S - inset * 2, 2 - inset * 0.5);
      // Every cell starts as the faint slot it stands in.
      ctx.globalAlpha = kind === "dropped" ? 0.14 : 0.24;
      ctx.fillStyle = tone(3);
      box(0);
      ctx.fill();
      ctx.globalAlpha = 1;
      if (kind === "done") {
        ctx.fillStyle = blend(ctx, 0, S, [tone(1), tone(2), tone(3)]);
        box(0);
        ctx.fill();
      } else if (kind === "doing") {
        const k = still ? 0.6 : (Math.sin(t * 4 + i) + 1) / 2;
        ctx.globalAlpha = 0.45 + 0.55 * k;
        ctx.fillStyle = blend(ctx, 0, S, [tone(2), tone(3), tone(4)]);
        box(1 - k * 0.6);
        ctx.fill();
        ctx.globalAlpha = 1;
      } else if (kind === "waiting" || kind === "stopped") {
        ctx.globalAlpha = kind === "stopped" ? 0.5 : still ? 1 : 0.7 + 0.3 * ((Math.sin(t * 3) + 1) / 2);
        ctx.strokeStyle = tone(2);
        ctx.lineWidth = 0.9;
        box(0.45);
        ctx.stroke();
        ctx.globalAlpha = 1;
      } else if (kind === "dropped") {
        ctx.globalAlpha = 0.4;
        ctx.strokeStyle = tone(3);
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(x0 + 1.2, S - 1.2);
        ctx.lineTo(x0 + S - 1.2, 1.2);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    });
  }, moving);
  const hints = titles?.some(Boolean) ? titles : null;
  return (
    <span className={cx("ac-plan-strip", className)} role="img" aria-label={label}>
      {/* Height follows the width (the canvas's own ratio), so a long plan scales down whole. */}
      <canvas ref={ref} style={{ width: width * CELL, aspectRatio: `${width} / ${STRIP_CELL}` }} />
      {hints && (
        <span className="ac-plan-strip__hits" aria-hidden="true">
          {cells.map((kind, i) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: cells are positional
              key={i}
              data-cell={kind}
              title={hints[i] ?? undefined}
              style={{
                left: `${((i * (STRIP_CELL + STRIP_GAP)) / width) * 100}%`,
                width: `${(STRIP_CELL / width) * 100}%`,
              }}
            />
          ))}
        </span>
      )}
    </span>
  );
}

/**
 * A request's fuse: a pixel line along the bottom of
 * its holder (`position: relative`) that burns down to the deadline. What is
 * left (`left`, 0–1) is in the agent's tones with a flickering edge; the
 * spent part is a sparse dotted trail.
 */
export function ExpiryFuse({
  left,
  color = "sky",
  className,
}: {
  left: number;
  color?: AgentColor;
  className?: string;
}) {
  const rem = Math.max(0, Math.min(1, left));
  const ref = useCanvas((ctx, canvas, t) => {
    const w = Math.max(8, Math.round(canvas.clientWidth / CELL) || 120);
    cellCanvas(canvas, ctx, w, 2);
    const [top, bottom] = gradientOf(color);
    const end = rem * w;
    // The spent part: a faint thread.
    ctx.fillStyle = mixHex(top, bottom, 0.5);
    ctx.globalAlpha = 0.16;
    ctx.fillRect(end, 0.8, w - end, 0.4);
    ctx.globalAlpha = 1;
    if (end <= 0) return;
    // What is left, in the agent's tones, and a flickering spark at the burning end.
    ctx.fillStyle = blendX(ctx, 0, end, [bottom, mixHex(top, bottom, 0.4), top]);
    roundBox(ctx, 0, 0.5, end, 1, 0.5);
    ctx.fill();
    const flicker = 0.75 + 0.25 * Math.sin(t * 9);
    ctx.globalAlpha = flicker;
    dotAt(ctx, end - 0.5, 0.5, mixHex(top, "#ffffff", 0.55), 0.95);
    ctx.globalAlpha = 1;
  }, rem > 0);
  return <canvas ref={ref} className={cx("ac-work-sweep", "ac-expiry-fuse", className)} />;
}

/**
 * A thin edge of the agent's pixel sky: two rows
 * of its tones drifting slowly along the top of a card, its identity there. `muted` greys
 * it (a person is in control). Decorative.
 */
export function SkyStrip({
  color = "sky",
  muted = false,
  moving = true,
  className,
}: {
  color?: AgentColor;
  muted?: boolean;
  moving?: boolean;
  className?: string;
}) {
  const ref = useCanvas((ctx, canvas, t) => {
    const w = Math.max(8, Math.round(canvas.clientWidth / CELL) || 120);
    const h = Math.max(1, Math.round(canvas.clientHeight / CELL) || 2);
    cellCanvas(canvas, ctx, w, h);
    // Its holder's own ground: inside a raised container (a dialog) the strip itself reads one step up (`--raised-2`).
    const surface = token(canvas.parentElement ?? canvas, "--raised", "#ffffff");
    const dark = document.documentElement.dataset.theme === "dark";
    const [top, bottom] = gradientOf(color);
    const pal = dark
      ? [surface, mixHex(surface, bottom, 0.45), mixHex(bottom, top, 0.35), mixHex(top, bottom, 0.2)]
      : [surface, mixHex(surface, top, 0.35), mixHex(surface, top, 0.7), top];
    // A slow aurora along the edge: the agent's tones drifting past each other over a soft base.
    ctx.fillStyle = pal[1] ?? surface;
    ctx.fillRect(0, 0, w, h);
    const steps = 6;
    const stops: string[] = [];
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const f = Math.min(1, Math.max(0, 0.5 + 0.3 * Math.sin(u * 7 - t * 0.6) + 0.2 * Math.sin(u * 17 + t)));
      stops.push(mixHex(pal[1] ?? surface, pal[3] ?? top, f));
    }
    ctx.fillStyle = typeof ctx.createLinearGradient === "function" ? blendX(ctx, 0, w, stops) : surface;
    ctx.fillRect(0, 0, w, h);
  }, moving);
  return <canvas ref={ref} className={cx("ac-sky-strip", muted && "is-muted", className)} />;
}

/** The blocks of a generic page, as fractions of the picture (a bar, a search field, cards, lines). */
const PAGE_BLOCKS: [number, number, number, number][] = [
  [0.05, 0.08, 0.22, 0.16],
  [0.7, 0.08, 0.95, 0.16],
  [0.25, 0.26, 0.75, 0.38],
  [0.05, 0.5, 0.3, 0.7],
  [0.36, 0.5, 0.64, 0.7],
  [0.7, 0.5, 0.95, 0.7],
  [0.05, 0.76, 0.3, 0.82],
  [0.36, 0.76, 0.6, 0.82],
  [0.7, 0.76, 0.9, 0.82],
];

/**
 * The agent's browser after it closed: the
 * shape of a page, never the real one, fading into the agent's tone toward the bottom. Still.
 */
export function PageSilhouette({ color = "sky", className }: { color?: AgentColor; className?: string }) {
  const ref = useCanvas((ctx, canvas) => {
    const w = Math.max(16, Math.round(canvas.clientWidth / CELL) || 66);
    const h = Math.max(10, Math.round(canvas.clientHeight / CELL) || 34);
    cellCanvas(canvas, ctx, w, h);
    const dark = document.documentElement.dataset.theme === "dark";
    const [top, bottom] = gradientOf(color);
    const paper = dark ? "#26252b" : "#e9e8ef";
    const ink = dark ? "#3b3946" : "#cfcdd9";
    const tint = dark ? mixHex(bottom, "#0d0d10", 0.6) : mixHex(top, "#ffffff", 0.35);
    ctx.fillStyle = blend(ctx, 0, h, [tint, mixHex(paper, tint, 0.5), paper]);
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = ink;
    for (const [x0, y0, x1, y1] of PAGE_BLOCKS) {
      roundBox(ctx, x0 * w, y0 * h, (x1 - x0) * w, (y1 - y0) * h, 1.2);
      ctx.fill();
    }
  }, false);
  // Decorative (a canvas has nothing to read; the text beside it says what the page is).
  return <canvas ref={ref} className={cx("ac-page-silhouette", className)} />;
}
