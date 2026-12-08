import { useEffect, useRef, useState } from "react";
import { bodyTones, drawAgent, idlePose, mixHex } from "../agent/engine.js";
import { drawOrbi } from "../agent/painted";
import { cx } from "../cx";
import type { AgentColor, AgentEyes } from "./AgentLook";
import { blend, reduced, roundBox, token, unitCanvas, useCanvas } from "./RunPixels";

/**
 * The small drawings of a connector's tool review:
 * a level swatch, a subject's strip (one square per tool, in its level's
 * tone), the proportion bar, the "needs your decision" illustration (the
 * agent and a "?" bubble), the suggestion sparkle and the happy agent of the
 * done card. Level tones are the agent's own body tones: light = só consulta,
 * deep = muda coisas, ink = pede aprovação, an empty outlined square =
 * desligada. No traffic-light colors. The canvases are decorative: the
 * caller gives the words (`label` on the strip and bar).
 */
export type ToolLevelKind = "read" | "write" | "approval" | "off";
export const TOOL_LEVEL_ORDER: ToolLevelKind[] = ["read", "write", "approval", "off"];

const isDark = (el: Element) => el.closest("[data-theme]")?.getAttribute("data-theme") === "dark";

/** The two tones (light, deep) of each level, for this element's theme. */
export function toolLevelTones(el: Element, color: AgentColor = "sky"): Record<ToolLevelKind, [string, string]> {
  const T = bodyTones(color);
  const t = (i: number) => T[i] ?? "#888888";
  const ink = token(el, "--ink", "#151514");
  const raised = token(el, "--raised", "#ffffff");
  // One step lighter on dark, so the deep tone still reads.
  const dark = isDark(el);
  return {
    read: dark ? [t(3), t(4)] : [t(2), t(3)],
    write: dark ? [t(1), t(2)] : [t(0), t(1)],
    approval: [ink, mixHex(ink, raised, 0.42)],
    off: [token(el, "--faint", "#76766f"), raised],
  };
}

/** A rounded block blended from the deep tone at the bottom to the light one at the top. */
function toneRect(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  w: number,
  h: number,
  tones: [string, string],
  r = 1,
) {
  ctx.fillStyle = blend(ctx, y0, y0 + h, [tones[1], tones[0]]);
  roundBox(ctx, x0, y0, w, h, r);
  ctx.fill();
}

