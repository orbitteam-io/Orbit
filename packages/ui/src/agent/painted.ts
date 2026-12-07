/**
 * The painted Orbis (ADR 0280): every agent is one of seven painted worlds with a black glass face and two luminous
 * eyes, the same art as the site. The body is one picture; each eye is its own sprite on top, so the live loop
 * (live.ts) keeps every behaviour it had: the eyes blink, glance, squint with joy, close in sleep and follow the gaze,
 * the body breathes and hops, the satellite tells the state and accessories sit on top. The pictures are served by the
 * web app (`/orbis/*`). Until they load, or where there is no `Image` (tests, a worker), the drawn planet stands in.
 */
import type { BodyFrame, Pose } from "./engine.js";
import { bodyFrame, hexToHsv, idlePose, isHexColor, luminance } from "./engine.js";

export type OrbiName = "kepler" | "argo" | "vega" | "lyra" | "orion" | "nova" | "cosmo";
export const ORBI_NAMES: readonly OrbiName[] = ["kepler", "argo", "vega", "lyra", "orion", "nova", "cosmo"];

/**
 * Where each painting's sphere and eyes are, as fractions of its width (`ar`: height over width). Measured once on the
 * source art; the eye boxes are the sprites' own boxes.
 */
export const ORBI_META: Record<
  OrbiName,
  { ar: number; sphere: [number, number, number]; eyes: [number, number, number, number][] }
> = {
  kepler: {
    ar: 0.8354,
    sphere: [0.481, 0.497, 0.3848],
    eyes: [
      [0.2886, 0.3667, 0.2127, 0.2424],
      [0.5316, 0.3606, 0.2354, 0.2515],
    ],
  },
  argo: {
    ar: 0.8701,
    sphere: [0.4753, 0.5015, 0.3948],
    eyes: [
      [0.2753, 0.3701, 0.2182, 0.2478],
      [0.5273, 0.3642, 0.239, 0.2567],
    ],
  },
  vega: {
    ar: 0.8623,
    sphere: [0.4675, 0.5, 0.3922],
    eyes: [
      [0.2416, 0.3524, 0.2701, 0.2711],
      [0.5169, 0.3554, 0.239, 0.262],
    ],
  },
  lyra: {
    ar: 0.9027,
    sphere: [0.4892, 0.503, 0.4081],
    eyes: [
      [0.2703, 0.3683, 0.227, 0.2365],
      [0.527, 0.3533, 0.2486, 0.2575],
    ],
  },
  orion: {
    ar: 0.8636,
    sphere: [0.4795, 0.5026, 0.3955],
    eyes: [
      [0.2932, 0.3684, 0.2114, 0.2368],
      [0.5386, 0.3632, 0.2273, 0.2421],
    ],
  },
  nova: {
    ar: 0.8706,
    sphere: [0.4941, 0.5, 0.4],
    eyes: [
      [0.2965, 0.3784, 0.2165, 0.2432],
      [0.5459, 0.3703, 0.2376, 0.2541],
    ],
  },
  cosmo: {
    ar: 0.8333,
    sphere: [0.4703, 0.4986, 0.3836],
    eyes: [
      [0.2671, 0.3616, 0.2215, 0.2521],
      [0.516, 0.3534, 0.2374, 0.2658],
    ],
  },
};

/** Each world's glow, for halos, names and lit floors. */
export const ORBI_GLOW: Record<OrbiName, string> = {
  kepler: "#4fd6e8",
  argo: "#5b8cff",
  vega: "#b75bff",
  lyra: "#3fe0b8",
  orion: "#7a6bff",
  nova: "#ff6b9a",
  cosmo: "#c9d3e6",
};

/** The painting for each preset color: the colors people already picked keep their feel. */
const OF_COLOR: Record<string, OrbiName> = {
  teal: "kepler",
  sky: "argo",
  violet: "vega",
  green: "lyra",
  indigo: "orion",
  rose: "nova",
  amber: "nova",
  graphite: "cosmo",
};

