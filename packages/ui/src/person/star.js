/**
 * A person's portrait as a star (ADR 0166): the agents are planets, and the people they work for are the stars
 * they orbit. A star is a small recipe (its light, how it shines, eyes, mouth, cheeks, what it wears, its sky)
 * drawn smooth in the agents' style, with solid fills only, so the phone replays the same calls into Skia as it
 * does an agent. Plain JavaScript with types in star.d.ts, like the agent engine.
 *
 * Recipes travel as "2." and the values in `STAR_FIELDS` order. The first portraits ("1.", people drawn on a grid,
 * ./engine.js) still read: `starOfPerson` turns each into a star of its own, the same one every time.
 */
import { AGENT_GRADIENTS, drawEyes, eyeShapes, mixHex } from "../agent/engine.js";
import { cleanRecipe as cleanPerson, decodeRecipe as decodePerson } from "./engine.js";

const TAU = Math.PI * 2;

/** Each star's light: [core, body, rim]. */
export const STAR_LIGHTS = {
  sol: ["#fff6c2", "#ffc83d", "#e0820f"],
  ember: ["#ffdcb0", "#ff8a3d", "#c44a12"],
  giant: ["#ffc2b0", "#f0563d", "#9e2318"],
  rose: ["#ffd6e6", "#ff6fa3", "#c2336b"],
  gold: ["#fff0c2", "#f2b632", "#a8700c"],
  mint: ["#d9ffe9", "#4fd18b", "#1f8a52"],
  aqua: ["#d6fbff", "#3fc9d9", "#167f8f"],
  blue: ["#e3efff", "#6fa3ff", "#2f5fd6"],
  pulsar: ["#efdcff", "#a97cff", "#6a35c9"],
  nova: ["#ffffff", "#ffd1f0", "#d98ac9"],
  ice: ["#ffffff", "#cfe6ff", "#8fb2d9"],
  dwarf: ["#ffffff", "#e8ecf5", "#a3aec4"],
};

/** Every field and the values it takes, in the order a recipe's code writes them. */
export const STAR_FIELDS = {
  light: Object.keys(STAR_LIGHTS),
  shine: ["halo", "flares", "rays", "corona", "ring", "rings", "twin", "eclipse", "nebula", "comet", "sparkle", "none"],
  eyes: ["round", "dots", "wide", "happy", "sleepy", "wink", "stars", "hearts", "closed", "surprised"],
  mouth: ["smile", "grin", "open", "calm", "cat", "tongue", "none"],
  cheeks: ["soft", "strong", "freckles", "none"],
  extra: [
    "none",
    "crown",
    "glasses",
    "shades",
    "headphones",
    "bow",
    "cap",
    "beanie",
    "flower",
    "halo",
    "antenna",
    "party",
  ],
  bg: Object.keys(AGENT_GRADIENTS),
};

export const STAR_DEFAULT = {
  light: "sol",
  shine: "halo",
  eyes: "round",
  mouth: "smile",
  cheeks: "soft",
  extra: "none",
  bg: "sky",
};

/** A whole star recipe: unknown fields are dropped and unknown values fall back to the default. */
export function cleanStar(recipe) {
  const out = {};
  for (const [field, values] of Object.entries(STAR_FIELDS)) {
    const v = recipe?.[field];
    out[field] = values.includes(v) ? v : STAR_DEFAULT[field];
  }
  return out;
}

/** True for a star recipe (a person drawn on the grid has a `build`). */
export function isStar(recipe) {
  return !!recipe && typeof recipe === "object" && typeof recipe.light === "string";
}

export function encodeStar(recipe) {
  const r = cleanStar(recipe);
  return `2.${Object.keys(STAR_FIELDS)
    .map((field) => r[field])
    .join(".")}`;
}

/** A recipe's code → a star: "2." as is, a first portrait ("1.") as its own star; null for anything else. */
export function decodeStar(code) {
  if (typeof code !== "string") return null;
  if (code.startsWith("1.")) {
    const person = decodePerson(code);
    return person ? starOfPerson(person) : null;
  }
  if (!code.startsWith("2.")) return null;
  const values = code.slice(2).split(".");
  const fields = Object.keys(STAR_FIELDS);
  if (values.length < fields.length) return null;
  return cleanStar(Object.fromEntries(fields.map((field, i) => [field, values[i]])));
}

