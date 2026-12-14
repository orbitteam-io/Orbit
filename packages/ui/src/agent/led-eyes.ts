/**
 * The painted Orbis' digital eyes (ADR 0280 addendum of 2026-12-08): two shapes of light in the black visor, drawn
 * rather than painted so every face is the same light in a new line. Each Orbi rests in its own kind of eye (`face`:
 * tall capsules, level dashes, glad arches, slanted bars, uneven dashes) and every reaction has a shape of its own:
 * glad arches, hearts, stars, spirals, wide open, angry or sad bars, a squeeze, a level lid, a glance aside. Only paths,
 * fills and a glow, so the phone's recorder replays them as the web draws them.
 */

/** How an Orbi's eyes rest: the cutter reads it from the art. */
export type LedFace = "cap" | "dash" | "dash2" | "slant" | "arc";

/** Every face the eyes make (the same names as the painted sheets had). */
export type LedShape =
  | "open"
  | "glad"
  | "closed"
  | "heart"
  | "star"
  | "spiral"
  | "wide"
  | "angry"
  | "sad"
  | "squeeze"
  | "half"
  | "left"
  | "right";

export interface LedEye {
  /** The eye's middle, in the canvas's pixels. */
  x: number;
  y: number;
  /** The eye's own box as painted (its resting size). */
  w: number;
  h: number;
}

export interface LedOptions {
  ink?: string;
  face: LedFace;
  shape: [LedShape, LedShape];
  /** How open each eye is (1 open, about 0.08 shut): squeezes the resting shape. */
  lid?: [number, number];
  /** 1 as painted; more is wider open. */
  widen?: number;
  /** The light's glow (the Orbi's own color). */
  glow?: string;
  /** Seconds, for the spiral's turn. */
  t?: number;
}

const LIGHT = "#f7fbff";

/** Draws both eyes. `D` (the distance between them) sizes every shape, so the faces keep one scale on any Orbi. */
export function drawLedEyes(ctx: CanvasRenderingContext2D, eyes: readonly [LedEye, LedEye], o: LedOptions) {
  const [a, b] = eyes;
  const D = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
  ctx.save();
  ctx.fillStyle = o.ink ?? LIGHT;
  ctx.strokeStyle = o.ink ?? LIGHT;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.shadowColor = o.glow ?? "rgba(190,230,255,0.9)";
  ctx.shadowBlur = o.ink ? 0 : D * 0.16;
  eyes.forEach((e, i) => {
    const side = i === 0 ? -1 : 1;
    ctx.save();
    ctx.translate(e.x, e.y);
    const shapeName = o.shape[i as 0 | 1];
    const lid = o.lid?.[i as 0 | 1] ?? 1;
    const widen = o.widen ?? 1;
    if (o.ink && o.face === "cap" && shapeName === "open" && lid >= 0.3) {
      ctx.scale(e.w * 0.45 * widen, e.h * 0.5 * lid * widen);
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, Math.PI * 2);
      ctx.fill();
    } else {
      shape(ctx, shapeName, o.face, e, D, side, lid, widen, o.t ?? 0);
    }
    ctx.restore();
  });
  ctx.restore();
}

/** A capsule standing (w by h), centered on the origin. */
function capsule(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const r = Math.min(w, h) / 2;
  ctx.beginPath();
  ctx.roundRect(-w / 2, -h / 2, w, h, r);
  ctx.fill();
}

/** A stroke of light from (x1, y1) to (x2, y2), bending through (cx, cy). */
function curve(
  ctx: CanvasRenderingContext2D,
  wd: number,
  x1: number,
  y1: number,
  cx: number,
  cy: number,
  x2: number,
  y2: number,
) {
  ctx.lineWidth = wd;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.quadraticCurveTo(cx, cy, x2, y2);
  ctx.stroke();
}

