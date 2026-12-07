import {
  BlurStyle,
  ClipOp,
  PaintStyle,
  type SkCanvas,
  type SkImage,
  Skia,
  type SkPaint,
  type SkPath,
  StrokeCap,
  StrokeJoin,
} from "@shopify/react-native-skia";
import type { CompiledOp, Look, PathCmd } from "./recorder";
import { rectsToSvg } from "./recorder";

/**
 * Replays the engine's recorded drawing (./recorder.ts) on a Skia canvas: the adapter from the engine's
 * `Ctx2D` subset to React Native Skia. Paints are cached per color and style (they are reused every frame).
 */

const paints = new Map<string, SkPaint>();

function fillPaint(color: string): SkPaint {
  const key = `f:${color}`;
  let p = paints.get(key);
  if (!p) {
    p = Skia.Paint();
    p.setAntiAlias(true);
    p.setStyle(PaintStyle.Fill);
    p.setColor(Skia.Color(color));
    paints.set(key, p);
  }
  return p;
}

const CAPS: Record<CanvasLineCap, StrokeCap> = {
  butt: StrokeCap.Butt,
  round: StrokeCap.Round,
  square: StrokeCap.Square,
};
const JOINS: Record<CanvasLineJoin, StrokeJoin> = {
  miter: StrokeJoin.Miter,
  round: StrokeJoin.Round,
  bevel: StrokeJoin.Bevel,
};

function strokePaint(color: string, width: number, cap: CanvasLineCap, join: CanvasLineJoin): SkPaint {
  const key = `s:${color}:${width.toFixed(2)}:${cap}:${join}`;
  let p = paints.get(key);
  if (!p) {
    p = Skia.Paint();
    p.setAntiAlias(true);
    p.setStyle(PaintStyle.Stroke);
    p.setColor(Skia.Color(color));
    p.setStrokeWidth(width);
    p.setStrokeCap(CAPS[cap] ?? StrokeCap.Butt);
    p.setStrokeJoin(JOINS[join] ?? StrokeJoin.Miter);
    paints.set(key, p);
  }
  if (paints.size > 400) paints.clear();
  return p;
}

/** Recorded path commands → an immutable Skia path. */
export function buildPath(cmds: readonly PathCmd[]): SkPath {
  const b = Skia.PathBuilder.Make();
  for (const c of cmds) {
    switch (c.k) {
      case "M":
        b.moveTo(c.x, c.y);
        break;
      case "L":
        b.lineTo(c.x, c.y);
        break;
      case "C":
        b.cubicTo(c.x1, c.y1, c.x2, c.y2, c.x, c.y);
        break;
      case "Q":
        b.quadTo(c.x1, c.y1, c.x, c.y);
        break;
      case "Z":
        b.close();
        break;
      case "RR": {
        const [tl, tr, br, bl] = c.r;
        b.addRRect({
          rect: { x: c.x, y: c.y, width: c.w, height: c.h },
          topLeft: { x: tl, y: tl },
          topRight: { x: tr, y: tr },
          bottomRight: { x: br, y: br },
          bottomLeft: { x: bl, y: bl },
        });
        break;
      }
      case "A": {
        const oval = { x: c.x, y: c.y, width: c.w, height: c.h };
        // A full turn in one arcTo collapses; draw it as two halves.
        if (Math.abs(c.sweep) >= 360) {
          const half = c.sweep > 0 ? 180 : -180;
          b.arcToOval(oval, c.start, half, false);
          b.arcToOval(oval, c.start + half, half, false);
        } else b.arcToOval(oval, c.start, c.sweep, false);
        break;
      }
    }
  }
  return b.build();
}

/**
 * A CSS `hue-rotate(Ndeg) saturate(M)` as one color matrix (the Filter Effects spec's matrices, multiplied), for the
 * painted Orbi a color has no painting of its own (ADR 0280). Anything else in the filter is left out.
 */