const hashOf = (text) => [...text].reduce((h, c) => Math.imul(h ^ (c.codePointAt(0) ?? 0), 16777619) >>> 0, 2166136261);

/**
 * A first portrait (a person on the grid) as a star: its sky, mood and glasses carried over, the rest picked from the
 * portrait itself, so each one becomes a star of its own and the same star every time.
 */
export function starOfPerson(person) {
  const p = cleanPerson(person);
  const h = hashOf(Object.values(p).join("."));
  const at = (list, shift) => list[(h >>> shift) % list.length];
  const mood = {
    smile: ["round", "smile"],
    grin: ["happy", "grin"],
    laugh: ["happy", "open"],
    calm: ["sleepy", "calm"],
    wink: ["wink", "smile"],
    wow: ["surprised", "open"],
  }[p.mood] ?? ["round", "smile"];
  const extra =
    p.glasses === "shades" || p.glasses === "tinted"
      ? "shades"
      : p.glasses !== "none"
        ? "glasses"
        : ({ crown: "crown", bow: "bow", headphones: "headphones", cap: "cap", beanie: "beanie", flower: "flower" }[
            p.extra
          ] ?? "none");
  return cleanStar({
    light: at(STAR_FIELDS.light, 0),
    shine: at(
      STAR_FIELDS.shine.filter((s) => s !== "none"),
      5,
    ),
    eyes: mood[0],
    mouth: mood[1],
    cheeks: p.mark === "freckles" ? "freckles" : p.blush === "none" ? "none" : p.blush,
    extra,
    bg: p.bg,
  });
}

/** A seeded random number source (mulberry32), for shuffles that can be repeated. */
function rng(seed) {
  let a = Math.floor(seed * 2 ** 32) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A random star ("Shuffle"): any light, shine and sky, mostly smiling, mostly with nothing on. */
export function randomStar(seed = Math.random()) {
  const rnd = rng(seed);
  const pick = (list, weights) => {
    if (!weights) return list[Math.floor(rnd() * list.length)];
    let t = rnd() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < list.length; i++) {
      t -= weights[i];
      if (t < 0) return list[i];
    }
    return list[0];
  };
  const F = STAR_FIELDS;
  return {
    light: pick(F.light),
    shine: pick(F.shine, [3, 2, 2, 2, 2, 1.5, 1.5, 1, 1.5, 1, 1.5, 0.5]),
    eyes: pick(F.eyes, [4, 2, 2, 3, 1.5, 1.5, 1, 1, 1, 0.8]),
    mouth: pick(F.mouth, [5, 4, 2, 1.5, 1.5, 1, 0.5]),
    cheeks: pick(F.cheeks, [4, 1.5, 1.5, 2]),
    extra: pick(F.extra, [8, 1, 1.2, 1, 1, 0.8, 0.8, 0.8, 0.8, 0.6, 0.6, 0.6]),
    bg: pick(F.bg),
  };
}

/** A swatch for the builder: a light's body color, a sky's lower color; null for fields without one. */
export function starSwatchOf(field, value) {
  if (field === "light") return STAR_LIGHTS[value]?.[1] ?? null;
  if (field === "bg") return (AGENT_GRADIENTS[value] ?? AGENT_GRADIENTS.sky)[1];
  return null;
}

/* ── drawing ── */

function disc(ctx, x, y, r) {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0.0001, r), Math.max(0.0001, r), 0, 0, TAU);
}

function oval(ctx, x, y, rx, ry, rot = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0.0001, rx), Math.max(0.0001, ry), rot, 0, TAU);
}