/** The painting nearest a custom color, by hue (grey for an unsaturated one). */
const HUES: [number, OrbiName][] = [
  [0, "nova"],
  [170, "lyra"],
  [188, "kepler"],
  [220, "argo"],
  [250, "orion"],
  [285, "vega"],
  [330, "nova"],
  [360, "nova"],
];

/** Which painted Orbi an agent of this color is. */
export function orbiOf(color?: string | readonly [string, string]): OrbiName {
  if (!color || typeof color !== "string") return "argo";
  const preset = OF_COLOR[color];
  if (preset) return preset;
  if (!isHexColor(color)) return "argo";
  const [h, s, v] = hexToHsv(color);
  if (s < 0.18 || v < 0.2) return "cosmo";
  let best: OrbiName = "argo";
  let gap = 999;
  for (const [hue, name] of HUES) {
    const d = Math.abs(h - hue);
    if (d < gap) {
      gap = d;
      best = name;
    }
  }
  return best;
}

/**
 * Each Orbi's own ways at rest (ADR 0280): the faces it makes now and then, how often (seconds), and how it moves.
 * Kepler the navigator looks around, curious; Argo is cheerful and quick; Vega dreams in stars; Lyra is warm; Orion is
 * calm; Nova is playful and bouncy; Cosmo takes it easy. At work every Orbi is serious alike.
 */
export interface OrbiWay {
  faces: NonNullable<Pose["expression"]>[];
  every: number;
  /** A little bounce while glad. */
  bounce?: boolean;
  /** How far it looks around (1 as usual). */
  wander?: number;
}
export const ORBI_WAYS: Record<OrbiName, OrbiWay> = {
  kepler: { faces: ["happy", "curious", "wink", "star", "happy"], every: 10, wander: 1.25 },
  argo: { faces: ["happy", "wink", "surprised", "dizzy", "happy"], every: 8, bounce: true },
  vega: { faces: ["star", "happy", "closed", "heart"], every: 11, wander: 0.8 },
  lyra: { faces: ["heart", "happy", "closed", "wink", "happy"], every: 11 },
  orion: { faces: ["closed", "happy", "curious", "surprised"], every: 15, wander: 0.7 },
  nova: { faces: ["wink", "heart", "happy", "star", "cross"], every: 7, bounce: true, wander: 1.15 },
  cosmo: { faces: ["closed", "happy", "curious", "closed", "star"], every: 16, wander: 0.6 },
};

/** The ways of the Orbi an agent's color draws. */
export const orbiWayOf = (color?: string | readonly [string, string]): OrbiWay => ORBI_WAYS[orbiOf(color)];

/** At rest, in the Orbi's own ways (`ORBI_WAYS`): its faces, how often, how far it looks round, a bounce when glad. */
export function restPose(t: number, seed: number, way: OrbiWay): Pose {
  const pose: Pose = idlePose(t, seed, { every: way.every, expressions: way.faces });
  if (way.wander && pose.turn) pose.turn = [pose.turn[0] * way.wander, pose.turn[1] * way.wander];
  if (way.bounce && (pose.expression === "happy" || pose.expression === "heart"))
    pose.squash = Math.sin(t * 9 + seed) * 0.45;
  return pose;
}

/** One Orbi's three pictures: on the web `HTMLImageElement`s, on the phone the images its own canvas draws. */
export type Sprites = {
  body: CanvasImageSource;
  eyes: [CanvasImageSource, CanvasImageSource];
  /**
   * Every face of the same digital eyes, one sheet per eye with a cell per `EYE_FACES` entry, side by side: each eye's
   * lit ring carried along a new line (an arch, a heart, a star…) from its own pixels, so every reaction stays the
   * painting's own eye. `cells` is one cell's size in each sheet's pixels (the two eyes differ).
   */
  faces?: { sheets: [CanvasImageSource, CanvasImageSource]; cells: [[number, number], [number, number]] };
};