export function filterMatrix(filter: string): number[] | null {
  const hue = /hue-rotate\(\s*(-?[\d.]+)deg\s*\)/.exec(filter);
  const sat = /saturate\(\s*([\d.]+)\s*\)/.exec(filter);
  if (!hue && !sat) return null;
  const a = ((hue ? Number(hue[1]) : 0) * Math.PI) / 180;
  const c = Math.cos(a);
  const n = Math.sin(a);
  const h = [
    0.213 + c * 0.787 - n * 0.213,
    0.715 - c * 0.715 - n * 0.715,
    0.072 - c * 0.072 + n * 0.928,
    0.213 - c * 0.213 + n * 0.143,
    0.715 + c * 0.285 + n * 0.14,
    0.072 - c * 0.072 - n * 0.283,
    0.213 - c * 0.213 - n * 0.787,
    0.715 - c * 0.715 + n * 0.715,
    0.072 + c * 0.928 + n * 0.072,
  ];
  const k = sat ? Number(sat[1]) : 1;
  const s = [
    0.213 + 0.787 * k,
    0.715 - 0.715 * k,
    0.072 - 0.072 * k,
    0.213 - 0.213 * k,
    0.715 + 0.285 * k,
    0.072 - 0.072 * k,
    0.213 - 0.213 * k,
    0.715 - 0.715 * k,
    0.072 + 0.928 * k,
  ];
  // Hue first, then saturation: s × h.
  const m: number[] = [];
  for (let r = 0; r < 3; r++)
    for (let col = 0; col < 3; col++)
      m.push(
        (s[r * 3] as number) * (h[col] as number) +
          (s[r * 3 + 1] as number) * (h[3 + col] as number) +
          (s[r * 3 + 2] as number) * (h[6 + col] as number),
      );
  return [m[0], m[1], m[2], 0, 0, m[3], m[4], m[5], 0, 0, m[6], m[7], m[8], 0, 0, 0, 0, 0, 1, 0] as number[];
}

/** A paint carrying a mark's opacity and filter (made for the one draw: painted Orbis only, a few a frame). */
function lookPaint(base: SkPaint | null, look: Look | undefined): SkPaint {
  const p = base ? base.copy() : Skia.Paint();
  p.setAntiAlias(true);
  if (look?.alpha !== undefined) p.setAlphaf(p.getAlphaf() * look.alpha);
  const m = look?.filter ? filterMatrix(look.filter) : null;
  if (m) p.setColorFilter(Skia.ColorFilter.MakeMatrix(m));
  return p;
}

/** The canvas's shadow under a mark: the path again in the glow's color, blurred (blur radius ≈ twice the sigma). */
function glowUnder(canvas: SkCanvas, path: SkPath, look: Look | undefined) {
  if (!look?.glow) return;
  const p = Skia.Paint();
  p.setAntiAlias(true);
  p.setColor(Skia.Color(look.glow.color));
  if (look.alpha !== undefined) p.setAlphaf(p.getAlphaf() * look.alpha);
  p.setMaskFilter(Skia.MaskFilter.MakeBlur(BlurStyle.Normal, look.glow.blur / 2, true));
  canvas.drawPath(path, p);
}

/** Draws compiled ops on a Skia canvas. */
export function replay(canvas: SkCanvas, ops: readonly CompiledOp[]): void {
  for (const op of ops) {
    switch (op.op) {
      case "save":
        canvas.save();
        break;
      case "restore":
        canvas.restore();
        break;
      case "translate":
        canvas.translate(op.x, op.y);
        break;
      case "scale":
        canvas.scale(op.x, op.y);
        break;
      case "rotate":
        canvas.rotate(op.degrees, 0, 0);
        break;
      case "rects": {
        const path = Skia.Path.MakeFromSVGString(rectsToSvg(op.rects));
        if (path) canvas.drawPath(path, fillPaint(op.color));
        break;
      }
      case "fill": {
        const path = buildPath(op.path);
        glowUnder(canvas, path, op.look);
        const paint = fillPaint(op.color);
        canvas.drawPath(path, op.look ? lookPaint(paint, op.look) : paint);
        break;
      }
      case "stroke": {
        const paint = strokePaint(op.color, op.width, op.cap, op.join);
        const path = buildPath(op.path);
        if (op.look?.glow) {
          // The canvas's shadow under a line: the line again in the glow's color, blurred.
          const blur = lookPaint(paint, op.look);
          blur.setColor(Skia.Color(op.look.glow.color));
          if (op.look.alpha !== undefined) blur.setAlphaf(blur.getAlphaf() * op.look.alpha);
          blur.setMaskFilter(Skia.MaskFilter.MakeBlur(BlurStyle.Normal, op.look.glow.blur / 2, true));
          canvas.drawPath(path, blur);
        }
        canvas.drawPath(path, op.look ? lookPaint(paint, op.look) : paint);
        break;
      }
      case "image": {
        const img = op.image as SkImage;
        if (!img || typeof img.width !== "function") break;
        canvas.drawImageRect(
          img,
          op.src ? Skia.XYWHRect(...op.src) : Skia.XYWHRect(0, 0, img.width(), img.height()),
          Skia.XYWHRect(op.x, op.y, op.w, op.h),
          lookPaint(null, op.look),
        );
        break;
      }
      case "clip":
        canvas.clipPath(buildPath(op.path), ClipOp.Intersect, true);
        break;
    }
  }
}