const rgba = (hex, a) => {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

/** The night behind the star: the sky's two colors deepened, in bands from top to bottom, and a few stars. */
function night(ctx, bg) {
  const [top, bottom] = AGENT_GRADIENTS[bg] ?? AGENT_GRADIENTS.sky;
  const hi = mixHex(top, "#0b1030", 0.5);
  const lo = mixHex(bottom, "#04050e", 0.62);
  const steps = 16;
  for (let i = 0; i < steps; i++) {
    ctx.fillStyle = mixHex(hi, lo, i / (steps - 1));
    ctx.fillRect(0, i / steps, 1, 1 / steps + 0.002);
  }
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  for (const [x, y, r] of [
    [0.12, 0.16, 0.008],
    [0.86, 0.12, 0.007],
    [0.78, 0.3, 0.005],
    [0.1, 0.68, 0.006],
    [0.9, 0.78, 0.007],
    [0.24, 0.9, 0.005],
    [0.62, 0.08, 0.005],
  ]) {
    disc(ctx, x, y, r);
    ctx.fill();
  }
}

/** The glow round the star: rings of light ever fainter outward. */
function glow(ctx, cx, cy, r, color, reach = 1.9, strength = 0.32) {
  const steps = 9;
  for (let i = steps; i >= 1; i--) {
    const k = i / steps;
    ctx.fillStyle = rgba(color, (strength * (1 - k) ** 1.4) / 1.4 + 0.012);
    disc(ctx, cx, cy, r * (1 + (reach - 1) * k));
    ctx.fill();
  }
}

/** A tilted ring's half (`front`: the half before the body). */
function ringHalf(ctx, cx, cy, rx, ry, color, width, front) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.25);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, front ? 0 : Math.PI, front ? Math.PI : TAU);
  ctx.stroke();
  ctx.restore();
}

function shineBehind(ctx, r, cx, cy, R, tones) {
  const [core, mid, rim] = tones;
  switch (r.shine) {
    case "flares":
      ctx.fillStyle = rgba(mid, 0.85);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU + 0.13;
        const far = R * (i % 2 ? 1.3 : 1.46);
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a - 0.13) * R * 0.94, cy + Math.sin(a - 0.13) * R * 0.94);
        ctx.quadraticCurveTo(
          cx + Math.cos(a) * far,
          cy + Math.sin(a) * far,
          cx + Math.cos(a + 0.13) * R * 0.94,
          cy + Math.sin(a + 0.13) * R * 0.94,
        );
        ctx.closePath();
        ctx.fill();
      }
      break;
    case "rays":
      ctx.strokeStyle = rgba(core, 0.8);
      ctx.lineWidth = R * 0.07;
      ctx.lineCap = "round";
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU + 0.39;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * R * 1.2, cy + Math.sin(a) * R * 1.2);
        ctx.lineTo(cx + Math.cos(a) * R * 1.55, cy + Math.sin(a) * R * 1.55);
        ctx.stroke();
      }
      break;
    case "corona":
      ctx.fillStyle = rgba(core, 0.5);
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * TAU;
        const far = R * (1.25 + (0.22 * ((i * 7) % 5)) / 4);
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a - 0.07) * R, cy + Math.sin(a - 0.07) * R);
        ctx.lineTo(cx + Math.cos(a) * far, cy + Math.sin(a) * far);
        ctx.lineTo(cx + Math.cos(a + 0.07) * R, cy + Math.sin(a + 0.07) * R);
        ctx.closePath();
        ctx.fill();
      }
      break;
    case "ring":
      ringHalf(ctx, cx, cy, R * 1.6, R * 0.4, mixHex(core, "#ffffff", 0.3), R * 0.08, false);
      break;
    case "rings":
      ringHalf(ctx, cx, cy, R * 1.55, R * 0.38, mixHex(core, "#ffffff", 0.3), R * 0.06, false);
      ringHalf(ctx, cx, cy, R * 1.85, R * 0.46, rgba(mid, 0.8), R * 0.04, false);
      break;
    case "nebula":
      ctx.fillStyle = rgba(mixHex(mid, "#ff7ad9", 0.4), 0.35);
      oval(ctx, cx - R * 0.5, cy + R * 0.2, R * 1.4, R * 0.55, -0.5);
      ctx.fill();
      ctx.fillStyle = rgba(mixHex(mid, "#5fd4ff", 0.5), 0.3);
      oval(ctx, cx + R * 0.6, cy - R * 0.3, R * 1.2, R * 0.45, -0.5);
      ctx.fill();
      break;
    case "comet":
      for (const [w, len, c] of [
        [0.95, 2.2, rgba(mid, 0.45)],
        [0.62, 1.9, rgba(core, 0.6)],
      ]) {
        const k = w * Math.SQRT1_2 * R;
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.moveTo(cx - k, cy - k);
        ctx.quadraticCurveTo(cx + len * 0.3 * R, cy - len * 0.7 * R, cx + len * 0.85 * R, cy - len * 0.85 * R);
        ctx.quadraticCurveTo(cx + len * 0.7 * R, cy - len * 0.3 * R, cx + k, cy + k);
        ctx.closePath();
        ctx.fill();
      }
      break;
    default:
  }
  void rim;
}