function outline(ctx: CanvasRenderingContext2D, x: number, y: number, n: number, color: string, alpha = 1, r = 1) {
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(0.35, n / 8);
  const i = ctx.lineWidth / 2;
  roundBox(ctx, x + i, y + i, n - i * 2, n - i * 2, r);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** A level's swatch (legend, segmented options): 4×4 cells. */
export function ToolLevelSwatch({
  level,
  color = "sky",
  className,
}: {
  level: ToolLevelKind;
  color?: AgentColor;
  className?: string;
}) {
  const ref = useCanvas((ctx, canvas) => {
    const tones = toolLevelTones(canvas, color);
    unitCanvas(canvas, ctx, 4, 4, 3);
    if (level === "off") outline(ctx, 0, 0, 4, tones.off[0], 1, 0.9);
    else toneRect(ctx, 0, 0, 4, 4, tones[level], 0.9);
  }, false);
  return <canvas ref={ref} className={cx("ac-toolpx-swatch", className)} data-level={level} />;
}

/** Repaints when the element's width changes (strips and bars fill their box). */
function useWidth(ref: React.RefObject<HTMLElement | null>) {
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/**
 * A subject's tools as squares (6 px, 2 px apart), sorted by level and
 * wrapping to rows; the strip fills its box's width.
 */
export function ToolLevelStrip({
  levels,
  color = "sky",
  label,
  className,
}: {
  levels: ToolLevelKind[];
  color?: AgentColor;
  /** What it says ("12 consultam · 3 mudam"). */
  label: string;
  className?: string;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const width = useWidth(box);
  const sorted = [...levels].sort((a, b) => TOOL_LEVEL_ORDER.indexOf(a) - TOOL_LEVEL_ORDER.indexOf(b));
  const sq = 6;
  const gap = 2;
  const pitch = sq + gap;
  const cols = Math.max(1, Math.floor(((width || box.current?.clientWidth || 196) + gap) / pitch));
  const rows = Math.max(1, Math.ceil(sorted.length / cols));
  const W = cols * pitch - gap;
  const H = rows * pitch - gap;
  const ref = useCanvas((ctx, canvas) => {
    unitCanvas(canvas, ctx, W, H, 1);
    const tones = toolLevelTones(canvas, color);
    sorted.forEach((level, i) => {
      const x = (i % cols) * pitch;
      const y = Math.floor(i / cols) * pitch;
      if (level === "off") outline(ctx, x, y, sq, tones.off[0], 0.6, 1.8);
      else toneRect(ctx, x, y, sq, sq, tones[level], 1.8);
    });
  }, false);
  return (
    <span ref={box} className={cx("ac-toolpx-strip", className)} role="img" aria-label={label}>
      <canvas ref={ref} style={{ width: W, height: H }} />
    </span>
  );
}

/** The proportion of each level (off left out), one cell = 3 css px, a one-cell gap between levels. */
export function ToolLevelBar({
  counts,
  color = "sky",
  label,
  className,
}: {
  counts: Partial<Record<ToolLevelKind, number>>;
  color?: AgentColor;
  label: string;
  className?: string;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const width = useWidth(box);
  const W = Math.max(30, Math.floor((width || box.current?.clientWidth || 600) / 3));
  const H = 6;
  const ref = useCanvas((ctx, canvas) => {
    unitCanvas(canvas, ctx, W, H, 3);
    const tones = toolLevelTones(canvas, color);
    const on = (["read", "write", "approval"] as const)
      .map((l) => [l, counts[l] ?? 0] as const)
      .filter(([, n]) => n > 0);
    const total = on.reduce((a, [, n]) => a + n, 0) || 1;
    const usable = W - (on.length - 1);
    let x = 0;
    on.forEach(([l, n], i) => {
      const w = i === on.length - 1 ? W - x : Math.max(2, Math.round((n / total) * usable));
      toneRect(ctx, x, 0, w, H, tones[l], 0);
      x += w + 1;
    });
  }, false);
  return (
    <span ref={box} className={cx("ac-toolpx-bar", className)} role="img" aria-label={label}>
      <canvas ref={ref} />
    </span>
  );
}

/** The suggestion mark: a small four-point spark in the agent's tones (sits on the reason's first line). */
export function SuggestSpark({ color = "sky", className }: { color?: AgentColor; className?: string }) {
  const ref = useCanvas((ctx, canvas) => {
    const T = bodyTones(color);
    unitCanvas(canvas, ctx, 10, 10, 1);
    ctx.fillStyle = blend(ctx, 0, 10, [T[1] ?? "#888888", T[4] ?? "#cccccc"]);
    ctx.beginPath();
    ctx.moveTo(5, 0);
    ctx.quadraticCurveTo(5.9, 4.1, 10, 5);
    ctx.quadraticCurveTo(5.9, 5.9, 5, 10);
    ctx.quadraticCurveTo(4.1, 5.9, 0, 5);
    ctx.quadraticCurveTo(4.1, 4.1, 5, 0);
    ctx.closePath();
    ctx.fill();
  }, false);
  return <canvas ref={ref} className={cx("ac-toolpx-spark", className)} />;
}

/** A round speech bubble 9×10 units with a white "?" at (bx, by), in tones 2 and 3 of `tn`. */
export function drawAskBubble(ctx: CanvasRenderingContext2D, bx: number, by: number, tn: string[]) {
  ctx.fillStyle = blend(ctx, by, by + 8, [tn[2] ?? "#888888", tn[3] ?? "#aaaaaa"]);
  roundBox(ctx, bx, by, 9, 8, 3.2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(bx + 2, by + 7);
  ctx.lineTo(bx + 1.6, by + 9.6);
  ctx.lineTo(bx + 4.2, by + 7);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.1;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(bx + 3.2, by + 3);
  ctx.bezierCurveTo(bx + 3.2, by + 1.4, bx + 5.8, by + 1.4, bx + 5.8, by + 3);
  ctx.bezierCurveTo(bx + 5.8, by + 4.1, bx + 4.5, by + 4, bx + 4.5, by + 5);
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.ellipse(bx + 4.5, by + 6.3, 0.6, 0.6, 0, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * "Needs your decision" (22×22 units of 2 css px; the mission settings'
 * family): the agent bottom-left and a "?" bubble top-right, alive (it
 * blinks, the bubble bobs); still with reduced motion.
 */
export function AskPixels({
  color = "sky",
  eyes = "round",
  className,
}: {
  color?: AgentColor;
  eyes?: AgentEyes;
  className?: string;
}) {
  const N = 22;
  const ref = useCanvas((ctx, canvas, tt) => {
    unitCanvas(canvas, ctx, N, N, 2);
    const still = reduced();
    const t = still ? 2 : tt;
    const tn = bodyTones(color);
    const as = 14;
    const pose = idlePose(t, 3, { every: 7, expressions: ["happy"] });
    if (still) {
      pose.blink = false;
      pose.expression = undefined;
    }
    drawOrbi(ctx, 0, N - as, as, { color, eyes, pose }, () => drawAgent(ctx, 0, N - as, as, { color, eyes, pose }));
    // A round speech bubble with a "?", bobbing gently above-right of the agent.
    drawAskBubble(ctx, 12.5, 0.5 + (still ? 0 : (Math.sin(t * 3) + 1) / 2), tn);
  }, true);
  return <canvas ref={ref} className={cx("ac-toolpx-ask", className)} />;
}

/** The done card's agent: happy, idle, alive (still with reduced motion). Its size comes from CSS (64px). */
export function HappyAgent({
  color = "sky",
  eyes = "round",
  size = 64,
  className,
}: {
  color?: AgentColor;
  eyes?: AgentEyes;
  size?: number;
  className?: string;
}) {
  const t0 = useRef(typeof performance !== "undefined" ? performance.now() / 1000 : 0);
  const ref = useCanvas((ctx, canvas, t) => {
    const dpr = Math.min(2, (typeof devicePixelRatio === "number" && devicePixelRatio) || 1);
    const s = Math.round((canvas.clientWidth || size) * dpr);
    if (canvas.width !== s) {
      canvas.width = s;
      canvas.height = s;
    }
    ctx.clearRect(0, 0, s, s);
    const pose = idlePose(t - t0.current, 3, { expressions: [] });
    pose.expression = "happy";
    pose.blink = false;
    const inner = s * 0.82;
    const [x, y] = [(s - inner) / 2, s - inner - s * 0.04];
    drawOrbi(ctx, x, y, inner, { color, eyes, pose }, () =>
      drawAgent(ctx, x, y, inner, { color, eyes, pose, cells: 16 }),
    );
  }, true);
  return <canvas ref={ref} className={cx("ac-toolpx-agent", className)} width={size} height={size} />;
}