/** The cells of an eye's sheet of faces, in order (`*-eyeN-faces.webp`). */
export const EYE_FACES = [
  "open",
  "glad",
  "closed",
  "heart",
  "star",
  "spiral",
  "wide",
  "angry",
  "sad",
  "squeeze",
  "half",
  "left",
  "right",
] as const;
export type EyeFace = (typeof EYE_FACES)[number];
const cache = new Map<string, { ready: boolean; sprites: Sprites } | null>();
const listeners = new Set<() => void>();

/** Called once whenever a painting finishes loading (the live loop redraws). */
export function onPaintedReady(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Where the paintings are served: the web app's `/orbis/` unless a page says otherwise (`setPaintedBase`). */
let base = "/orbis/";
export function setPaintedBase(url: string) {
  base = url.endsWith("/") ? url : `${url}/`;
}

/** The small set (256 px wide) for avatars, the large one for scenes. */
export type PaintedSize = "s" | "l";

export function paintedUrl(name: OrbiName, size: PaintedSize = "s", eye?: 0 | 1, faces = false): string {
  return `${base}${name}-${size}${eye === undefined ? "" : `-eye${eye}`}${faces ? "-faces" : ""}.webp`;
}

/**
 * Where the pictures come from when the page has no `Image` (the phone, which bundles them and draws them on its own
 * canvas): null until that Orbi's pictures are in. Set once at start; `paintedLoaded` tells the faces to redraw.
 */
let loader: ((name: OrbiName, size: PaintedSize) => Sprites | null) | null = null;
export function setPaintedLoader(fn: ((name: OrbiName, size: PaintedSize) => Sprites | null) | null) {
  loader = fn;
  cache.clear();
}
/** A loader's pictures came in: every face redraws with them. */
export function paintedLoaded() {
  cache.clear();
  for (const fn of listeners) fn();
}

/** The sprites of one Orbi, loading them the first time; null until all three are in (or where there is no Image). */
export function paintedSprites(name: OrbiName, size: PaintedSize = "s"): Sprites | null {
  if (loader) return loader(name, size);
  const key = `${name}-${size}`;
  const have = cache.get(key);
  if (have !== undefined) return have?.ready ? have.sprites : null;
  if (typeof Image !== "function") {
    cache.set(key, null);
    return null;
  }
  const make = (url: string): HTMLImageElement => {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    return img;
  };
  const body = make(paintedUrl(name, size));
  const eyes: [HTMLImageElement, HTMLImageElement] = [make(paintedUrl(name, size, 0)), make(paintedUrl(name, size, 1))];
  const sprites: Sprites = { body, eyes };
  const entry = { ready: false, sprites };
  // The sheets of faces come along; until both are in (or if one never comes) the Orbi shows its reactions with
  // its own open eyes (lids and squints).
  const sheets: [HTMLImageElement, HTMLImageElement] = [
    make(paintedUrl(name, size, 0, true)),
    make(paintedUrl(name, size, 1, true)),
  ];
  let sheetsLeft = 2;
  for (const img of sheets)
    img.addEventListener(
      "load",
      () => {
        sheetsLeft -= 1;
        if (sheetsLeft > 0) return;
        const cell = (img: HTMLImageElement): [number, number] => [
          img.naturalWidth / EYE_FACES.length,
          img.naturalHeight,
        ];
        sprites.faces = { sheets, cells: [cell(sheets[0]), cell(sheets[1])] };
      },
      { once: true },
    );
  cache.set(key, entry);
  let left = 3;
  const done = () => {
    left -= 1;
    if (left > 0) return;
    entry.ready = true;
    for (const fn of listeners) fn();
  };
  for (const img of [body, ...eyes]) {
    img.addEventListener("load", done, { once: true });
    // A picture that never comes keeps the drawn planet.
    img.addEventListener("error", () => cache.set(key, null), { once: true });
  }
  return null;
}

/** Whether this color's painting is in: it carries its own glow, so the drawn halo stays off. */
export function paintedReady(color?: string, size: PaintedSize = "s"): boolean {
  return paintedSprites(orbiOf(color), size) !== null;
}

/** How open each eye is (1 open, about 0.08 shut) and how much of its top a happy squint hides (0..0.5). */
export interface Lids {
  /** How open each eye is (1 open, about 0.08 shut). */
  lid: [number, number];
  /** How much of its top an angry squint hides (0..0.5). */
  squint: number;
  widen: number;
  /** How far a smiling cheek pushes up under each eye (0 none, 1 a glad crescent when there is no sheet of faces). */
  cheek: number;
  /** Each eye's face from its sheet (`EYE_FACES`); none keeps the open eye with its lids. */
  face?: [EyeFace, EyeFace];
}

/**
 * The eyes for a pose, always the painting's own digital eyes. At rest an Orbi looks content (its cheeks push the
 * eyes up a little); at work it is serious; every reaction has a face of its own made from the same eyes (glad arches,
 * hearts, stars, spirals, wide open, angry or sad lids, a squeeze, a level lid at work, a glance aside), with lids
 * and a squint as the fallback. The paintings carry no brows: a fixed brow over every face read as cross.
 */
export function eyeLids(pose: Pose, sleeping: boolean, working = false): Lids {
  const base = (lid: [number, number], more: Partial<Lids> = {}): Lids => ({
    lid,
    squint: 0,
    widen: 1,
    cheek: 0,
    ...more,
  });
  if (sleeping) return base([0.1, 0.1], { face: ["closed", "closed"] });
  if (pose.blink) return base([0.08, 0.08]);
  switch (pose.expression) {
    case "happy":
      return base([1, 1], { cheek: 1, face: ["glad", "glad"] });
    case "heart":
      return base([1, 1], { cheek: 1, face: ["heart", "heart"] });
    case "star":
      return base([1, 1], { widen: 1.1, cheek: 0.3, face: ["star", "star"] });
    case "angry":
      return base([0.72, 0.72], { squint: 0.3, face: ["angry", "angry"] });
    case "sad":
      return base([0.8, 0.8], { face: ["sad", "sad"] });
    case "cross":
      return base([0.12, 0.12], { face: ["squeeze", "squeeze"] });
    case "dizzy":
      return base([0.9, 0.9], { face: ["spiral", "spiral"] });
    case "wink":
      return base([1, 0.08], { cheek: 0.5, face: ["open", "glad"] });
    case "closed":
      return base([0.1, 0.1], { face: ["closed", "closed"] });
    case "surprised":
      return base([1, 1], { widen: 1.12, face: ["wide", "wide"] });
    case "focus":
      return base([0.62, 0.62], { face: ["half", "half"] });
    case "curious":
      return base([1, 0.78], { widen: 1.04 });
    default:
      if (pose.writing) return base([0.55, 0.55], { face: ["half", "half"] });
      if (working) return base([0.9, 0.9], { face: ["half", "half"] });
      // A glance aside: the eyes' insides slide over while their rings stay, as a painted eye swaps its picture.
      if (Math.abs(pose.look?.[0] ?? 0) > 0.05) {
        const side = (pose.look?.[0] ?? 0) < 0 ? "left" : "right";
        return base([1, 1], { cheek: 0.3, face: [side, side] });
      }
      return base([1, 1], { cheek: 0.3 });
  }
}

/** The satellite on the painted ring: an ellipse a little wider than the body, tilted like the paintings' rings. */
const RING = { rx: 0.66, ry: 0.17, tilt: -0.2 };

function drawSatellite(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  sat: { angle?: number; color: string; ping?: number },
  front: boolean,
) {
  const a = sat.angle ?? -0.75;
  const behind = Math.sin(a) < 0;
  if (behind === front) return;
  const ox = RING.rx * s * Math.cos(a);
  const oy = RING.ry * s * Math.sin(a);
  const x = cx + ox * Math.cos(RING.tilt) - oy * Math.sin(RING.tilt);
  const y = cy + ox * Math.sin(RING.tilt) + oy * Math.cos(RING.tilt);
  const r = Math.max(1.4, s * 0.055);
  // The paintings glow on any page: a satellite inked dark for a light page reads as a stain on them, so it lights up.
  const color = luminance(sat.color) < 0.3 ? "#e8f1ff" : sat.color;
  ctx.save();
  if (sat.ping !== undefined) {
    ctx.globalAlpha = 1 - sat.ping;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, s * 0.02);
    ctx.beginPath();
    ctx.arc(x, y, r * (1 + sat.ping * 2.4), 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  ctx.shadowColor = color;
  ctx.shadowBlur = r * 2.5;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

const now = () => (typeof performance === "object" ? performance.now() : Date.now()) / 1000;

function sparkle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = r;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.fill();
  ctx.restore();
}

function heart(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, alpha: number) {
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.fillStyle = "#ff5c8a";
  ctx.shadowColor = "#ff5c8a";
  ctx.shadowBlur = r;
  ctx.beginPath();
  ctx.moveTo(x, y + r * 0.9);
  ctx.bezierCurveTo(x - r * 1.4, y, x - r * 0.7, y - r, x, y - r * 0.35);
  ctx.bezierCurveTo(x + r * 0.7, y - r, x + r * 1.4, y, x, y + r * 0.9);
  ctx.fill();
  ctx.restore();
}

export interface PaintedOptions {
  color?: string;
  pose?: Pose;
  sleeping?: boolean;
  /** At work (thinking or writing): serious, the eyes level. */
  working?: boolean;
  satellite?: { angle?: number; color: string; ping?: number };
  after?: (ctx: CanvasRenderingContext2D, s: number, frame: BodyFrame) => void;
  size?: PaintedSize;
}

/**
 * Draws a painted Orbi on the drawn planet's square (x, y, side `s`): its sphere fills the body's circle, its ring
 * reaches past it, its eyes are open, shut, squinting or turned as `pose` says, and it breathes with the pose's squash.
 * Returns false while the pictures load: the caller draws the planet meanwhile.
 */
export function drawPainted(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  o: PaintedOptions,
): boolean {
  const name = orbiOf(o.color);
  // Past about 200 device pixels the large set keeps it sharp.
  const sprites = paintedSprites(name, o.size ?? (s > 200 ? "l" : "s")) ?? paintedSprites(name, "s");
  if (!sprites) return false;
  const m = ORBI_META[name];
  const pose = o.pose ?? {};
  const frame = bodyFrame(pose);
  // The sphere fills 90% of the body's circle: the face reads at every size and the ring stays inside the canvas.
  const w = (s * 0.9) / (2 * m.sphere[2]);
  const h = w * m.ar;
  const cx = x + s / 2;
  const cy = y + s / 2;
  // x, width and the sphere's radius are fractions of the painting's width; y and height of its height.
  const left = cx - m.sphere[0] * w;
  const top = cy - m.sphere[1] * h;
  ctx.save();
  ctx.translate(cx, y + s);
  ctx.scale(frame.sx, frame.sy);
  ctx.translate(-cx, -(y + s));
  if (o.satellite) drawSatellite(ctx, cx, cy, s, o.satellite, false);
  // Amber has no painting of its own: Nova's, turned to gold.
  const gold = o.color === "amber" && "filter" in ctx;
  if (gold) ctx.filter = "hue-rotate(38deg) saturate(1.15)";
  ctx.drawImage(sprites.body, left, top, w, h);
  const { lid, squint, widen, cheek, face } = eyeLids(pose, o.sleeping === true, o.working === true);
  const [tx, ty] = pose.turn ?? [0, 0];
  const [lx, ly] = pose.look ?? [0, 0];
  const dx = (tx * 0.03 + lx * 0.25) * s;
  const dy = (ty * 0.02 + ly * 0.2) * s;
  m.eyes.forEach((e, i) => {
    const img = sprites.eyes[i as 0 | 1];
    // A face from the sheet is drawn at the eye's own size: its shape already says how wide or narrow it is.
    const cellOf = face && sprites.faces ? EYE_FACES.indexOf(face[i as 0 | 1]) : -1;
    const ew = e[2] * w * (cellOf > 0 ? 1 : widen);
    const eh = e[3] * h * (cellOf > 0 ? 1 : widen);
    const ex = left + (e[0] + e[2] / 2) * w + dx;
    // The lid closes toward a point a little under the eye's middle, as on the site.
    const ey = top + (e[1] + e[3] * 0.55) * h + dy - squint * 0.012 * s;
    const open = lid[i] ?? 1;
    ctx.save();
    ctx.translate(ex, ey);
    // Dizzy: the eyes roll round; angry: the inner corners drop (each eye's clip tilts toward the nose).
    if (pose.expression === "dizzy") ctx.rotate(now() * (i ? -5 : 5));
    // A reaction: the painting's own digital eye in that face's shape (its cell of the sheet), in the eye's place.
    if (cellOf > 0 && sprites.faces) {
      const [cw, ch] = sprites.faces.cells[i as 0 | 1];
      // The spiral turns about the eye's middle; the rest sit where the eye sits.
      const oy = pose.expression === "dizzy" ? -eh / 2 : -eh * 0.55;
      ctx.drawImage(sprites.faces.sheets[i as 0 | 1], cellOf * cw, 0, cw, ch, -ew / 2, oy, ew, eh);
      ctx.restore();
      return;
    }
    ctx.scale(1, open);
    if (cheek > 0 && pose.expression !== "dizzy") {
      // A smiling cheek: the eye's lower edge rises in a curve, the eye reads glad.
      const top = -eh * 0.55;
      const lowEdge = eh * 0.45 - eh * cheek * 0.62;
      ctx.beginPath();
      ctx.moveTo(-ew / 2, top - eh);
      ctx.lineTo(ew / 2, top - eh);
      ctx.lineTo(ew / 2, lowEdge + eh * 0.18);
      ctx.quadraticCurveTo(0, lowEdge - eh * 0.34, -ew / 2, lowEdge + eh * 0.18);
      ctx.closePath();
      ctx.clip();
    }
    if (squint > 0) {
      ctx.beginPath();
      if (pose.expression === "angry") {
        const inner = i === 0 ? 1 : -1;
        ctx.moveTo(-ew / 2, -eh * 0.55 + eh * squint * (inner > 0 ? 0.2 : 1.6));
        ctx.lineTo(ew / 2, -eh * 0.55 + eh * squint * (inner > 0 ? 1.6 : 0.2));
        ctx.lineTo(ew / 2, eh);
        ctx.lineTo(-ew / 2, eh);
        ctx.closePath();
      } else ctx.rect(-ew / 2, -eh * 0.55 + eh * squint, ew, eh);
      ctx.clip();
    }
    ctx.drawImage(img, -ew / 2, -eh * 0.55, ew, eh);
    ctx.restore();
    // Star-struck without its sheet: a four-point glint lights in each eye.
    if (pose.expression === "star" && cellOf < 0) sparkle(ctx, ex + ew * 0.12, ey - eh * 0.12, ew * 0.32, "#ffffff");
  });
  if (gold) ctx.filter = "none";

  // Love: two small hearts rise over the head.
  if (pose.expression === "heart") {
    const k = (now() * 0.9) % 1;
    heart(ctx, cx + s * 0.32, cy - s * (0.42 + k * 0.18), s * 0.11, 1 - k);
    heart(ctx, cx + s * 0.12, cy - s * (0.5 + ((k + 0.5) % 1) * 0.18), s * 0.08, 1 - ((k + 0.5) % 1));
  }
  if (o.satellite) drawSatellite(ctx, cx, cy, s, o.satellite, true);
  if (o.after) {
    ctx.save();
    ctx.translate(x, y);
    o.after(ctx, s, frame);
    ctx.restore();
  }
  ctx.restore();
  return true;
}