function shineFront(ctx, r, cx, cy, R, tones) {
  const [core, mid] = tones;
  switch (r.shine) {
    case "ring":
      ringHalf(ctx, cx, cy, R * 1.6, R * 0.4, mixHex(core, "#ffffff", 0.3), R * 0.08, true);
      break;
    case "rings":
      ringHalf(ctx, cx, cy, R * 1.55, R * 0.38, mixHex(core, "#ffffff", 0.3), R * 0.06, true);
      ringHalf(ctx, cx, cy, R * 1.85, R * 0.46, rgba(mid, 0.8), R * 0.04, true);
      break;
    case "twin": {
      const tx = cx + R * 1.3;
      const ty = cy - R * 0.95;
      glow(ctx, tx, ty, R * 0.24, mid, 1.8, 0.3);
      ctx.fillStyle = mid;
      disc(ctx, tx, ty, R * 0.24);
      ctx.fill();
      ctx.fillStyle = core;
      disc(ctx, tx - R * 0.05, ty - R * 0.05, R * 0.14);
      ctx.fill();
      break;
    }
    case "eclipse":
      ctx.fillStyle = "rgba(12,10,24,0.78)";
      disc(ctx, cx + R * 1.02, cy + R * 0.72, R * 0.36);
      ctx.fill();
      ctx.strokeStyle = rgba(core, 0.8);
      ctx.lineWidth = R * 0.03;
      ctx.beginPath();
      ctx.ellipse(cx + R * 1.02, cy + R * 0.72, R * 0.36, R * 0.36, 0, Math.PI * 0.9, Math.PI * 1.7);
      ctx.stroke();
      break;
    case "sparkle":
      ctx.fillStyle = "#ffffff";
      for (const [x, y, s] of [
        [-1.25, -0.85, 0.2],
        [1.3, -0.55, 0.15],
        [1.05, 1.05, 0.12],
      ]) {
        const px = cx + x * R;
        const py = cy + y * R;
        const k = s * R;
        ctx.beginPath();
        ctx.moveTo(px, py - k);
        ctx.quadraticCurveTo(px, py, px + k, py);
        ctx.quadraticCurveTo(px, py, px, py + k);
        ctx.quadraticCurveTo(px, py, px - k, py);
        ctx.quadraticCurveTo(px, py, px, py - k);
        ctx.fill();
      }
      break;
    default:
  }
}

/** The face's eyes as the agents draw them, plus a few of the stars' own. */
const EYE_POSES = {
  round: ["round", {}],
  dots: ["dots", {}],
  wide: ["wide", {}],
  happy: ["happy", {}],
  sleepy: ["sleepy", {}],
  wink: ["round", { expression: "wink" }],
  stars: ["round", { expression: "star" }],
  hearts: ["round", { expression: "heart" }],
  closed: ["round", { expression: "closed" }],
  surprised: ["round", { expression: "surprised" }],
};

const INK = "#1a1206";

