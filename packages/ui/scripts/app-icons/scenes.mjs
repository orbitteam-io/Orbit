/**
 * The app icons a person can pick (ADR 0179). Each shipped icon is a 1024 scene of the Orbit mark (the planet, its
 * ring and its satellite), in light and dark, plus its favicon drawn at 16 and 32 px with a heavier ring (a 1024
 * drawing scaled down thins out there). Layers: `mask`/`color` (see raster.mjs), `bg` for what Android puts on the
 * icon's back layer, and `part` ("agent", "ring", "satellite", "eyes", "moon", "accessory") for the one-color icon.
 *
 * The mark itself is the lit Orbit mark (the Google Play icon's): pictures drawn by packages/ui/scripts/lit-mark from
 * lit-mark.html, the night sky behind it and the mark on nothing (app-icons/lit/), placed by `litMark`. The flat
 * shapes of `orbit` stay under it, unseen, as the one-color icon's parts.
 *
 * Besides those, the icons a person makes on their phone (`madeScene`): a sky, a color and either a face or an
 * accessory, every combination drawn when the phone app is built.
 */

import { readFileSync } from "node:fs";
import {
  ACCESSORIES,
  AGENT_GRADIENTS,
  accessoryAt,
  bodyTones,
  EYE_STYLES,
  eyeShapes,
  inBody,
  toneAt,
} from "../../src/agent/engine.js";
import { picture, readPng } from "./raster.mjs";

/** The ids, in the order the pickers show them; the first is the icon the apps ship with. */
export const APP_ICON_IDS = ["night", "moon", "sky", "peekNight", "peekSky"];
/** The icon the phone ships with (packages/client's `PHONE_APP_ICON`); the web and desktop ship the first. */
export const PHONE_APP_ICON_ID = "peekNight";

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
const by = (x, y) => BAYER[(x & 3) + (y & 3) * 4];
const pick = (list, i) => list[Math.max(0, Math.min(list.length - 1, i))];

const NIGHT = ["#03101f", "#061a31", "#0a2645", "#0f345c"];
const DAY = ["#4693e8", "#8cc3ff", "#c6e1ff", "#e8f2ff"];
const WHITE = "#ffffff";

/* ---------- Layers in the 1024 scene ---------- */