function line(ctx: CanvasRenderingContext2D, wd: number, x1: number, y1: number, x2: number, y2: number) {
  ctx.lineWidth = wd;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function shape(
  ctx: CanvasRenderingContext2D,
  s: LedShape,
  face: LedFace,
  e: LedEye,
  D: number,
  side: number,
  lid: number,
  widen: number,
  t: number,
) {
  const wd = D * 0.11; // the width of a stroke of light
  const u = D * 0.24; // half an eye's reach
  switch (s) {
    case "glad":
      return curve(ctx, wd, -u, u * 0.35, 0, -u * 0.95, u, u * 0.35);
    case "closed":
      return curve(ctx, wd, -u, -u * 0.15, 0, u * 0.7, u, -u * 0.15);
    case "sad":
      return line(ctx, wd, -u * 0.95, side * u * 0.3 * -1 - u * 0.05, u * 0.95, side * u * 0.3 - u * 0.05);
    case "angry":
      return line(ctx, wd, -u * 0.95, side * -u * 0.32, u * 0.95, side * u * 0.32);
    case "squeeze": {
      // > on the left, < on the right
      const dir = side < 0 ? 1 : -1;
      ctx.lineWidth = wd;
      ctx.beginPath();
      ctx.moveTo(-u * 0.6 * dir, -u * 0.6);
      ctx.lineTo(u * 0.6 * dir, 0);
      ctx.lineTo(-u * 0.6 * dir, u * 0.6);
      ctx.stroke();
      return;
    }
    case "half":
      return line(ctx, wd * 1.1, -u * 0.85, u * 0.1, u * 0.85, u * 0.1);
    case "heart": {
      const k = u * 1.05;
      ctx.beginPath();
      ctx.moveTo(0, k * 0.85);
      ctx.bezierCurveTo(-k * 1.25, -k * 0.05, -k * 0.6, -k * 0.95, 0, -k * 0.35);
      ctx.bezierCurveTo(k * 0.6, -k * 0.95, k * 1.25, -k * 0.05, 0, k * 0.85);
      ctx.closePath();
      ctx.fill();
      return;
    }
    case "star": {
      const k = u * 1.05;
      ctx.beginPath();
      for (let p = 0; p < 8; p++) {
        const r = p % 2 === 0 ? k : k * 0.32;
        const ang = (p * Math.PI) / 4 - Math.PI / 2;
        const x = Math.cos(ang) * r;
        const y = Math.sin(ang) * r;
        if (p === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      return;
    }
    case "spiral": {
      ctx.rotate(t * 5 * side);
      ctx.lineWidth = wd * 0.8;
      ctx.beginPath();
      for (let p = 0; p <= 40; p++) {
        const ang = (p / 40) * Math.PI * 4;
        const r = (p / 40) * u;
        const x = Math.cos(ang) * r;
        const y = Math.sin(ang) * r;
        if (p === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      return;
    }
    case "wide":
      return capsule(ctx, D * 0.22 * widen, D * 0.42 * widen);
    case "left":
    case "right":
      ctx.translate((s === "left" ? -1 : 1) * D * 0.06, 0);
      return rest(ctx, face, e, D, side, lid, widen, wd, u);
    default:
      return rest(ctx, face, e, D, side, lid, widen, wd, u);
  }
}

/** The eye as the Orbi was painted, squeezed by the lid. */
function rest(
  ctx: CanvasRenderingContext2D,
  face: LedFace,
  e: LedEye,
  D: number,
  side: number,
  lid: number,
  widen: number,
  wd: number,
  u: number,
) {
  const open = Math.max(0.08, Math.min(1, lid));
  switch (face) {
    case "arc":
      // Glad arches that flatten as the lid shuts.
      return curve(ctx, wd, -u, u * 0.35, 0, u * 0.35 - u * 1.3 * open, u, u * 0.35);
    case "dash":
    case "dash2": {
      const w = Math.max(e.w, D * 0.36) * widen;
      const h = Math.max(D * 0.1, e.h) * Math.max(0.6, open);
      return capsule(ctx, w, h);
    }
    case "slant": {
      ctx.rotate(side * -0.45);
      return capsule(ctx, D * 0.42 * widen, D * 0.12 * Math.max(0.6, open));
    }
    default: {
      const w = Math.max(D * 0.14, e.w * 0.9) * widen;
      const h = Math.max(D * 0.38, e.h) * widen;
      if (open < 0.3) return capsule(ctx, D * 0.36, D * 0.09);
      return capsule(ctx, w, Math.max(w, h * open));
    }
  }
}