function face(ctx, r, cx, cy, R, tones) {
  const [, , rim] = tones;
  const s = R * 2;
  const ox = cx - R;
  const oy = cy - R;
  const [style, pose] = EYE_POSES[r.eyes] ?? EYE_POSES.round;
  // The agents' eyes keep a minimum line in pixels: drawn in a space a thousand times finer, so it never shows here.
  ctx.save();
  ctx.scale(0.001, 0.001);
  drawEyes(ctx, ox * 1000, oy * 1000, s * 1000, eyeShapes(style, pose), INK);
  ctx.restore();
  // Cheeks.
  if (r.cheeks === "soft" || r.cheeks === "strong") {
    ctx.fillStyle = rgba(mixHex(rim, "#ff5c8a", 0.55), r.cheeks === "strong" ? 0.7 : 0.42);
    for (const sx of [0.24, 0.76]) {
      oval(ctx, ox + sx * s, oy + 0.62 * s, s * 0.075, s * 0.045);
      ctx.fill();
    }
  } else if (r.cheeks === "freckles") {
    ctx.fillStyle = rgba(rim, 0.75);
    for (const [x, y] of [
      [0.2, 0.6],
      [0.25, 0.65],
      [0.29, 0.59],
      [0.71, 0.59],
      [0.75, 0.65],
      [0.8, 0.6],
    ]) {
      disc(ctx, ox + x * s, oy + y * s, s * 0.012);
      ctx.fill();
    }
  }
  // Mouth.
  const my = oy + 0.64 * s;
  const w = s * 0.08;
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  ctx.lineWidth = s * 0.032;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  switch (r.mouth) {
    case "smile":
      ctx.beginPath();
      ctx.moveTo(cx - w, my);
      ctx.quadraticCurveTo(cx, my + w * 1.1, cx + w, my);
      ctx.stroke();
      break;
    case "grin":
    case "tongue":
      ctx.beginPath();
      ctx.moveTo(cx - w * 1.2, my - w * 0.15);
      ctx.quadraticCurveTo(cx, my + w * 1.6, cx + w * 1.2, my - w * 0.15);
      ctx.closePath();
      ctx.fillStyle = "#5c1220";
      ctx.fill();
      if (r.mouth === "tongue") {
        ctx.fillStyle = "#ff7f9a";
        oval(ctx, cx, my + w * 0.55, w * 0.5, w * 0.35);
        ctx.fill();
      } else {
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.moveTo(cx - w * 1.05, my);
        ctx.lineTo(cx + w * 1.05, my);
        ctx.lineTo(cx + w * 0.8, my + w * 0.3);
        ctx.lineTo(cx - w * 0.8, my + w * 0.3);
        ctx.closePath();
        ctx.fill();
      }
      break;
    case "open":
      ctx.fillStyle = "#5c1220";
      oval(ctx, cx, my + w * 0.2, w * 0.55, w * 0.7);
      ctx.fill();
      break;
    case "calm":
      ctx.beginPath();
      ctx.moveTo(cx - w * 0.7, my + w * 0.2);
      ctx.lineTo(cx + w * 0.7, my + w * 0.2);
      ctx.stroke();
      break;
    case "cat":
      ctx.beginPath();
      ctx.moveTo(cx - w * 1.1, my);
      ctx.quadraticCurveTo(cx - w * 0.55, my + w * 0.9, cx, my);
      ctx.quadraticCurveTo(cx + w * 0.55, my + w * 0.9, cx + w * 1.1, my);
      ctx.stroke();
      break;
    default:
  }
}