const always = () => true;
function grid(cols, colorAt) {
  const c = 1024 / cols;
  return { bg: true, mask: always, color: (x, y) => colorAt(Math.floor(x / c), Math.floor(y / c), cols) };
}
function cells(cols, list, extra = {}) {
  const c = 1024 / cols;
  const at = new Map(list.map(([i, j, col]) => [i * 4096 + j, col]));
  const color = (x, y) => at.get(Math.floor(x / c) * 4096 + Math.floor(y / c));
  return { bg: true, mask: (x, y) => color(x, y) !== undefined, color, ...extra };
}
/** Pixel art from rows of "X". */
function shape(cols, rows, ox, oy, col) {
  const list = [];
  for (const [j, row] of rows.entries())
    for (const [i, ch] of [...row].entries()) if (ch === "X") list.push([ox + i, oy + j, col]);
  return cells(cols, list);
}
export function inRound(x, y, x0, y0, w, h, r) {
  if (x < x0 || y < y0 || x > x0 + w || y > y0 + h) return false;
  const cx = Math.min(Math.max(x, x0 + r), x0 + w - r);
  const cy = Math.min(Math.max(y, y0 + r), y0 + h - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}
/** A line of `width` through `points`, its ends and corners round (the canvas's round caps and joins). */
function stroke(points, width) {
  const r = width / 2;
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const box = [Math.min(...xs) - r, Math.min(...ys) - r, Math.max(...xs) + r, Math.max(...ys) + r];
  return (X, Y) => {
    if (X < box[0] || Y < box[1] || X > box[2] || Y > box[3]) return false;
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1];
      const [bx, by_] = points[i];
      const dx = bx - ax;
      const dy = by_ - ay;
      const len = dx * dx + dy * dy;
      const k = len ? Math.max(0, Math.min(1, ((X - ax) * dx + (Y - ay) * dy) / len)) : 0;
      if ((X - ax - k * dx) ** 2 + (Y - ay - k * dy) ** 2 <= r * r) return true;
    }
    return false;
  };
}
/** The inside of a closed outline. */
function polygon(points) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  return (X, Y) => {
    if (X < box[0] || Y < box[1] || X > box[2] || Y > box[3]) return false;
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [xi, yi] = points[i];
      const [xj, yj] = points[j];
      if (yi > Y !== yj > Y && X < ((xj - xi) * (Y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
}
const CURVE = 24;
/** Points along an ellipse's arc, from angle `a0` to `a1` (y down, as a canvas). */
const arc = (cx, cy, rx, ry, a0, a1) =>
  Array.from({ length: CURVE + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / CURVE;
    return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry];
  });
const cubic = ([x0, y0], [x1, y1], [x2, y2], [x3, y3]) =>
  Array.from({ length: CURVE + 1 }, (_, i) => {
    const t = i / CURVE;
    const u = 1 - t;
    return [
      u ** 3 * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t ** 3 * x3,
      u ** 3 * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y3,
    ];
  });
const quad = ([x0, y0], [x1, y1], [x2, y2]) =>
  Array.from({ length: CURVE + 1 }, (_, i) => {
    const t = i / CURVE;
    const u = 1 - t;
    return [u * u * x0 + 2 * u * t * x1 + t * t * x2, u * u * y0 + 2 * u * t * y1 + t * t * y2];
  });
/**
 * One eye's shape, as the engine's `drawEyes` draws each kind on a canvas: `e` is its box in the scene's units and
 * `s` the body's side (the line's width follows it).
 */
function eyeMask(e, s) {
  const { x: ex, y: ey, w, h } = e;
  const cx = ex + w / 2;
  const cy = ey + h / 2;
  const lw = Math.max(1.4, s * 0.055);
  switch (e.kind) {
    case "arc":
      return stroke(arc(cx, ey + h, Math.max(0.5, w / 2 - lw / 2), h, Math.PI, 2 * Math.PI), lw);
    case "cup":
      return stroke(arc(cx, ey, Math.max(0.5, w / 2 - lw / 2), h, 0, Math.PI), lw);
    case "lid":
      return (X, Y) => Y >= ey && ((X - cx) / (w / 2)) ** 2 + ((Y - ey) / h) ** 2 <= 1;
    case "heart": {
      const tip = [cx, ey + h];
      const dip = [cx, ey + h * 0.3];
      return polygon([
        ...cubic(tip, [ex - w * 0.1, ey + h * 0.55], [ex, ey - h * 0.1], dip),
        ...cubic(dip, [ex + w, ey - h * 0.1], [ex + w * 1.1, ey + h * 0.55], tip),
      ]);
    }
    case "star": {
      const r = Math.min(w, h) / 2;
      return polygon(
        Array.from({ length: 8 }, (_, i) => {
          const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
          const rr = i % 2 ? r * 0.32 : r;
          return [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr];
        }),
      );
    }
    case "cross": {
      const a = stroke(
        [
          [ex + lw / 2, ey + lw / 2],
          [ex + w - lw / 2, ey + h - lw / 2],
        ],
        lw,
      );
      const b = stroke(
        [
          [ex + w - lw / 2, ey + lw / 2],
          [ex + lw / 2, ey + h - lw / 2],
        ],
        lw,
      );
      return (X, Y) => a(X, Y) || b(X, Y);
    }
    case "ring":
      return stroke(arc(cx, cy, Math.max(0.5, w / 2 - lw / 2), Math.max(0.5, h / 2 - lw / 2), 0, 2 * Math.PI), lw);
    case "slant": {
      const inner = e.side === 0 ? ex + w : ex;
      const outer = e.side === 0 ? ex : ex + w;
      return polygon([
        [outer, ey],
        [inner, ey + h * 0.38],
        ...quad([inner, ey + h - w / 2], [inner, ey + h], [cx, ey + h]),
        ...quad([cx, ey + h], [outer, ey + h], [outer, ey + h - w / 2]),
      ]);
    }
    default:
      return (X, Y) => inRound(X, Y, ex, ey, w, h, Math.min(w, h) / 2);
  }
}
/** A layer turned `deg` clockwise around `about`, a point of the scene. */
function turned(layer, { deg, about: [ax, ay] }) {
  const cos = Math.cos((deg * Math.PI) / 180);
  const sin = Math.sin((deg * Math.PI) / 180);
  const back = (f) => (X, Y) => f(ax + (X - ax) * cos + (Y - ay) * sin, ay - (X - ax) * sin + (Y - ay) * cos);
  return { ...layer, mask: back(layer.mask), color: back(layer.color) };
}
/**
 * The agent: its body (the engine's shape, dithered in `tones` or one `solid` color) and its white eyes, both leaning
 * with `turn`.
 */
function agent({ x, y, s, n, tones, solid, style = "round", pose = {}, turn }) {
  const c = s / n;
  const eyes = eyeShapes(style, pose).map((e) =>
    eyeMask({ ...e, x: x + e.x * s, y: y + e.y * s, w: e.w * s, h: e.h * s }, s),
  );
  const layers = [
    {
      part: "agent",
      mask: (X, Y) => inBody((X - x) / s, (Y - y) / s),
      color: solid ? () => solid : (X, Y) => tones[toneAt(Math.floor((X - x) / c), Math.floor((Y - y) / c), n)],
    },
    {
      part: "eyes",
      mask: (X, Y) => eyes.some((eye) => eye(X, Y)),
      color: () => WHITE,
    },
  ];
  return turn ? layers.map((l) => turned(l, turn)) : layers;
}

function nightAt(halo) {
  return (i, j, cols) => {
    const u = (i + 0.5) / cols;
    const v = (j + 0.5) / cols;
    let val = 0.18 + 0.28 * v;
    if (halo) val += 2.4 * Math.max(0, 1 - Math.hypot(u - 0.5, v - 0.47) / 0.6) ** 1.6;
    return pick(NIGHT, Math.floor(val + by(i, j)));
  };
}
const dayAt = (i, j, cols) => pick(DAY, Math.floor(((j + 0.5) / cols) * 2.7 + by(i, j)));

/** The agent on the 32-cell grid: cells 7..24 × 6..23, one dither cell = one cell of the sky. */
const AG = { x: 224, y: 192, s: 576, n: 18 };
/**
 * Big, leaning in from the bottom right corner and looking up: 30 cells a side, turned around the middle of its eyes,
 * so its cells lean with it and no longer sit on the sky's.
 */
const PEEK = { x: 170, y: 202, s: 960, n: 30, pose: { look: [-0.035, -0.045] }, turn: { deg: -18, about: [650, 600] } };

const STARS = [
  [4, 4, "#c6e1ff"],
  [27, 5, "#8cc3ff"],
  [16, 2, "#4693e8"],
  [3, 18, "#4693e8"],
  [28, 25, "#c6e1ff"],
  [9, 28, "#8cc3ff"],
  [22, 28, "#4693e8"],
];
/** The stars around the leaning agent: over it and down its left side. */
const STARS_PEEK = [
  [4, 3, "#c6e1ff"],
  [24, 1, "#8cc3ff"],
  [16, 2, "#4693e8"],
  [9, 6, "#4693e8"],
  [2, 15, "#c6e1ff"],
  [4, 25, "#8cc3ff"],
];
const CLOUD_A = ["..XX...", ".XXXXX.", "XXXXXXX"];
const CLOUD_B = [".XXX.", "XXXXX"];
/** What is behind the leaning agent: the night's stars or the day's clouds, clear of it. */
const PEEK_BACK = {
  night: () => [grid(32, nightAt(false)), cells(32, STARS_PEEK)],
  sky: () => [grid(32, dayAt), shape(32, CLOUD_A, 3, 2, WHITE), shape(32, CLOUD_B, 17, 1, WHITE)],
};

/* ---------- The Orbit mark ---------- */

const BONE = "#f4f1ea";
const INK = "#1b1917";
const SIGNAL = "#e5322d";
const PAPER = ["#f7f4ee", "#e6e0d4"];
const TILT = (22 * Math.PI) / 180;

/**
 * The Orbit mark (packages/ui's `LogoMark`, on its 120 grid) in a box of side `s` at (x, y): the planet, its tapered
 * ring passing behind and in front of it, and the satellite on the ring. `bold` thickens the ring and the satellite
 * for the smallest sizes; `flip` mirrors the mark, its satellite up on the left. Parts for the one-color icon:
 * "agent" (the planet), "ring" and "satellite".
 */
function orbit({ x, y, s, planet, ring = SIGNAL, bold = 1, flip = false }) {
  const cos = Math.cos(TILT);
  const sin = Math.sin(TILT);
  /** A point of the scene on the ring's own grid: the 120 box, turned back by the ring's tilt. */
  const local = (X, Y) => {
    let dx = ((X - x) / s) * 120 - 60;
    const dy = ((Y - y) / s) * 120 - 60;
    if (flip) dx = -dx;
    return [dx * cos - dy * sin, dx * sin + dy * cos];
  };
  const inner = { rx: 54 - 5 * bold, ry: 17 - 4.5 * bold, cy: -1.5 * bold };
  const sat = 7.5 * (bold > 1 ? 1.25 : 1);
  const gap = sat + 4;
  const ringAt = (lx, ly, grow = 0) =>
    (lx / (54 + grow)) ** 2 + (ly / (17 + grow)) ** 2 <= 1 &&
    (lx / (inner.rx - grow)) ** 2 + ((ly - inner.cy) / (inner.ry - grow)) ** 2 > 1;
  const clear = (lx, ly) => (lx - 54) ** 2 + ly ** 2 > gap * gap;
  const half = (front) => ({
    part: "ring",
    mask: (X, Y) => {
      const [lx, ly] = local(X, Y);
      return ly >= 0 === front && ringAt(lx, ly) && clear(lx, ly);
    },
    color: () => ring,
  });
  return [
    half(false),
    {
      part: "agent",
      mask: (X, Y) => {
        const dx = ((X - x) / s) * 120 - 60;
        const dy = ((Y - y) / s) * 120 - 60;
        if (dx * dx + dy * dy > 29 * 29) return false;
        // The planet gives way around the ring in front of it.
        const [lx, ly] = local(X, Y);
        return !(ly >= 0 && ringAt(lx, ly, 2.5));
      },
      color: () => planet,
    },
    half(true),
    {
      part: "satellite",
      mask: (X, Y) => {
        const [lx, ly] = local(X, Y);
        return (lx - 54) ** 2 + ly ** 2 <= sat * sat;
      },
      color: () => ring,
    },
  ];
}

const hex2 = (v) =>
  Math.round(Math.max(0, Math.min(255, v)))
    .toString(16)
    .padStart(2, "0");
/** A color between two, `k` of the way (0..1). */
function mix(a, b, k) {
  const pa = [1, 3, 5].map((i) => Number.parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => Number.parseInt(b.slice(i, i + 2), 16));
  return `#${pa.map((v, i) => hex2(v + (pb[i] - v) * k)).join("")}`;
}
/** A soft light around (cx, cy), fading over `r`: the icons' backs, in two tones. */
const glow = ([deep, lit], cx, cy, r) => ({
  bg: true,
  mask: always,
  color: (X, Y) => mix(lit, deep, Math.min(1, Math.hypot(X - cx, Y - cy) / r) ** 1.4),
});
/** Round stars: [x, y, radius, color] in the scene's units. */
const dots = (list) => ({
  bg: true,
  mask: (X, Y) => list.some(([sx, sy, r]) => (X - sx) ** 2 + (Y - sy) ** 2 <= r * r),
  color: (X, Y) => (list.find(([sx, sy, r]) => (X - sx) ** 2 + (Y - sy) ** 2 <= r * r + 1) ?? list[0])[3],
});
/** A crescent in the scene's units: inside one circle and outside another. */
const sliver = ([cx, cy, r], [cx2, cy2, r2], color) => ({
  part: "moon",
  mask: (X, Y) => (X - cx) ** 2 + (Y - cy) ** 2 <= r * r && (X - cx2) ** 2 + (Y - cy2) ** 2 > r2 * r2,
  color: () => color,
});

const FAR = "#6f6a61";
const NEAR = "#bdb7ab";
const ORBIT_STARS = [
  [150, 170, 7, NEAR],
  [300, 96, 5, FAR],
  [120, 560, 5, FAR],
  [240, 860, 7, NEAR],
  [620, 930, 5, FAR],
  [900, 800, 6, NEAR],
  [930, 500, 5, FAR],
  [560, 110, 5, FAR],
];
const ORBIT_STARS_PEEK = [
  [130, 130, 7, NEAR],
  [420, 90, 5, FAR],
  [760, 140, 6, NEAR],
  [930, 330, 5, FAR],
  [90, 420, 5, FAR],
  [300, 300, 5, FAR],
];
const PAPER_DOTS = ORBIT_STARS.map(([sx, sy, r]) => [sx, sy, r, "#cfc8ba"]);
const PAPER_DOTS_PEEK = ORBIT_STARS_PEEK.map(([sx, sy, r]) => [sx, sy, r, "#cfc8ba"]);

/* ---------- The lit mark ---------- */

/** The favicons' tile at night: the lit sky's deep blue. */
const LIT_TILE = "#110d1c";

const LIT = (name) => readPng(readFileSync(new URL(`./lit/${name}.png`, import.meta.url)));
let lit;
/** The lit pictures, read once, on first use. */
const litPictures = () => {
  lit ??= { sky: LIT("sky"), mark: LIT("mark") };
  return lit;
};
/** The lit night sky, the 1024 scene's own (the Google Play icon's back). */
const litSky = () => picture(litPictures().sky, (X, Y) => [X, Y], { bg: true });
/**
 * The lit mark with its planet's middle at (cx, cy) and radius r in the scene's units (`flip` mirrors it), over the
 * flat mark's parts at the same place, unseen, for the one-color icon. In its picture the planet is at (500, 530) r 205.
 */
function litMark({ cx, cy, r, flip = false }, planet = BONE) {
  const k = 205 / r;
  const shown = picture(litPictures().mark, (X, Y) => [500 + (flip ? cx - X : X - cx) * k, 530 + (Y - cy) * k]);
  const s = (r * 120) / 29;
  const parts = orbit({ x: cx - s / 2, y: cy - s / 2, s, planet, flip }).map((l) => ({ ...l, alpha: () => 0 }));
  return [shown, ...parts];
}

/** The mark in the middle of the icon: where the Google Play icon has it. */
const MARK = { cx: 500, cy: 530, r: 205 };
/** Smaller and lower on the left, so the moon fits over its right. */
const MARK_MOON = { cx: 436, cy: 590, r: 164 };
/** Big, coming in from the bottom right corner, its ring across the icon and its satellite up on the left. */
const MARK_PEEK = { cx: 770, cy: 860, r: 362, flip: true };
const ORBIT_MOON = [
  [800, 220, 96],
  [846, 186, 82],
];

/* ---------- Favicons, in pixels ---------- */

const tile = (N, r, color) => ({
  mask: (x, y) => inRound(x, y, 0, 0, N, N, r),
  color: typeof color === "function" ? color : () => color,
});
const clipped = (N, r, layer) => ({ ...layer, mask: (x, y) => inRound(x, y, 0, 0, N, N, r) && layer.mask(x, y) });
/** The lit mark on a rounded tile of N pixels, as large as the tile lets it be (drawn larger and scaled down). */
const favicon = (N, back, planet, { peek = false } = {}) => {
  const r = N === 32 ? 7 : 3.5;
  const at = peek
    ? { cx: N * 0.6, cy: N * 0.72, r: N * 0.36, flip: true }
    : { cx: N * 0.48, cy: N * 0.52, r: N * 0.23 };
  return [tile(N, r, back), ...litMark(at, planet).map((l) => clipped(N, r, l))];
};

/* ---------- The icons ---------- */

export const SCENES = {
  /** Night: the mark in bone on warm graphite, a soft light behind the planet, loose stars. */
  night: {
    light: () => [litSky(), ...litMark(MARK)],
    dark: () => [litSky(), ...litMark(MARK)],
    favicon: (N) => favicon(N, LIT_TILE, BONE),
  },
  /** Moon: a crescent in the corner, the mark smaller under it. */
  moon: {
    light: () => [litSky(), sliver(ORBIT_MOON[0], ORBIT_MOON[1], BONE), ...litMark(MARK_MOON)],
    dark: () => [litSky(), sliver(ORBIT_MOON[0], ORBIT_MOON[1], NEAR), ...litMark(MARK_MOON)],
    favicon: (N) => [
      ...favicon(N, LIT_TILE, BONE),
      ...(N === 32 ? [sliver([26, 6, 3.4], [27.6, 4.8, 2.9], BONE)] : []),
    ],
  },
  /** Day: the mark in ink on warm paper; at night, the night. */
  sky: {
    light: () => [glow(PAPER, 512, 500, 680), dots(PAPER_DOTS), ...litMark(MARK, INK)],
    dark: () => [litSky(), ...litMark(MARK)],
    favicon: (N) => favicon(N, PAPER[0], INK),
  },
  /** Rising at night: the planet big, coming in from the bottom right corner under the night's stars. */
  peekNight: {
    light: () => [litSky(), ...litMark(MARK_PEEK)],
    dark: () => [litSky(), ...litMark(MARK_PEEK)],
    favicon: (N) => favicon(N, LIT_TILE, BONE, { peek: true }),
  },
  /** Rising by day: the same, in ink on paper. */
  peekSky: {
    light: () => [glow(PAPER, 700, 760, 900), dots(PAPER_DOTS_PEEK), ...litMark(MARK_PEEK, INK)],
    dark: () => [litSky(), ...litMark(MARK_PEEK)],
    favicon: (N) => favicon(N, PAPER[0], INK, { peek: true }),
  },
};

/* ---------- The icons a person makes on their phone ---------- */

/** What a made icon is made of. The phone's plugin and the apps' list name the same (tests keep them equal). */
export const MADE_SKIES = ["night", "sky"];
export const MADE_COLORS = Object.keys(AGENT_GRADIENTS);
/** The eye styles, then the expressions that hold as a still picture. */
export const MADE_FACES = ["round", "dots", "wide", "happy", "sleepy", "wink", "heart", "star", "surprised", "angry"];
export const MADE_ACCESSORIES = Object.keys(ACCESSORIES);
/** A face or an accessory, never both: a build carries every combination, and both together would be 1,920 icons. */
export const MADE_LOOKS = [...MADE_FACES, ...MADE_ACCESSORIES];
/** Facing, as the shipped icon, or leaning in from the corner as the Peeking ones (a face only: nothing it wears fits). */
export const MADE_POSES = ["front", "peek"];
export const madeId = ({ sky, color, look, pose }) => `made-${sky}-${color}-${look}${pose === "peek" ? "-peek" : ""}`;
export const madeIcons = () =>
  MADE_POSES.flatMap((pose) =>
    MADE_SKIES.flatMap((sky) =>
      MADE_COLORS.flatMap((color) =>
        (pose === "peek" ? MADE_FACES : MADE_LOOKS).map((look) => ({ sky, color, look, pose })),
      ),
    ),
  );

/** Wearing something, the agent is smaller and lower so it fits: cells 8..23 × 13..28 (as the web draws it). */
const AG_WEARING = { x: 256, y: 416, s: 512, n: 16 };

/** An accessory in the body's 16 units (the engine's shapes), its beacon's light at rest. */
function accessory({ x, y, s }, name) {
  const u = s / 16;
  const color = (X, Y) => accessoryAt(name, (X - x) / u, (Y - y) / u);
  return { part: "accessory", mask: (X, Y) => color(X, Y) !== undefined, color };
}

/**
 * A made icon's 1024 scene: the Night's sky or the day's, and the agent in its color with its face or accessory,
 * or leaning in with its face as the Peeking icons' agent.
 */
export function madeScene({ sky, color, look, pose = "front" }) {
  const wears = Object.hasOwn(ACCESSORIES, look);
  const face = wears ? "round" : look;
  if (pose === "peek") {
    const leaning = EYE_STYLES[face] ? { style: face } : { pose: { ...PEEK.pose, expression: face } };
    return [...PEEK_BACK[sky](), ...agent({ ...PEEK, tones: bodyTones(color), ...leaning })];
  }
  const eyes = EYE_STYLES[face] ? { style: face } : { pose: { expression: face } };
  const at = wears ? AG_WEARING : AG;
  const back =
    sky === "night"
      ? [grid(32, nightAt(true)), cells(32, STARS)]
      : [grid(32, dayAt), shape(32, CLOUD_A, 3, 2, WHITE), shape(32, CLOUD_B, 26, 12, WHITE)];
  return [...back, ...agent({ ...at, tones: bodyTones(color), ...eyes }), ...(wears ? [accessory(at, look)] : [])];
}

/* ---------- The same scene for each place ---------- */

/** Android's back layer: what is drawn behind the agent. */
export const backLayers = (layers) => layers.filter((l) => l.bg);
/** Android's front layer: the agent (and the moon), on nothing. */
export const frontLayers = (layers) => layers.filter((l) => !l.bg);
/** Android 13's one-color icon: the agent's shape (and the moon) with the eyes cut out. */
export const monoLayers = (layers) =>
  layers
    .filter((l) => l.part)
    .map((l) => (l.part === "eyes" ? { mask: l.mask, erase: true } : { mask: l.mask, color: () => WHITE }));

/** The scene cut to a rounded square (r in the scene's units): the browser's and Windows' icons. */
export const tiled = (layers, r = 225) =>
  layers.map((l) => ({ ...l, mask: (x, y) => inRound(x, y, 0, 0, 1024, 1024, r) && l.mask(x, y) }));

/** macOS's shape: a superellipse of 824 in the 1024 canvas (Apple's grid), with a soft shadow under it. */
const MAC = { at: 100, size: 824, n: 5 };
function squircleF(x, y, dy = 0) {
  const a = MAC.size / 2;
  const c = MAC.at + a;
  return (Math.abs((x - c) / a) ** MAC.n + Math.abs((y - c - dy) / a) ** MAC.n) ** (1 / MAC.n);
}
export function macLayers(layers) {
  const a = MAC.size / 2;
  const k = 1024 / MAC.size;
  const shadow = {
    mask: always,
    alpha: (x, y) => {
      const d = (squircleF(x, y, 10) - 1) * a;
      return d <= 0 ? 0.3 : 0.3 * Math.max(0, 1 - d / 26) ** 2;
    },
    color: () => "#000000",
  };
  const inside = (x, y) => squircleF(x, y) <= 1;
  const toScene = (f) => (x, y) => f((x - MAC.at) * k, (y - MAC.at) * k);
  return [
    shadow,
    ...layers.map((l) => ({
      ...l,
      mask: (x, y) => inside(x, y) && toScene(l.mask)(x, y),
      color: toScene(l.color),
      ...(l.alpha ? { alpha: toScene(l.alpha) } : {}),
    })),
  ];
}