function extra(ctx, r, cx, cy, R) {
  const top = cy - R;
  const s = R * 2;
  const ey = cy - R + 0.47 * s;
  switch (r.extra) {
    case "crown":
      ctx.fillStyle = "#f2c230";
      ctx.beginPath();
      ctx.moveTo(cx - R * 0.5, top + R * 0.16);
      ctx.lineTo(cx - R * 0.56, top - R * 0.4);
      ctx.lineTo(cx - R * 0.25, top - R * 0.12);
      ctx.lineTo(cx, top - R * 0.5);
      ctx.lineTo(cx + R * 0.25, top - R * 0.12);
      ctx.lineTo(cx + R * 0.56, top - R * 0.4);
      ctx.lineTo(cx + R * 0.5, top + R * 0.16);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#e5322d";
      disc(ctx, cx, top - R * 0.05, R * 0.07);
      ctx.fill();
      break;
    case "glasses":
    case "shades": {
      const dark = r.extra === "shades";
      for (const sx of [-1, 1]) {
        const x = cx + sx * R * 0.5;
        if (dark) {
          ctx.fillStyle = "rgba(14,12,22,0.92)";
          ctx.beginPath();
          ctx.roundRect(x - R * 0.34, ey - R * 0.22, R * 0.68, R * 0.44, R * 0.16);
          ctx.fill();
        } else {
          ctx.fillStyle = "rgba(255,255,255,0.18)";
          disc(ctx, x, ey, R * 0.3);
          ctx.fill();
          ctx.strokeStyle = INK;
          ctx.lineWidth = R * 0.07;
          disc(ctx, x, ey, R * 0.3);
          ctx.stroke();
        }
      }
      ctx.strokeStyle = INK;
      ctx.lineWidth = R * 0.07;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(cx - R * 0.18, ey - R * 0.04);
      ctx.quadraticCurveTo(cx, ey - R * 0.14, cx + R * 0.18, ey - R * 0.04);
      ctx.stroke();
      break;
    }
    case "headphones":
      ctx.strokeStyle = "#2b2a30";
      ctx.lineWidth = R * 0.14;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.ellipse(cx, cy, R * 1.08, R * 1.12, 0, Math.PI * 1.05, Math.PI * 1.95);
      ctx.stroke();
      ctx.fillStyle = "#3b78d8";
      for (const sx of [-1, 1]) {
        ctx.beginPath();
        ctx.roundRect(cx + sx * R * 1.02 - R * 0.18, cy - R * 0.2, R * 0.36, R * 0.56, R * 0.16);
        ctx.fill();
      }
      break;
    case "bow":
      ctx.fillStyle = "#ff5c8a";
      ctx.beginPath();
      ctx.moveTo(cx + R * 0.5, top + R * 0.12);
      ctx.lineTo(cx + R * 0.15, top - R * 0.2);
      ctx.lineTo(cx + R * 0.18, top + R * 0.42);
      ctx.closePath();
      ctx.moveTo(cx + R * 0.5, top + R * 0.12);
      ctx.lineTo(cx + R * 0.85, top - R * 0.2);
      ctx.lineTo(cx + R * 0.82, top + R * 0.42);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#c2336b";
      disc(ctx, cx + R * 0.5, top + R * 0.12, R * 0.1);
      ctx.fill();
      break;
    case "cap":
      ctx.fillStyle = "#e5322d";
      ctx.beginPath();
      ctx.ellipse(cx, cy - R * 0.3, R * 0.98, R * 0.78, 0, Math.PI, TAU);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#a8211d";
      ctx.beginPath();
      ctx.roundRect(cx - R * 0.2, cy - R * 0.38, R * 1.45, R * 0.16, R * 0.08);
      ctx.fill();
      break;
    case "beanie":
      ctx.fillStyle = "#2f9e6a";
      ctx.beginPath();
      ctx.ellipse(cx, cy - R * 0.32, R * 0.98, R * 0.86, 0, Math.PI, TAU);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#47c08a";
      ctx.beginPath();
      ctx.roundRect(cx - R, cy - R * 0.5, R * 2, R * 0.26, R * 0.13);
      ctx.fill();
      disc(ctx, cx, cy - R * 1.2, R * 0.16);
      ctx.fill();
      break;
    case "flower":
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * TAU;
        ctx.fillStyle = "#ffd1e8";
        disc(ctx, cx + R * 0.62 + Math.cos(a) * R * 0.15, top + R * 0.22 + Math.sin(a) * R * 0.15, R * 0.13);
        ctx.fill();
      }
      ctx.fillStyle = "#f2c230";
      disc(ctx, cx + R * 0.62, top + R * 0.22, R * 0.09);
      ctx.fill();
      break;
    case "halo":
      ctx.strokeStyle = "#ffe27a";
      ctx.lineWidth = R * 0.09;
      ctx.beginPath();
      ctx.ellipse(cx, top - R * 0.22, R * 0.62, R * 0.17, 0, 0, TAU);
      ctx.stroke();
      break;
    case "antenna":
      ctx.strokeStyle = INK;
      ctx.lineWidth = R * 0.06;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(cx - R * 0.2, top + R * 0.08);
      ctx.lineTo(cx - R * 0.42, top - R * 0.42);
      ctx.moveTo(cx + R * 0.2, top + R * 0.08);
      ctx.lineTo(cx + R * 0.42, top - R * 0.42);
      ctx.stroke();
      ctx.fillStyle = "#e5322d";
      for (const sx of [-1, 1]) {
        disc(ctx, cx + sx * R * 0.42, top - R * 0.44, R * 0.1);
        ctx.fill();
      }
      break;
    case "party":
      ctx.fillStyle = "#7b6cff";
      ctx.beginPath();
      ctx.moveTo(cx - R * 0.32, top + R * 0.14);
      ctx.lineTo(cx + R * 0.05, top - R * 0.66);
      ctx.lineTo(cx + R * 0.4, top + R * 0.12);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#f2c230";
      disc(ctx, cx + R * 0.05, top - R * 0.68, R * 0.1);
      ctx.fill();
      ctx.fillStyle = "#ff5c8a";
      for (const [x, y] of [
        [-0.1, -0.2],
        [0.1, -0.02],
        [0.02, -0.42],
      ]) {
        disc(ctx, cx + x * R, top + y * R, R * 0.045);
        ctx.fill();
      }
      break;
    default:
  }
}

/** Where the star sits in the portrait's unit square, and its radius. */
export const STAR_BOX = { cx: 0.5, cy: 0.54, r: 0.26 };

/**
 * Paints a star recipe on `ctx` in a `size` square at (x, y): its night, glow, what shines behind, the body lit from
 * the top left, its face and what it wears. Solid fills only (the phone replays the calls into Skia).
 */
export function paintStar(ctx, recipe, x = 0, y = 0, size = 1, options = {}) {
  const r = cleanStar(recipe);
  const tones = STAR_LIGHTS[r.light] ?? STAR_LIGHTS.sol;
  const [core, mid, rim] = tones;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  if (options.sky !== false) night(ctx, r.bg);
  const { cx, cy, r: R } = STAR_BOX;
  glow(ctx, cx, cy, R, mid);
  shineBehind(ctx, r, cx, cy, R, tones);
  // The body: the rim tone, then discs ever smaller and lighter toward the light.
  ctx.fillStyle = rim;
  disc(ctx, cx, cy, R);
  ctx.fill();
  const lx = cx - R * 0.32;
  const ly = cy - R * 0.38;
  const steps = 18;
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    ctx.fillStyle = k < 0.55 ? mixHex(rim, mid, k / 0.55) : mixHex(mid, core, (k - 0.55) / 0.45);
    disc(ctx, cx + (lx - cx) * k * 0.9, cy + (ly - cy) * k * 0.9, R * (1 - 0.82 * k));
    ctx.fill();
  }
  ctx.fillStyle = "rgba(255,255,255,0.6)";
  oval(ctx, cx - R * 0.42, cy - R * 0.5, R * 0.2, R * 0.11, -0.5);
  ctx.fill();
  shineFront(ctx, r, cx, cy, R, tones);
  face(ctx, r, cx, cy, R, tones);
  extra(ctx, r, cx, cy, R);
  ctx.restore();
}

/** The fragment that marks a photo address as a drawn portrait (the same mark the first portraits used). */
export const STAR_MARK = "#px=";

/** The star a photo address carries in its fragment (`#px=2.…`, or a first portrait's `#px=1.…`), else null. */
export function starOfUrl(url) {
  const at = typeof url === "string" ? url.indexOf(STAR_MARK) : -1;
  return at < 0 ? null : decodeStar(url.slice(at + STAR_MARK.length));
}

/** What a size shows: small faces (up to 48 px) come closer to the star, larger ones show its whole sky. */
export function starCropFor(px) {
  return px <= 48 ? "face" : "full";
}

/** Paints a star on a canvas `px` device pixels square; "face" comes closer to it. False without a 2D context. */
export function renderStar(canvas, recipe, { crop = "full", px = 256 } = {}) {
  const ctx = canvas.getContext?.("2d");
  if (!ctx) return false;
  const side = Math.max(1, Math.round(px));
  canvas.width = side;
  canvas.height = side;
  // The whole star fills the canvas, its sky to every edge; the face comes closer, centred on the star.
  if (crop !== "face") {
    paintStar(ctx, recipe, 0, 0, side);
    return true;
  }
  const size = side * 1.3;
  const { cx, cy } = STAR_BOX;
  paintStar(ctx, recipe, side / 2 - cx * size, side / 2 - cy * size + side * 0.02, size);
  return true;
}
