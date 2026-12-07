/**
 * The agent, defined once. Every place that draws an agent reads its shape,
 * eyes, colors and dither from here: the avatar (`Avatar`), the logo and the
 * favicon, the pixel agents in the sky, the landing's giant and plain HTML
 * pages that import this file as is (so it stays plain JavaScript with types
 * in engine.d.ts and no imports).
 *
 * Coordinates are fractions of the body's box (0..1, y down). The body is a
 * small planet: a sphere filling the box, lit from the top left, with its own
 * surface (a ring, bands, craters…), two dark pill eyes and a satellite that
 * says what the agent is doing.
 */

/** Top and bottom of each agent color. Sky is Orbit's blue, the same in both themes. */
export const AGENT_GRADIENTS = {
  sky: ["#a9c4ff", "#2453cc"],
  indigo: ["#7d8bff", "#3f4fd6"],
  violet: ["#ae8cf7", "#6e45d1"],
  rose: ["#f58aa6", "#c9406a"],
  amber: ["#f3c25c", "#c07d0b"],
  green: ["#5fcf8b", "#1f8a4c"],
  teal: ["#4cd0c0", "#0f8f86"],
  graphite: ["#9a9a95", "#4a4a47"],
};

/** Orbit's blue: what `sky` is in a workspace without an accent. */
export const DEFAULT_SKY = AGENT_GRADIENTS.sky;

/**
 * A workspace's accent (ADR 0193) is its default agent color: while one is shown, `sky` (every agent with no color of
 * its own, and the sky art) resolves to the accent's [top, bottom], or back to the landing's blue with null. Set by the
 * apps' workspace shell, which also tells the canvases to repaint.
 */
export function setSkyColors(pair) {
  AGENT_GRADIENTS.sky = pair ?? DEFAULT_SKY;
}

/**
 * A color as it is drawn now, for a cache's or a memo's key: `sky` (and no color) by the pair it resolves to, which
 * follows the workspace's accent; any other color as is.
 */
export function drawnKey(color) {
  return !color || color === "sky" ? AGENT_GRADIENTS.sky.join() : color;
}

/** The pixel agents' eyes (sprites, skies): white. A planet's are `eyeInk`'s. */
export const EYE_COLOR = "#ffffff";

/** The body is a circle: every corner's radius is half the side, none cut. */
export const BODY_RADIUS = 0.5;
export const BODY_CUT = 0.5;

/** Eye centers (x) and each eye style: size and vertical center. `arc` = happy (∩), `lid` = sleepy (half). */
export const EYE_X = [0.375, 0.625];
export const EYE_STYLES = {
  round: { w: 0.104, h: 0.2, cy: 0.5 },
  dots: { w: 0.104, h: 0.11, cy: 0.51 },
  wide: { w: 0.124, h: 0.25, cy: 0.5 },
  happy: { w: 0.15, h: 0.09, cy: 0.49, kind: "arc" },
  sleepy: { w: 0.13, h: 0.07, cy: 0.54, kind: "lid" },
};
/** While words arrive the eyes are short dashes. */
export const WRITING_EYE = { w: 0.15, h: 0.065, cy: 0.54 };

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

/** "#rrggbb" → [r, g, b]. */
export function rgbOf(hex) {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** `a` → `b` by `k` (0..1), as "#rrggbb". */
export function mixHex(a, b, k) {
  const A = rgbOf(a);
  const B = rgbOf(b);
  return `#${A.map((v, i) =>
    Math.round(v + (B[i] - v) * k)
      .toString(16)
      .padStart(2, "0"),
  ).join("")}`;
}

/** Whether `v` is a custom agent color: "#rrggbb". */
export function isHexColor(v) {
  return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
}

/** A color's name under `look.colors.*`: a preset's own, or "custom" for a "#rrggbb". */
export function colorKey(color) {
  return isHexColor(color) ? "custom" : color;
}

/** "#rrggbb" → [hue 0..360, saturation 0..1, value 0..1] (the picker's space). */
export function hexToHsv(hex) {
  const [r, g, b] = rgbOf(hex).map((c) => c / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, max ? d / max : 0, max];
}

/** [hue 0..360, saturation 0..1, value 0..1] → "#rrggbb". */
export function hsvToHex(h, s, v) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return `#${[f(5), f(3), f(1)]
    .map((c) =>
      Math.round(c * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

function hexToHsl(hex) {
  const [h, s, v] = hexToHsv(hex);
  const l = v * (1 - s / 2);
  return [h, l === 0 || l === 1 ? 0 : (v - l) / Math.min(l, 1 - l), l];
}

function hslToHex(h, s, l) {
  const v = l + s * Math.min(l, 1 - l);
  return hsvToHex(h, v ? 2 * (1 - l / v) : 0, v);
}

/** WCAG relative luminance of "#rrggbb" (0 black .. 1 white). */
export function luminance(hex) {
  const [r, g, b] = rgbOf(hex).map((c) => {
    const x = c / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two "#rrggbb" (1 to 21). */
export function contrastOf(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * An agent's @mention chip in a theme: a solid tint of its color, so the chip reads the same on a page, a row or a
 * bubble, and its own color pushed toward black (or white in the dark) until the text passes WCAG AA on that tint.
 */
export function mentionTone(color, dark = false) {
  const [top, bottom] = gradientOf(color);
  const background = dark ? mixHex("#181817", bottom, 0.34) : mixHex("#ffffff", bottom, 0.16);
  const base = dark ? top : bottom;
  let ink = base;
  for (let k = 0.05; k <= 1 && contrastOf(ink, background) < 4.5; k += 0.05) {
    ink = mixHex(base, dark ? "#ffffff" : "#000000", k);
  }
  return { background, ink };
}

/**
 * A custom color's [top, bottom], built like the presets: the bottom is the color itself, its lightness held
 * between graphite's and a level where the white eyes and text still read (luminance ≤ 0.28, about 3:1 against
 * white, which also keeps it off a dark theme's background); the top is the same hue 26 points lighter.
 */
export function customGradient(hex) {
  const [h, s, l0] = hexToHsl(hex);
  let l = Math.max(0.28, Math.min(0.55, l0));
  let bottom = hslToHex(h, s, l);
  while (luminance(bottom) > 0.28 && l > 0.2) {
    l -= 0.01;
    bottom = hslToHex(h, s, l);
  }
  // The top is capped too: yellow, lime or cyan 26 points lighter would be near white, washing out the body's
  // light tones behind the eyes and vanishing on light surfaces. No custom top reads worse than amber's.
  let lt = Math.min(0.78, l + 0.26);
  let top = hslToHex(h, s, lt);
  while ((luminance(top) > 0.59 || luminance(mixHex(bottom, top, 0.5)) > 0.405) && lt > l) {
    lt -= 0.01;
    top = hslToHex(h, s, lt);
  }
  return [top, bottom];
}

/** Where the custom color picker starts: the custom color itself, or the current preset's own tone. */
export function pickerStart(color) {
  return isHexColor(color) ? color.toLowerCase() : gradientOf(color)[1];
}

/** The preset closest to a color by hue (graphite when nearly gray): for places that only have the presets' pictures. */
export function nearestPreset(color) {
  if (!isHexColor(color)) return color in AGENT_GRADIENTS ? color : "sky";
  const [h, s] = hexToHsl(color.toLowerCase());
  if (s < 0.15) return "graphite";
  let best = "sky";
  let gap = 360;
  for (const [name, [, bottom]] of Object.entries(AGENT_GRADIENTS)) {
    if (name === "graphite") continue;
    const d = Math.abs(hexToHsl(bottom)[0] - h) % 360;
    const dd = Math.min(d, 360 - d);
    if (dd < gap) [best, gap] = [name, dd];
  }
  return best;
}

/** An agent color's [top, bottom]: a preset, a custom "#rrggbb", a [top, bottom] pair as is, or sky for anything else. */
export function gradientOf(color) {
  if (Array.isArray(color)) return color;
  return AGENT_GRADIENTS[color] ?? (isHexColor(color) ? customGradient(color.toLowerCase()) : AGENT_GRADIENTS.sky);
}

/**
 * Five body tones, deep (0) to light (4). `deep` runs one step deeper, for a
 * big agent on a light halo (the landing's giant), so its top still reads.
 */
export function bodyTones(color, deep = false) {
  const [top, bottom] = gradientOf(color);
  if (deep)
    return [mixHex(bottom, "#000000", 0.5), mixHex(bottom, "#000000", 0.22), bottom, mixHex(bottom, top, 0.5), top];
  return [mixHex(bottom, "#000000", 0.38), bottom, mixHex(bottom, top, 0.5), top, mixHex(top, "#ffffff", 0.5)];
}

/** The small pixel agents' body: deep enough for white eyes (navy on the sky). */
export function spriteBody(color) {
  return (!color || color === "sky") && AGENT_GRADIENTS.sky === DEFAULT_SKY
    ? "#04203f"
    : mixHex(gradientOf(color || "sky")[1], "#000000", 0.45);
}

/** Dither cells per side for a body of `px` pixels: about 2.5–15 screen pixels per cell. */
export function ditherCells(px) {
  return px <= 20 ? 8 : px <= 28 ? 10 : px <= 40 ? 14 : px <= 64 ? 18 : px <= 160 ? 22 : 26;
}

/** Whether (u, v) is inside the body. */
export function inBody(u, v) {
  return (u - 0.5) ** 2 + (v - 0.5) ** 2 <= 0.25;
}

/** The body's outline as an SVG path at (x, y), side `s`. */
export function bodyPath(x = 0, y = 0, s = 1) {
  const r = s / 2;
  const f = (n) => Number(n.toFixed(3));
  return [
    `M${f(x)} ${f(y + r)}`,
    `A${f(r)} ${f(r)} 0 1 1 ${f(x + s)} ${f(y + r)}`,
    `A${f(r)} ${f(r)} 0 1 1 ${f(x)} ${f(y + r)}`,
    "Z",
  ].join("");
}

/**
 * Tone index (0..4) of the cell (x, y) of an n×n body: a sphere lit from the
 * top left (light near the light, deep at the far rim), Bayer-dithered. `turn`
 * [tx, ty] (-1..1) moves the light, which reads as the planet turning.
 */
export function toneAt(x, y, n, turn) {
  const u = (x + 0.5) / n;
  const v = (y + 0.5) / n;
  const tx = turn ? turn[0] : 0;
  const ty = turn ? turn[1] : 0;
  const d = Math.hypot(u - (0.36 - 0.1 * tx), v - (0.28 - 0.08 * ty));
  const f = 1.02 - 1.15 * d;
  const k = Math.max(0, Math.min(4, f * 4));
  const lo = Math.floor(k);
  return Math.min(4, k - lo > BAYER[(x & 3) + (y & 3) * 4] ? lo + 1 : lo);
}

/** The body as an SVG string: n×n cells, one rect per run of a tone in a row (the shape is clipped by whoever shows it). */
export function bodySvg(color, n, deep = false) {
  const tones = bodyTones(color, deep);
  const rects = [];
  for (let y = 0; y < n; y++) {
    let start = 0;
    let run = -1;
    for (let x = 0; x <= n; x++) {
      const idx = x < n ? toneAt(x, y, n) : -1;
      if (idx !== run) {
        if (run >= 0) rects.push(`<rect x="${start}" y="${y}" width="${x - start}" height="1" fill="${tones[run]}"/>`);
        start = x;
        run = idx;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" preserveAspectRatio="none" shape-rendering="crispEdges">${rects.join("")}</svg>`;
}

/**
 * Passing expressions (a pose, not the agent's look): they replace the eye
 * style for a moment. Each eye gets a kind the renderers know how to draw.
 */
export const EXPRESSIONS = {
  closed: { w: 0.17, h: 0.08, cy: 0.5, kind: "cup" },
  happy: { w: 0.17, h: 0.1, cy: 0.45, kind: "arc" },
  dizzy: { w: 0.23, h: 0.23, cy: 0.465, kind: "spiral" },
  heart: { w: 0.2, h: 0.19, cy: 0.465, kind: "heart" },
  star: { w: 0.22, h: 0.22, cy: 0.465, kind: "star" },
  cross: { w: 0.16, h: 0.16, cy: 0.465, kind: "cross" },
  surprised: { w: 0.17, h: 0.23, cy: 0.46, kind: "ring" },
  angry: { w: 0.12, h: 0.22, cy: 0.48, kind: "slant" },
  // Sad: low, heavy lids (the painted Orbis tilt theirs down at the outer corners).
  sad: { w: 0.15, h: 0.09, cy: 0.52, kind: "lid" },
  wink: { w: 0.093, h: 0.27, cy: 0.465, kind: "pill", right: { w: 0.17, h: 0.08, cy: 0.5, kind: "cup" } },
  // Concentrating: narrowed eyes with the brows a little in, set on the work (long, hard work).
  focus: { w: 0.125, h: 0.13, cy: 0.51, kind: "slant" },
  // Curious: one eye a little wider than the other, as a brow goes up.
  curious: { w: 0.104, h: 0.27, cy: 0.46, kind: "pill", right: { w: 0.104, h: 0.19, cy: 0.5, kind: "pill" } },
};

/**
 * The two eyes for a style and a pose, as boxes in body fractions:
 * `{ x, y, w, h, kind, side }`. Kinds: "pill", "arc" (∩), "lid" (half),
 * "cup" (∪, closed), "spiral" (@), "heart", "star", "cross" (×), "ring" (O),
 * "slant" (angry). Pose: `writing` (dashes), `blink`, `expression` (one of
 * EXPRESSIONS), `look` [dx, dy] in fractions and `turn` [tx, ty] in -1..1:
 * the eyes slide toward the turn and the far one narrows (pseudo-3D).
 */
export function eyeShapes(style = "round", pose = {}) {
  const ex = pose.writing ? null : EXPRESSIONS[pose.expression];
  const base = pose.writing ? { ...WRITING_EYE, kind: "pill" } : (ex ?? EYE_STYLES[style] ?? EYE_STYLES.round);
  const [lx, ly] = pose.look ?? [0, 0];
  const [tx, ty] = pose.turn ?? [0, 0];
  // The face turns with the body (drawAgent); the eyes only lean a little toward where it looks.
  const dx = lx + 0.025 * tx;
  const dy = ly + 0.02 * ty;
  const spread = 1;
  return EYE_X.map((cx, side) => {
    const e = side === 1 && base.right ? base.right : base;
    const kind = e.kind ?? "pill";
    const blink = pose.blink && (kind === "pill" || kind === "ring" || kind === "slant");
    // The eye on the side the head turns to is farther away: narrower.
    const far = (side === 1 && tx > 0) || (side === 0 && tx < 0) ? Math.abs(tx) : 0;
    const w = e.w * (1 - 0.12 * far);
    const h = blink ? Math.max(0.03, e.h * 0.12) : e.h;
    const center = 0.5 + (cx - 0.5) * spread + dx;
    return { x: center - w / 2, y: e.cy - h / 2 + dy, w, h, kind: blink ? "pill" : kind, side };
  });
}

/** Draws the eyes on a 2D canvas for a body at (x, y), side `s`. */
export function drawEyes(ctx, x, y, s, shapes, color = EYE_COLOR) {
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(1.4, s * 0.055);
  for (const e of shapes) {
    const ex = x + e.x * s;
    const ey = y + e.y * s;
    const w = e.w * s;
    const h = e.h * s;
    const cx = ex + w / 2;
    const cy = ey + h / 2;
    const lw = ctx.lineWidth;
    ctx.beginPath();
    switch (e.kind) {
      case "arc":
        ctx.ellipse(cx, ey + h, Math.max(0.5, w / 2 - lw / 2), h, 0, Math.PI, 0);
        ctx.stroke();
        break;
      case "cup":
        ctx.ellipse(cx, ey, Math.max(0.5, w / 2 - lw / 2), h, 0, 0, Math.PI);
        ctx.stroke();
        break;
      case "lid":
        ctx.ellipse(cx, ey, w / 2, h, 0, 0, Math.PI);
        ctx.fill();
        break;
      case "spiral": {
        // @: one and a half turns from a small core, a thinner line so it stays open.
        const turns = 1.6;
        ctx.lineWidth = lw * 0.75;
        const r = Math.min(w, h) / 2 - lw / 2;
        for (let i = 0; i <= 48; i++) {
          const a = (i / 48) * turns * Math.PI * 2;
          const rr = r * (0.18 + 0.82 * (i / 48));
          const px = cx + Math.cos(a) * rr;
          const py = cy + Math.sin(a) * rr;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
        ctx.lineWidth = lw;
        break;
      }
      case "heart": {
        const t = ey + h * 0.3;
        ctx.moveTo(cx, ey + h);
        ctx.bezierCurveTo(ex - w * 0.1, ey + h * 0.55, ex, ey - h * 0.1, cx, t);
        ctx.bezierCurveTo(ex + w, ey - h * 0.1, ex + w * 1.1, ey + h * 0.55, cx, ey + h);
        ctx.fill();
        break;
      }
      case "star": {
        const r = Math.min(w, h) / 2;
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
          const rr = i % 2 ? r * 0.32 : r;
          const px = cx + Math.cos(a) * rr;
          const py = cy + Math.sin(a) * rr;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        break;
      }
      case "cross":
        ctx.moveTo(ex + lw / 2, ey + lw / 2);
        ctx.lineTo(ex + w - lw / 2, ey + h - lw / 2);
        ctx.moveTo(ex + w - lw / 2, ey + lw / 2);
        ctx.lineTo(ex + lw / 2, ey + h - lw / 2);
        ctx.stroke();
        break;
      case "ring":
        ctx.ellipse(cx, cy, Math.max(0.5, w / 2 - lw / 2), Math.max(0.5, h / 2 - lw / 2), 0, 0, Math.PI * 2);
        ctx.stroke();
        break;
      case "slant": {
        // A pill with its top cut down toward the middle (brows pulled in).
        const inner = e.side === 0 ? ex + w : ex;
        const outer = e.side === 0 ? ex : ex + w;
        ctx.moveTo(outer, ey);
        ctx.lineTo(inner, ey + h * 0.38);
        ctx.lineTo(inner, ey + h - w / 2);
        ctx.quadraticCurveTo(inner, ey + h, cx, ey + h);
        ctx.quadraticCurveTo(outer, ey + h, outer, ey + h - w / 2);
        ctx.closePath();
        ctx.fill();
        break;
      }
      default:
        ctx.roundRect(ex, ey, w, h, Math.min(w, h) / 2);
        ctx.fill();
    }
  }
}

const hash = (a, b) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
const ease = (k) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);

/**
 * An agent's idle life at time `t` (seconds), shaped on how a face at rest moves: the eyes jump to a new spot (a quick
 * glance) at uneven moments and hold there, coming back to the viewer about a third of the time; it blinks at uneven
 * gaps, now and then twice; it breathes slowly (`squash`) and the head drifts a little all the while; now and then it
 * shows an expression for a moment. Faster glances while `active`. `seed` keeps several agents out of step; `every`
 * (seconds, default 6.5) spaces the expressions (each lasts 1.7 s), `expressions` lists them. Returns a pose for
 * drawAgent/eyeShapes.
 */
export function idlePose(t, seed = 0, opts = {}) {
  const period = opts.active ? 1.2 : 2.6;
  const at = t / period + seed * 3.1;
  const i = Math.floor(at);
  const target = (j) =>
    hash(j + 0.25, seed + 4) < 0.34
      ? [(hash(j, seed) * 2 - 1) * 0.12, (hash(j + 0.5, seed + 1) * 2 - 1) * 0.08]
      : [(hash(j, seed) * 2 - 1) * 0.85, (hash(j + 0.5, seed + 1) * 2 - 1) * 0.5];
  const a = target(i);
  const b = target(i + 1);
  // The glance starts somewhere in the first half of each hold and is quick (a fifth of the period), then holds.
  const start = hash(i + 0.75, seed + 3) * 0.5;
  const k = ease(Math.min(1, Math.max(0, (at - i - start) * 5)));
  const drift = [Math.sin(t * 0.7 + seed * 2.3) * 0.05, Math.sin(t * 0.53 + seed) * 0.04];
  const turn = [a[0] + (b[0] - a[0]) * k + drift[0], a[1] + (b[1] - a[1]) * k + drift[1]];
  // Blinks: one in each slot of 3.4 s at an uneven moment, about one slot in five a double blink.
  const bt = t + seed * 1.7;
  const slot = Math.floor(bt / 3.4);
  const off = 0.3 + hash(slot, seed + 5) * 2.6;
  const ph = bt - slot * 3.4 - off;
  const blink = (ph >= 0 && ph < 0.12) || (hash(slot + 0.5, seed + 7) < 0.22 && ph >= 0.26 && ph < 0.37);
  // Breath: slow, with a slower swell over it so no two breaths are the same.
  const squash = opts.active
    ? Math.sin(t * 4 + seed) * 0.7
    : Math.sin(t * 1.6 + seed) * 0.32 + Math.sin(t * 0.41 + seed * 2) * 0.12;
  let expression;
  const list = opts.expressions ?? Object.keys(EXPRESSIONS);
  if (list.length) {
    const every = opts.every ?? 6.5;
    const eslot = Math.floor((t + seed * 5) / every);
    const phase = (t + seed * 5) % every;
    if (phase > every - 1.7) expression = list[Math.floor(hash(eslot, seed + 2) * list.length)];
  }
  return { turn, blink, squash, expression };
}

/**
 * How the body sits for a pose: scale and shift (pseudo-3D turn and breath),
 * around the bottom middle. Accessories use `head` (a parallax shift in body
 * fractions, smaller than the eyes').
 */
export function bodyFrame(pose = {}) {
  const [tx, ty] = pose.turn ?? [0, 0];
  const sq = pose.squash ?? 0;
  return {
    sx: 1 + 0.035 * sq,
    sy: 1 - 0.045 * sq,
    dx: 0,
    // Accessories sit on the turning face; a touch of lean so hats feel on top of the head.
    head: [0.02 * tx, 0.015 * ty - 0.03 * sq],
  };
}

/**
 * Each preset's world: the surface it wears. A custom color takes its closest preset's. `ring` and `giant` carry a
 * ring, `bands` gas stripes, `moon` craters, `ice` a polar cap, `twin` a small moon of its own.
 */
export const PLANET_KINDS = {
  sky: "ring",
  indigo: "bands",
  violet: "bands",
  rose: "twin",
  amber: "giant",
  green: "ice",
  teal: "ice",
  graphite: "moon",
};

/**
 * Every world an agent can be, the first six being the presets' own (PLANET_KINDS). The rest: `ocean` (seas and
 * lands), `lava` (glowing cracks), `desert` (dunes), `storm` (a great spiral), `crystal` (facets), `double` (two
 * rings), `swirl` (gas eddies), `spots` (spotted), `clouds` (white streaks), `volcano` (a peak and its glow),
 * `canyon` (a deep rift), `halo` (a thin far ring), `comet` (a tail), `asteroid` (a rocky belt), `pearl` (soft
 * sheens) and `nebula` (a veil of light). An agent's `world` picks one; without it, its color's.
 */
export const AGENT_WORLDS = [
  "ring",
  "bands",
  "moon",
  "ice",
  "giant",
  "twin",
  "ocean",
  "lava",
  "desert",
  "storm",
  "crystal",
  "double",
  "swirl",
  "spots",
  "clouds",
  "volcano",
  "canyon",
  "halo",
  "comet",
  "asteroid",
  "pearl",
  "nebula",
];

/** An agent's surface: its `world` when it is one, else its color's (see PLANET_KINDS). */
export function planetKind(color, world) {
  if (typeof world === "string" && AGENT_WORLDS.includes(world)) return world;
  if (Array.isArray(color)) return "ring";
  return PLANET_KINDS[nearestPreset(color ?? "sky")] ?? "ring";
}

/** Planet eyes: near-black on the lit body, white when the body is too deep for them (a dark custom color). */
export const PLANET_EYE = "#0c0c0b";

/** The eyes' ink on a color's body: PLANET_EYE where it reads (3:1 against the body's middle), else white. */
export function eyeInk(color) {
  const mid = bodyTones(color)[2];
  return contrastOf(PLANET_EYE, mid) >= 3 ? PLANET_EYE : EYE_COLOR;
}

/** What the satellite says: at rest white, a person's decision signal red, done green, an error amber. */
export const SATELLITE_COLORS = {
  idle: "#f4f4f2",
  waiting: "#e5322d",
  done: "#2fb36b",
  error: "#e8a200",
};

/** The satellite's orbit around the body, in body fractions: radii and tilt (radians). */
export const SATELLITE_ORBIT = { rx: 0.5, ry: 0.19, tilt: -0.26 };

/** Where the satellite is at `angle` (radians), in body fractions, and whether the body hides it (the far side). */
export function satelliteAt(angle) {
  const { rx, ry, tilt } = SATELLITE_ORBIT;
  const ox = rx * Math.cos(angle);
  const oy = ry * Math.sin(angle);
  return {
    x: 0.5 + ox * Math.cos(tilt) - oy * Math.sin(tilt),
    y: 0.5 + ox * Math.sin(tilt) + oy * Math.cos(tilt),
    behind: Math.sin(angle) < 0,
  };
}

const TAU = Math.PI * 2;

function circle(ctx, cx, cy, r) {
  ctx.beginPath();
  ctx.ellipse(cx, cy, Math.max(0.01, r), Math.max(0.01, r), 0, 0, TAU);
}

/** Half a tilted ring (`front`: the half that passes before the body), in the body's space of side `s`. */
function ringHalf(ctx, s, color, width, front, scale = 1) {
  ctx.save();
  ctx.translate(s / 2, s / 2);
  ctx.rotate(-0.22);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.ellipse(0, 0, s * 0.56 * scale, s * 0.15 * scale, 0, front ? 0 : Math.PI, front ? Math.PI : TAU);
  ctx.stroke();
  if (width >= 2.5) {
    // The gap between the ring's two bands, and a bright inner edge: a ring with depth, not a stroke.
    ctx.strokeStyle = mixHex(color, "#0b1020", 0.42);
    ctx.lineWidth = Math.max(0.6, width * 0.18);
    ctx.beginPath();
    ctx.ellipse(
      0,
      0,
      s * 0.56 * scale + width * 0.12,
      s * 0.15 * scale + width * 0.04,
      0,
      front ? 0 : Math.PI,
      front ? Math.PI : TAU,
    );
    ctx.stroke();
    ctx.strokeStyle = mixHex(color, "#ffffff", 0.55);
    ctx.lineWidth = Math.max(0.5, width * 0.14);
    ctx.beginPath();
    ctx.ellipse(
      0,
      0,
      s * 0.56 * scale - width * 0.32,
      s * 0.15 * scale - width * 0.1,
      0,
      front ? 0 : Math.PI,
      front ? Math.PI : TAU,
    );
    ctx.stroke();
  }
  ctx.restore();
}

/** The ring's shadow across the body, under the front half: drawn inside the body's clip. */
function ringShadow(ctx, s, color, width, scale = 1) {
  ctx.save();
  ctx.translate(s / 2, s / 2 + s * 0.05);
  ctx.rotate(-0.22);
  ctx.strokeStyle = color;
  ctx.lineWidth = width * 0.9;
  ctx.lineCap = "butt";
  ctx.beginPath();
  ctx.ellipse(0, 0, s * 0.56 * scale, s * 0.15 * scale, 0, 0.15, Math.PI - 0.15);
  ctx.stroke();
  ctx.restore();
}

/** Half a belt of small rocks on the ring's path (`asteroid`). */
function ringDots(ctx, s, color, front) {
  ctx.save();
  ctx.translate(s / 2, s / 2);
  ctx.rotate(-0.22);
  ctx.fillStyle = color;
  for (let i = 0; i < 9; i++) {
    const a = (front ? 0 : Math.PI) + ((i + 0.5) / 9) * Math.PI;
    const r = s * (i % 3 === 0 ? 0.03 : 0.02);
    ctx.beginPath();
    ctx.ellipse(Math.cos(a) * s * 0.58, Math.sin(a) * s * 0.16, r, r, 0, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

/** A comet's tail behind the body, out to the upper right, in three ever lighter, narrower layers. */
function cometTail(ctx, s, tones) {
  for (const [w, len, c] of [
    [0.5, 0.95, mixHex(tones[2], tones[3], 0.6)],
    [0.34, 0.8, mixHex(tones[3], "#ffffff", 0.35)],
    [0.18, 0.62, mixHex(tones[4], "#ffffff", 0.6)],
  ]) {
    const k = w * Math.SQRT1_2;
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.moveTo(s * (0.5 - k), s * (0.5 - k));
    ctx.quadraticCurveTo(s * (0.5 + len * 0.3), s * (0.5 - len * 0.62), s * (0.5 + len * 0.78), s * (0.5 - len * 0.78));
    ctx.quadraticCurveTo(s * (0.5 + len * 0.62), s * (0.5 - len * 0.3), s * (0.5 + k), s * (0.5 + k));
    ctx.closePath();
    ctx.fill();
  }
}

function drawSatellite(ctx, s, sat) {
  const at = satelliteAt(sat.angle ?? -0.75);
  const r = Math.max(1.6, s * 0.06);
  if (sat.trail) {
    for (let i = 3; i >= 1; i--) {
      const back = satelliteAt((sat.angle ?? 0) - i * 0.16 * sat.trail);
      if (back.behind !== at.behind) continue;
      ctx.fillStyle = sat.color;
      circle(ctx, back.x * s, back.y * s, r * (0.78 - i * 0.2));
      ctx.fill();
    }
  }
  const x = at.x * s;
  const y = at.y * s;
  if (sat.ping) {
    // The ring a waiting satellite sends out: drawn wide and thin, it reads as a pulse without transparency.
    ctx.strokeStyle = sat.color;
    ctx.lineWidth = Math.max(1, s * 0.018);
    circle(ctx, x, y, r * (1.4 + 1.6 * sat.ping));
    ctx.stroke();
  }
  ctx.fillStyle = sat.color;
  circle(ctx, x, y, r);
  ctx.fill();
}

/** The surface of a kind, clipped to the body already (inside drawAgent). `sh` shifts it with the turn. */
function drawSurface(ctx, s, kind, tones, sh) {
  const [dk, deep, mid, lt] = [tones[0], tones[1], tones[2], tones[3]];
  const band = (y, h, color, bend) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(-s * 0.1, (y + bend) * s);
    ctx.quadraticCurveTo(s * 0.5, (y - bend) * s, s * 1.1, (y + bend) * s);
    ctx.lineTo(s * 1.1, (y + h + bend) * s);
    ctx.quadraticCurveTo(s * 0.5, (y + h - bend) * s, -s * 0.1, (y + h + bend) * s);
    ctx.closePath();
    ctx.fill();
  };
  ctx.save();
  ctx.translate(sh[0] * s, sh[1] * s);
  switch (kind) {
    case "bands":
      band(0.32, 0.07, mixHex(mid, dk, 0.45), 0.03);
      band(0.6, 0.05, mixHex(mid, lt, 0.35), 0.03);
      band(0.74, 0.07, mixHex(deep, dk, 0.4), 0.025);
      break;
    case "giant":
      band(0.3, 0.05, mixHex(mid, dk, 0.35), 0);
      band(0.47, 0.1, mixHex(mid, lt, 0.3), 0);
      band(0.69, 0.04, mixHex(deep, dk, 0.35), 0);
      ctx.fillStyle = mixHex(deep, dk, 0.5);
      ctx.beginPath();
      ctx.ellipse(s * 0.71, s * 0.75, s * 0.1, s * 0.05, 0, 0, TAU);
      ctx.fill();
      break;
    case "moon":
      for (const [x, y, r] of [
        [0.26, 0.38, 0.075],
        [0.74, 0.7, 0.1],
        [0.36, 0.79, 0.05],
        [0.78, 0.33, 0.045],
      ]) {
        ctx.fillStyle = mixHex(deep, dk, 0.35);
        circle(ctx, x * s, y * s, r * s);
        ctx.fill();
        ctx.fillStyle = mixHex(mid, deep, 0.4);
        circle(ctx, (x + r * 0.18) * s, (y + r * 0.2) * s, r * 0.72 * s);
        ctx.fill();
      }
      break;
    case "ice":
      ctx.fillStyle = mixHex(lt, "#ffffff", 0.72);
      ctx.beginPath();
      ctx.ellipse(s * 0.5, s * 0.04, s * 0.44, s * 0.16, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = mixHex(mid, lt, 0.45);
      ctx.lineWidth = Math.max(1, s * 0.025);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(s * 0.12, s * 0.72);
      ctx.quadraticCurveTo(s * 0.33, s * 0.64, s * 0.5, s * 0.73);
      ctx.quadraticCurveTo(s * 0.67, s * 0.81, s * 0.88, s * 0.7);
      ctx.stroke();
      break;
    case "ocean": {
      // Seas in the deep tone, lands in the light ones.
      ctx.fillStyle = mixHex(lt, "#ffffff", 0.15);
      blob(ctx, s, 0.3, 0.36, 0.17, 0.11, -0.3);
      blob(ctx, s, 0.68, 0.62, 0.2, 0.13, 0.4);
      blob(ctx, s, 0.36, 0.78, 0.09, 0.06, 0.2);
      ctx.fillStyle = mixHex(mid, lt, 0.5);
      blob(ctx, s, 0.33, 0.37, 0.08, 0.05, -0.3);
      blob(ctx, s, 0.66, 0.6, 0.09, 0.06, 0.4);
      break;
    }
    case "lava":
      ctx.strokeStyle = mixHex(lt, "#ffd36b", 0.55);
      ctx.lineWidth = Math.max(1, s * 0.03);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (const pts of [
        [0.12, 0.4, 0.3, 0.46, 0.42, 0.38, 0.55, 0.5],
        [0.5, 0.72, 0.64, 0.66, 0.74, 0.76, 0.9, 0.7],
        [0.66, 0.24, 0.72, 0.36, 0.86, 0.4],
      ]) {
        ctx.beginPath();
        ctx.moveTo(pts[0] * s, pts[1] * s);
        for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i] * s, pts[i + 1] * s);
        ctx.stroke();
      }
      break;
    case "desert":
      for (const [y, c] of [
        [0.3, mixHex(mid, lt, 0.5)],
        [0.5, mixHex(mid, dk, 0.3)],
        [0.68, mixHex(mid, lt, 0.4)],
        [0.84, mixHex(deep, dk, 0.3)],
      ]) {
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.moveTo(-s * 0.1, (y + 0.06) * s);
        ctx.bezierCurveTo(s * 0.2, (y - 0.04) * s, s * 0.4, (y + 0.08) * s, s * 0.6, y * s);
        ctx.bezierCurveTo(s * 0.8, (y - 0.06) * s, s * 0.95, (y + 0.04) * s, s * 1.1, y * s);
        ctx.lineTo(s * 1.1, (y + 0.05) * s);
        ctx.bezierCurveTo(s * 0.8, (y - 0.01) * s, s * 0.4, (y + 0.12) * s, -s * 0.1, (y + 0.1) * s);
        ctx.closePath();
        ctx.fill();
      }
      break;
    case "storm": {
      band(0.36, 0.05, mixHex(mid, dk, 0.3), 0.02);
      band(0.7, 0.05, mixHex(mid, lt, 0.3), 0.02);
      ctx.fillStyle = mixHex(deep, dk, 0.45);
      blob(ctx, s, 0.64, 0.58, 0.14, 0.08, 0);
      ctx.strokeStyle = mixHex(mid, lt, 0.55);
      ctx.lineWidth = Math.max(1, s * 0.022);
      ctx.lineCap = "round";
      ctx.beginPath();
      for (let i = 0; i <= 28; i++) {
        const a = i * 0.42;
        const r = 0.012 + i * 0.0042;
        const x = (0.64 + Math.cos(a) * r * 1.7) * s;
        const y = (0.58 + Math.sin(a) * r) * s;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      break;
    }
    case "crystal":
      for (const [pts, c] of [
        [[0.5, 0, 0.82, 0.3, 0.5, 0.46], mixHex(lt, "#ffffff", 0.35)],
        [[0.5, 0.46, 0.82, 0.3, 1, 0.66], mixHex(mid, lt, 0.4)],
        [[0, 0.5, 0.5, 0.46, 0.3, 0.86], mixHex(deep, dk, 0.25)],
        [[0.5, 0.46, 1, 0.66, 0.62, 1], mixHex(deep, mid, 0.4)],
        [[0, 0.2, 0.5, 0, 0.5, 0.46], mixHex(mid, lt, 0.2)],
      ]) {
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.moveTo(pts[0] * s, pts[1] * s);
        ctx.lineTo(pts[2] * s, pts[3] * s);
        ctx.lineTo(pts[4] * s, pts[5] * s);
        ctx.closePath();
        ctx.fill();
      }
      break;
    case "swirl":
      ctx.strokeStyle = mixHex(mid, lt, 0.5);
      ctx.lineWidth = Math.max(1, s * 0.035);
      ctx.lineCap = "round";
      for (const [cx, cy, r, a0] of [
        [0.3, 0.68, 0.12, 0],
        [0.72, 0.36, 0.1, 2],
      ]) {
        ctx.beginPath();
        ctx.ellipse(cx * s, cy * s, r * s, r * s, 0, a0, a0 + 4.2);
        ctx.stroke();
      }
      band(0.5, 0.04, mixHex(mid, dk, 0.35), 0.04);
      break;
    case "spots":
      for (const [x, y, r, c] of [
        [0.24, 0.32, 0.07, lt],
        [0.7, 0.26, 0.05, lt],
        [0.56, 0.62, 0.09, mixHex(deep, dk, 0.3)],
        [0.22, 0.7, 0.05, mixHex(deep, dk, 0.3)],
        [0.82, 0.62, 0.06, lt],
        [0.42, 0.86, 0.05, lt],
      ]) {
        ctx.fillStyle = c;
        circle(ctx, x * s, y * s, r * s);
        ctx.fill();
      }
      break;
    case "clouds":
      ctx.fillStyle = mixHex(lt, "#ffffff", 0.7);
      for (const [x, y, w] of [
        [0.18, 0.3, 0.34],
        [0.48, 0.52, 0.42],
        [0.14, 0.74, 0.3],
        [0.62, 0.8, 0.28],
      ]) {
        ctx.beginPath();
        ctx.roundRect(x * s, y * s, w * s, 0.05 * s, 0.025 * s);
        ctx.fill();
      }
      break;
    case "volcano":
      ctx.fillStyle = mixHex(deep, dk, 0.4);
      ctx.beginPath();
      ctx.moveTo(0.36 * s, 0.86 * s);
      ctx.lineTo(0.56 * s, 0.6 * s);
      ctx.lineTo(0.64 * s, 0.6 * s);
      ctx.lineTo(0.86 * s, 0.86 * s);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#ffb347";
      circle(ctx, 0.6 * s, 0.6 * s, 0.035 * s);
      ctx.fill();
      ctx.fillStyle = mixHex(mid, lt, 0.4);
      blob(ctx, s, 0.28, 0.32, 0.12, 0.05, -0.2);
      break;
    case "canyon":
      ctx.fillStyle = mixHex(deep, dk, 0.55);
      ctx.beginPath();
      ctx.moveTo(-0.05 * s, 0.56 * s);
      ctx.bezierCurveTo(0.3 * s, 0.5 * s, 0.4 * s, 0.7 * s, 0.7 * s, 0.6 * s);
      ctx.bezierCurveTo(0.85 * s, 0.56 * s, 0.95 * s, 0.62 * s, 1.05 * s, 0.6 * s);
      ctx.lineTo(1.05 * s, 0.64 * s);
      ctx.bezierCurveTo(0.9 * s, 0.68 * s, 0.6 * s, 0.76 * s, 0.4 * s, 0.68 * s);
      ctx.bezierCurveTo(0.25 * s, 0.62 * s, 0.1 * s, 0.62 * s, -0.05 * s, 0.62 * s);
      ctx.closePath();
      ctx.fill();
      break;
    case "asteroid":
      for (const [x, y, r] of [
        [0.3, 0.3, 0.05],
        [0.62, 0.44, 0.07],
        [0.4, 0.72, 0.06],
        [0.78, 0.74, 0.04],
      ]) {
        ctx.fillStyle = mixHex(deep, dk, 0.3);
        blob(ctx, s, x, y, r * 1.2, r, 0.5);
        ctx.fillStyle = mixHex(mid, lt, 0.3);
        blob(ctx, s, x - r * 0.2, y - r * 0.2, r * 0.5, r * 0.4, 0.5);
      }
      break;
    case "pearl":
      // Soft sheens across a pale body, like mother-of-pearl.
      ctx.fillStyle = mixHex(lt, "#ffffff", 0.55);
      blob(ctx, s, 0.36, 0.5, 0.42, 0.07, -0.6);
      ctx.fillStyle = mixHex(lt, "#c9f1ff", 0.45);
      blob(ctx, s, 0.6, 0.7, 0.38, 0.05, -0.6);
      ctx.fillStyle = mixHex(mid, "#ffd1e8", 0.45);
      blob(ctx, s, 0.72, 0.34, 0.22, 0.04, -0.6);
      break;
    case "nebula":
      ctx.fillStyle = mixHex(lt, "#ffd1e8", 0.5);
      blob(ctx, s, 0.36, 0.42, 0.26, 0.1, -0.5);
      ctx.fillStyle = mixHex(mid, "#9bd6ff", 0.45);
      blob(ctx, s, 0.62, 0.62, 0.24, 0.08, -0.5);
      ctx.fillStyle = "#ffffff";
      for (const [x, y] of [
        [0.3, 0.3],
        [0.7, 0.5],
        [0.5, 0.76],
      ]) {
        circle(ctx, x * s, y * s, 0.012 * s);
        ctx.fill();
      }
      break;
    default:
  }
  ctx.restore();
}

/** A tone as a see-through color (both the canvas and the phone's Skia read rgba()). */
function veil(hex, a) {
  const [r, g, b] = rgbOf(hex);
  return `rgba(${r},${g},${b},${a})`;
}

/** Gas worlds: their texture is fine streaks of cloud; the rest are rock or ice, mottled and pitted. */
const GAS_KINDS = new Set(["bands", "giant", "storm", "swirl", "clouds", "pearl", "nebula"]);

/**
 * The texture that makes the body read as a real world, under the surface's own marks' light: on a gas world fine
 * streaks of lighter and darker cloud, on a rocky one mottled ground and small pitted craters, with a grain of
 * specks. Always the same for a world (seeded by its kind), slid with the turn and the spin like the surface (`sh`)
 * and wrapped round so a spinning world never runs out. Skipped on small faces, where it would only blur. Clipped to
 * the body already (inside drawAgent).
 */
function drawRelief(ctx, s, kind, tones, sh) {
  if (s < 26) return;
  const [dk, deep, lt] = [tones[0], tones[1], tones[3]];
  const k0 = AGENT_WORLDS.indexOf(kind) + 1;
  const rich = s >= 64;
  // x in body fractions, slid by the surface's shift and wrapped over a span a bit wider than the body.
  const wrap = (x) => {
    const v = (((x + sh[0] + 0.15) % 1.3) + 1.3) % 1.3;
    return v - 0.15;
  };
  ctx.save();
  ctx.translate(0, sh[1] * s);
  if (GAS_KINDS.has(kind)) {
    const n = rich ? 30 : 14;
    for (let i = 0; i < n; i++) {
      const y = 0.08 + 0.84 * hash(i, k0);
      const x = wrap(hash(i + 0.3, k0 + 1) * 1.3 - 0.15);
      const len = 0.18 + hash(i + 0.6, k0 + 2) * 0.34;
      const thin = 0.006 + hash(i + 0.9, k0 + 3) * 0.012;
      const light = hash(i + 0.1, k0 + 4) < 0.5;
      ctx.fillStyle = veil(light ? mixHex(lt, "#ffffff", 0.2) : dk, light ? 0.3 : 0.26);
      blob(ctx, s, x, y, len / 2, thin, 0);
      // The same streak again past the wrap, so it slides out one side and in at the other.
      if (x + len / 2 > 1.1) blob(ctx, s, x - 1.3, y, len / 2, thin, 0);
    }
  } else {
    // Mottled ground: soft patches a shade lighter or darker.
    const patches = rich ? 12 : 6;
    for (let i = 0; i < patches; i++) {
      const x = wrap(hash(i, k0 + 9) * 1.3 - 0.15);
      const y = 0.1 + 0.8 * hash(i + 0.4, k0 + 10);
      const r = 0.07 + hash(i + 0.7, k0 + 11) * 0.12;
      ctx.fillStyle = veil(hash(i + 0.2, k0 + 12) < 0.5 ? dk : lt, 0.17);
      blob(ctx, s, x, y, r * 1.3, r, 0);
    }
    // Small pitted craters: a dark bowl with its lit lip toward the light (top left).
    const pits = rich ? 13 : 5;
    for (let i = 0; i < pits; i++) {
      const x = wrap(hash(i, k0 + 20) * 1.3 - 0.15);
      const y = 0.12 + 0.78 * hash(i + 0.5, k0 + 21);
      const r = 0.014 + hash(i + 0.8, k0 + 22) * 0.03;
      ctx.fillStyle = veil(mixHex(lt, "#ffffff", 0.25), 0.4);
      circle(ctx, (x - r * 0.25) * s, (y - r * 0.25) * s, r * s);
      ctx.fill();
      ctx.fillStyle = veil(mixHex(deep, dk, 0.5), 0.55);
      circle(ctx, (x + r * 0.12) * s, (y + r * 0.12) * s, r * 0.86 * s);
      ctx.fill();
    }
  }
  // A grain of specks over every world.
  const specks = rich ? 80 : 30;
  for (let i = 0; i < specks; i++) {
    const x = wrap(hash(i, k0 + 30) * 1.3 - 0.15);
    const y = hash(i + 0.5, k0 + 31);
    const r = 0.004 + hash(i + 0.8, k0 + 32) * 0.007;
    ctx.fillStyle = veil(hash(i + 0.2, k0 + 33) < 0.55 ? dk : mixHex(lt, "#ffffff", 0.3), 0.26);
    circle(ctx, x * s, y * s, r * s);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Light on the sphere's edges: the night side falls off in soft steps (the terminator) away from the light at
 * (lx, ly), and a thin atmosphere glows all round the limb, brighter on the lit side. Inside the body's clip.
 */
function drawLimb(ctx, s, tones, lx, ly) {
  if (s < 26) return;
  const r = s / 2;
  const away = Math.atan2(r - ly, r - lx);
  ctx.lineCap = "butt";
  for (const [w, a, span] of [
    [0.5, 0.14, 1.75],
    [0.34, 0.17, 1.45],
    [0.2, 0.2, 1.15],
    [0.09, 0.24, 0.85],
  ]) {
    ctx.strokeStyle = `rgba(4,5,12,${a})`;
    ctx.lineWidth = w * r;
    ctx.beginPath();
    ctx.ellipse(r, r, r - (w * r) / 2, r - (w * r) / 2, 0, away - span, away + span);
    ctx.stroke();
  }
  // The atmosphere: a haze thickening toward the edge, in thin steps.
  const air = mixHex(tones[3], "#cfe6ff", 0.45);
  for (const [w, a] of [
    [0.07, 0.07],
    [0.045, 0.1],
    [0.025, 0.14],
    [0.011, 0.2],
  ]) {
    ctx.strokeStyle = veil(air, a);
    ctx.lineWidth = Math.max(0.8, s * w);
    ctx.beginPath();
    ctx.ellipse(r, r, r - ctx.lineWidth / 2, r - ctx.lineWidth / 2, 0, 0, TAU);
    ctx.stroke();
  }
}

/** A filled tilted oval at (x, y) with radii (rx, ry), in body fractions of `s`. */
function blob(ctx, s, x, y, rx, ry, rot) {
  ctx.beginPath();
  ctx.ellipse(x * s, y * s, rx * s, ry * s, rot, 0, TAU);
  ctx.fill();
}

/**
 * Draws a whole agent on a 2D canvas at (x, y), side `s` (canvas pixels): a small planet lit from the top left, with
 * its surface (`planetKind`), two eyes and, with `satellite`, the satellite on its orbit. Options: `color`, `eyes`
 * (style), `pose` (see eyeShapes; `turn` moves the light and the face, `squash` breathes), `deep` tones, `progress`
 * (0..1: the planet growing from a point; eyes show once formed), `withEyes` (default true), `satellite` ({ angle,
 * color, ping }), `drift` (the texture's slow turn, in body widths) and `after(ctx, s, frame)`, called in the body's own space (0..s) to draw on it (accessories).
 * Solid fills only (the phone replays these calls into Skia): the sphere is shaded by stacked discs.
 */
export function drawAgent(ctx, x, y, s, opts = {}) {
  const tones = bodyTones(opts.color, opts.deep);
  const progress = opts.progress ?? 1;
  const pose = opts.pose ?? {};
  const frame = bodyFrame(pose);
  const kind = planetKind(opts.color, opts.world);
  const [tx, ty] = pose.turn ?? [0, 0];
  const grow = progress >= 1 ? 1 : ease(Math.max(0, Math.min(1, progress)));
  const ringColor = mixHex(tones[3], "#ffffff", 0.2);
  const ringWidth = Math.max(1, s * (kind === "giant" ? 0.028 : 0.045));
  const ringed = kind === "ring" || kind === "giant" || kind === "double" || kind === "halo" || kind === "asteroid";
  const sat = opts.satellite;
  const satBehind = sat ? satelliteAt(sat.angle ?? -0.75).behind : false;
  ctx.save();
  ctx.translate(x + s / 2, y + s);
  ctx.scale(frame.sx * grow, frame.sy * grow);
  ctx.translate(-s / 2, -s);
  if (grow < 1) ctx.translate(0, (-s / 2) * (1 - grow));
  const rings = (front) => {
    if (!ringed || grow < 1) return;
    if (kind === "halo") ringHalf(ctx, s, ringColor, Math.max(0.8, s * 0.016), front, 1.25);
    else if (kind === "asteroid") ringDots(ctx, s, ringColor, front);
    else {
      ringHalf(ctx, s, ringColor, ringWidth, front);
      if (kind === "double") ringHalf(ctx, s, mixHex(tones[2], "#ffffff", 0.35), ringWidth * 0.6, front, 1.2);
    }
  };
  if (kind === "comet" && grow >= 1) cometTail(ctx, s, tones);
  rings(false);
  if (sat && satBehind && grow >= 1) drawSatellite(ctx, s, sat);
  // The sphere: the deep tone, then discs ever smaller and lighter toward the light (top left, moved by the turn).
  const r = s / 2;
  const lx = s * (0.36 - 0.1 * tx);
  const ly = s * (0.28 - 0.08 * ty);
  // Many thin steps (fewer on a small face, where they would not show) so the shading reads as a curve, not rings.
  const steps = s < 40 ? 8 : s < 90 ? 14 : 22;
  const toneOf = (k) => {
    const at = k * 3;
    const i = Math.min(2, Math.floor(at));
    return mixHex(tones[i], tones[i + 1], at - i);
  };
  ctx.save();
  circle(ctx, r, r, r);
  ctx.clip();
  const night = mixHex(tones[0], "#05060d", 0.45);
  ctx.fillStyle = night;
  ctx.fillRect(0, 0, s, s);
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    const rr = r * (1.02 - 0.86 * k);
    ctx.fillStyle = k < 0.12 ? mixHex(night, tones[0], k / 0.12) : toneOf(((k - 0.12) / 0.88) ** 0.8);
    circle(ctx, r + (lx - r) * k * 1.12 + s * 0.035 * (1 - k), r + (ly - r) * k * 1.12 + s * 0.03 * (1 - k), rr);
    ctx.fill();
  }
  const shift = [-0.04 * tx + (opts.spin ?? 0), -0.03 * ty];
  // The texture also drifts slowly on its own (`drift`): clouds and ground going round as the world turns.
  drawRelief(ctx, s, kind, tones, [shift[0] + (opts.drift ?? 0), shift[1]]);
  drawSurface(ctx, s, kind, tones, shift);
  drawLimb(ctx, s, tones, lx, ly);
  if ((kind === "ring" || kind === "double") && grow >= 1)
    ringShadow(ctx, s, mixHex(tones[0], "#05060d", 0.3), ringWidth);
  // The specular: a soft oval near the light.
  // Tilted by a rotate, never by `ellipse`'s own rotation: the phone's replay ignores that argument.
  ctx.save();
  ctx.translate(lx - s * 0.03, ly - s * 0.03);
  ctx.rotate(-0.5);
  ctx.fillStyle = mixHex(tones[3], "#ffffff", 0.18);
  ctx.beginPath();
  ctx.ellipse(0, 0, s * 0.11, s * 0.065, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = mixHex(tones[4], "#ffffff", 0.55);
  ctx.beginPath();
  ctx.ellipse(-s * 0.0104, -s * 0.0228, s * 0.045, s * 0.024, 0, 0, TAU);
  ctx.fill();
  ctx.restore();
  ctx.restore();
  // A second, cooler light from behind on the far edge: the planet stands out of the dark around it.
  ctx.strokeStyle = mixHex(tones[2], "#cfe6ff", 0.38);
  ctx.lineWidth = Math.max(1, s * 0.024);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.ellipse(r, r, r - ctx.lineWidth * 0.9, r - ctx.lineWidth * 0.9, 0, Math.PI * 0.12, Math.PI * 0.36);
  ctx.stroke();
  // The rim catches a little light on the lit side.
  ctx.strokeStyle = mixHex(tones[3], "#ffffff", 0.35);
  ctx.lineWidth = Math.max(0.8, s * 0.014);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.ellipse(r, r, r - ctx.lineWidth / 2, r - ctx.lineWidth / 2, 0, Math.PI * 1.02, Math.PI * 1.62);
  ctx.stroke();
  if (opts.withEyes !== false && progress > 0.92) {
    const shapes = eyeShapes(opts.eyes, pose);
    drawEyes(ctx, 0, 0, s, shapes, eyeInk(opts.color));
    drawGlints(ctx, s, shapes);
  }
  rings(true);
  if (kind === "twin" && grow >= 1) {
    const a = sat ? (sat.angle ?? 0) * 0.6 + 2.4 : 2.4;
    const mx = s * (0.5 + 0.56 * Math.cos(a));
    const my = s * (0.5 + 0.16 * Math.sin(a) + 0.2);
    ctx.fillStyle = tones[3];
    circle(ctx, mx, my, s * 0.085);
    ctx.fill();
    ctx.fillStyle = mixHex(tones[3], "#ffffff", 0.4);
    circle(ctx, mx - s * 0.022, my - s * 0.022, s * 0.035);
    ctx.fill();
  }
  if (sat && !satBehind && grow >= 1) drawSatellite(ctx, s, sat);
  if (opts.after && progress > 0.92) opts.after(ctx, s, frame);
  ctx.restore();
}

/** The white glint in each open eye (pills only), so the dark eyes read as alive. */
function drawGlints(ctx, s, shapes) {
  if (s < 20) return;
  ctx.fillStyle = "#ffffff";
  for (const e of shapes) {
    if (e.kind !== "pill" || e.h < e.w * 1.2) continue;
    circle(ctx, (e.x + e.w * 0.68) * s, (e.y + e.w * 0.45) * s, Math.max(0.7, e.w * 0.22 * s));
    ctx.fill();
    if (s >= 40) {
      circle(ctx, (e.x + e.w * 0.34) * s, (e.y + e.h - e.w * 0.42) * s, Math.max(0.5, e.w * 0.1 * s));
      ctx.fill();
    }
  }
}

/**
 * A small pixel agent for the skies: n×n rows of "X" (body), "o" (eye) and
 * "." (empty), from the same shape and eyes (n = 9 gives the classic sprite).
 */
export function spriteGrid(n = 9, style = "round") {
  const eyes = eyeShapes(style);
  const rows = [];
  for (let y = 0; y < n; y++) {
    let row = "";
    for (let x = 0; x < n; x++) {
      const u = (x + 0.5) / n;
      const v = (y + 0.5) / n;
      if (!inBody(u, v)) row += ".";
      else row += eyes.some((e) => u >= e.x && u <= e.x + e.w && v >= e.y && v <= e.y + e.h) ? "o" : "X";
    }
    rows.push(row);
  }
  return rows;
}

/* ---------- Accessories: small space things on the body's 16-unit grid ---------- */

/** Accessory colors. */
export const ACCESSORY_PALETTE = {
  gold: "#f2c14e",
  goldDeep: "#c99a2e",
  goldLight: "#fbe6a6",
  steel: "#c9d0da",
  steelDeep: "#7d8796",
  steelLight: "#eef2f6",
  ink: "#3a3a37",
  moon: "#eceae4",
  moonDeep: "#cbc6bb",
  ice: "#8fd0ff",
  iceLight: "#e6f5ff",
  mint: "#58e0b0",
  violet: "#9d86ff",
  blue: "#2f6bff",
  blueLight: "#7fa8ff",
  white: "#ffffff",
  flame: "#ff9a3d",
  beacon: "#7fd4ff",
};
const P = ACCESSORY_PALETTE;

/** Points along a quadratic curve from `a` through the control `c` to `b`. */
function curve(a, c, b, n = 10) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const k = i / n;
    const m = 1 - k;
    out.push([m * m * a[0] + 2 * m * k * c[0] + k * k * b[0], m * m * a[1] + 2 * m * k * c[1] + k * k * b[1]]);
  }
  return out;
}

/** Points along an ellipse's arc (center, radii, rotation, from `a0` to `a1` in radians). */
function arc(cx, cy, rx, ry, rot, a0, a1, n = 28) {
  const out = [];
  const cr = Math.cos(rot);
  const sr = Math.sin(rot);
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    const x = rx * Math.cos(a);
    const y = ry * Math.sin(a);
    out.push([cx + x * cr - y * sr, cy + x * sr + y * cr]);
  }
  return out;
}

/** A four-point sparkle around (cx, cy): long points `R`, the waist `r`. */
function sparkle(cx, cy, R, r) {
  const out = [];
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 - Math.PI / 2;
    const d = i % 2 ? r : R;
    out.push([cx + d * Math.cos(a), cy + d * Math.sin(a)]);
  }
  return out;
}

const ray = (deg, r0, r1) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [
    [8 + r0 * Math.cos(a), 8 + r0 * Math.sin(a)],
    [8 + r1 * Math.cos(a), 8 + r1 * Math.sin(a)],
  ];
};

/**
 * Each accessory as shapes in the body's own units (the body is 16 across, (0, 0) its top-left, its middle (8, 8)):
 * `e` a filled ellipse, `p` a filled polygon, `l` a round line of width `w`. They may reach past the body, inside
 * ACCESSORY_REACH; `top` is how many units one rises above it. A shape with `blink` is the beacon's light (it blinks
 * while the agent works). Shapes, not drawing calls, so a canvas, a pixel grid and an icon's mask all read the same.
 */
export const ACCESSORIES = {
  /** A thin golden ring floating over the pole. */
  halo: {
    top: 5,
    shapes: [
      { k: "l", w: 0.95, color: P.goldDeep, pts: arc(8, -2.3, 4.9, 1.25, 0, 0, Math.PI * 2, 36) },
      { k: "l", w: 0.95, color: P.gold, pts: arc(8, -2.45, 4.9, 1.25, 0, Math.PI * 0.05, Math.PI * 0.95, 20) },
      { k: "l", w: 0.5, color: P.goldLight, pts: arc(8, -2.5, 4.9, 1.25, 0, Math.PI * 1.15, Math.PI * 1.45, 8) },
    ],
  },
  /** A small dish listening to deep space. */
  dish: {
    top: 6,
    shapes: [
      {
        k: "l",
        w: 0.8,
        color: P.steelDeep,
        pts: [
          [10.7, 0.7],
          [11.5, -2.2],
        ],
      },
      { k: "p", color: P.steel, pts: arc(11.7, -3.1, 2.9, 2.1, -0.6, 0, Math.PI, 16) },
      { k: "e", color: P.steelLight, cx: 11.7, cy: -3.1, rx: 2.9, ry: 0.85, rot: -0.6 },
      {
        k: "l",
        w: 0.55,
        color: P.steelDeep,
        pts: [
          [11.7, -3.1],
          [12.9, -5.0],
        ],
      },
      { k: "e", color: P.gold, cx: 12.95, cy: -5.1, rx: 0.75, ry: 0.75 },
    ],
  },
  /** A moon of its own, resting on the shoulder. */
  moon: {
    top: 3,
    shapes: [
      { k: "e", color: P.moonDeep, cx: 13.5, cy: 0.4, rx: 2.7, ry: 2.7 },
      { k: "e", color: P.moon, cx: 13.15, cy: 0.05, rx: 2.3, ry: 2.3 },
      { k: "e", color: P.moonDeep, cx: 14.2, cy: 0.9, rx: 0.7, ry: 0.7 },
      { k: "e", color: P.moonDeep, cx: 12.5, cy: -0.9, rx: 0.45, ry: 0.45 },
    ],
  },
  /** A bright star and a small one beside it. */
  sparkle: {
    top: 5,
    shapes: [
      { k: "p", color: P.gold, pts: sparkle(13.2, -1.3, 3.1, 0.95) },
      { k: "p", color: P.goldLight, pts: sparkle(13.2, -1.3, 1.5, 0.5) },
      { k: "p", color: P.gold, pts: sparkle(9.4, -3.6, 1.35, 0.42) },
    ],
  },
  /** Rays of light around the pole, a sun's crown. */
  corona: {
    top: 5,
    shapes: [
      { k: "l", w: 0.95, color: P.gold, pts: ray(-52, 9.2, 10.6) },
      { k: "l", w: 0.95, color: P.gold, pts: ray(-26, 9.2, 11.3) },
      { k: "l", w: 0.95, color: P.gold, pts: ray(0, 9.2, 11.9) },
      { k: "l", w: 0.95, color: P.gold, pts: ray(26, 9.2, 11.3) },
      { k: "l", w: 0.95, color: P.gold, pts: ray(52, 9.2, 10.6) },
    ],
  },
  /** A mast with a light that blinks while the agent works. */
  beacon: {
    top: 6,
    shapes: [
      {
        k: "p",
        color: P.ink,
        pts: [
          [6.6, 0.45],
          [9.4, 0.45],
          [8.7, -0.75],
          [7.3, -0.75],
        ],
      },
      {
        k: "l",
        w: 0.7,
        color: P.steelDeep,
        pts: [
          [8, -0.7],
          [8, -3.5],
        ],
      },
      { k: "e", color: P.beacon, cx: 8, cy: -4.4, rx: 1.3, ry: 1.3, blink: true },
      { k: "e", color: P.white, cx: 7.6, cy: -4.8, rx: 0.4, ry: 0.4 },
    ],
  },
  /** A second, golden ring across the first one's way: the right hand's own mark. */
  armilla: {
    top: 0,
    shapes: [
      { k: "l", w: 0.8, color: P.goldDeep, pts: arc(8, 8.15, 9.3, 2.5, 0.5, -0.32, Math.PI + 0.32, 40) },
      { k: "l", w: 0.8, color: P.gold, pts: arc(8, 8, 9.3, 2.5, 0.5, -0.32, Math.PI + 0.32, 40) },
      { k: "e", color: P.goldLight, cx: 15.6, cy: 11.4, rx: 0.9, ry: 0.9 },
    ],
  },
  /** Polar lights waving over the pole. */
  aurora: {
    top: 6,
    shapes: [
      {
        k: "l",
        w: 1.3,
        color: P.mint,
        pts: [...curve([2.9, -0.4], [5.8, -3.6], [8.6, -1.7]), ...curve([8.6, -1.7], [11.4, 0.2], [13.6, -2.5])],
      },
      {
        k: "l",
        w: 0.9,
        color: P.violet,
        pts: [...curve([4.4, -2.7], [7.2, -5.6], [9.9, -3.7]), ...curve([9.9, -3.7], [12.2, -2.1], [13.9, -4.6])],
      },
    ],
  },
  /** A comet passing overhead, its tail behind it. */
  comet: {
    top: 6,
    shapes: [
      {
        k: "p",
        color: P.ice,
        pts: [...curve([13.3, -4.5], [7.2, -4.9], [2.4, -1.2]), ...curve([2.4, -1.2], [7.8, -2.5], [12.7, -1.7])],
      },
      {
        k: "p",
        color: P.iceLight,
        pts: [...curve([13.2, -3.9], [9.4, -4.0], [6.2, -2.6]), ...curve([6.2, -2.6], [9.8, -2.9], [12.9, -2.3])],
      },
      { k: "e", color: P.ice, cx: 13.3, cy: -3.1, rx: 1.8, ry: 1.8 },
      { k: "e", color: P.white, cx: 13.3, cy: -3.1, rx: 1.3, ry: 1.3 },
    ],
  },
  /** A small rocket standing on the surface, ready to go. */
  rocket: {
    top: 6,
    shapes: [
      {
        k: "p",
        color: P.steelDeep,
        pts: [
          [9.3, -0.2],
          [10.4, -1.6],
          [10.4, 0.1],
        ],
      },
      {
        k: "p",
        color: P.steelDeep,
        pts: [
          [13.9, -0.2],
          [12.8, -1.6],
          [12.8, 0.1],
        ],
      },
      {
        k: "p",
        color: P.steel,
        pts: [
          ...curve([10.15, 0.1], [9.8, -3.7], [11.6, -5.95], 8),
          ...curve([11.6, -5.95], [13.4, -3.7], [13.05, 0.1], 8),
        ],
      },
      {
        k: "p",
        color: P.steelLight,
        pts: [
          ...curve([10.4, 0.1], [10.1, -3.6], [11.6, -5.6], 8),
          ...curve([11.6, -5.6], [13.1, -3.6], [12.8, 0.1], 8),
        ],
      },
      {
        k: "p",
        color: P.blue,
        pts: [
          ...curve([10.62, -3.6], [10.95, -4.8], [11.6, -5.6], 6),
          ...curve([11.6, -5.6], [12.25, -4.8], [12.58, -3.6], 6),
        ],
      },
      { k: "e", color: P.blueLight, cx: 11.6, cy: -2.3, rx: 0.62, ry: 0.62 },
      {
        k: "p",
        color: P.flame,
        pts: [
          [10.9, 0.1],
          [12.3, 0.1],
          [11.6, 1.5],
        ],
      },
    ],
  },
  /** A mission flag planted on top. */
  flag: {
    top: 6,
    shapes: [
      {
        k: "l",
        w: 0.6,
        color: P.steel,
        pts: [
          [9.3, 0.5],
          [9.3, -5.5],
        ],
      },
      {
        k: "p",
        color: P.blue,
        pts: [
          [9.6, -5.6],
          [14.3, -4.2],
          [9.6, -2.8],
        ],
      },
      {
        k: "p",
        color: P.blueLight,
        pts: [
          [9.6, -5.6],
          [14.3, -4.2],
          [9.6, -4.2],
        ],
      },
    ],
  },
};

/** The accessories an agent can wear ("none" first). */
export const ACCESSORY_NAMES = ["none", ...Object.keys(ACCESSORIES)];

/** How far an accessory reaches past the body, in body fractions: room to leave around a drawn agent. */
export const ACCESSORY_REACH = { top: 9 / 16, left: 1 / 16, right: 2 / 16, bottom: 7 / 16 };

/**
 * How far one accessory reaches above the body, in body fractions, with the unit the head's parallax may lift it (as
 * `ACCESSORY_REACH.top` leaves for the tallest): 0 for none or one that stays on the body. Whatever sits over a drawn
 * agent (a bubble it says) starts above it, so a flag or a dish is never under it.
 */
export function accessoryTop(name) {
  const a = ACCESSORIES[name];
  return a && a.top > 0 ? (1 + a.top) / 16 : 0;
}

/** The beacon's light: steady at rest, blinking while the agent works. */
export function accessoryColor(shape, t = 0, active = false) {
  return shape.blink && active && Math.floor(t * 3) % 2 ? ACCESSORY_PALETTE.white : shape.color;
}

/** Whether (x, y), in the body's 16 units, is inside one accessory shape. */
export function inAccessoryShape(shape, x, y) {
  if (shape.k === "e") {
    const c = Math.cos(-(shape.rot ?? 0));
    const s = Math.sin(-(shape.rot ?? 0));
    const dx = x - shape.cx;
    const dy = y - shape.cy;
    const u = (dx * c - dy * s) / shape.rx;
    const v = (dx * s + dy * c) / shape.ry;
    return u * u + v * v <= 1;
  }
  const pts = shape.pts;
  if (shape.k === "p") {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i];
      const [xj, yj] = pts[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  const r2 = (shape.w / 2) ** 2;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    const vx = bx - ax;
    const vy = by - ay;
    const len = vx * vx + vy * vy;
    const k = len ? Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / len)) : 0;
    const dx = x - ax - vx * k;
    const dy = y - ay - vy * k;
    if (dx * dx + dy * dy <= r2) return true;
  }
  return false;
}

/** An accessory's color at (x, y) in the body's 16 units (the topmost shape there), or undefined off it. */
export function accessoryAt(name, x, y, t = 0, active = false) {
  const a = ACCESSORIES[name];
  if (!a) return undefined;
  for (let i = a.shapes.length - 1; i >= 0; i--) {
    const shape = a.shapes[i];
    if (inAccessoryShape(shape, x, y)) return accessoryColor(shape, t, active);
  }
  return undefined;
}

/**
 * Draws an accessory on a body of side `s` in the body's own space (inside
 * drawAgent's `after`): `frame` adds the head's parallax, `t` and `active`
 * blink the beacon.
 */
export function drawAccessory(ctx, s, name, frame, t = 0, active = false) {
  const a = ACCESSORIES[name];
  if (!a) return;
  const u = s / 16;
  const hx = (frame?.head?.[0] ?? 0) * s;
  const hy = (frame?.head?.[1] ?? 0) * s;
  const path = (pts) => {
    ctx.beginPath();
    pts.forEach(([x, y], i) => {
      if (i) ctx.lineTo(x * u + hx, y * u + hy);
      else ctx.moveTo(x * u + hx, y * u + hy);
    });
  };
  for (const shape of a.shapes) {
    const color = accessoryColor(shape, t, active);
    if (shape.k === "e") {
      // A tilted ellipse is drawn upright under a turned transform: the phone's replay takes no rotation on the call.
      ctx.save();
      ctx.translate(shape.cx * u + hx, shape.cy * u + hy);
      if (shape.rot) ctx.rotate(shape.rot);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(0, 0, shape.rx * u, shape.ry * u, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (shape.k === "p") {
      ctx.fillStyle = color;
      path(shape.pts);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1, shape.w * u);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      path(shape.pts);
      ctx.stroke();
    }
  }
}

/**
 * Where the two z's of a sleeping agent sit, on the body's 16×16 grid (each 3 cells wide and 4 high): in the cut of the
 * head's rounded top-right corner and up and right from it. A tile leaves a bare head 4.8 cells above and 4.1 to its
 * right: both fit there.
 */
const SLEEP_Z = [
  [0.2, 0.2],
  [2.8, 0.2],
  [0.2, 3.3],
  [2.8, 3.3],
];
export const SLEEP_SPOTS = [
  [14.5, -2.6],
  [17, -4.8],
];

/**
 * A sleeping agent's "zz" (paused until its plan or budget is back), drawn in the body's own space like an accessory
 * (inside drawAgent's `after`), in `color`. With `t` the high one comes and goes; without it (still frames, reduced
 * motion) both show.
 */
export function drawSleep(ctx, s, frame, color, t) {
  const u = s / 16;
  const hx = (frame?.head?.[0] ?? 0) * s;
  const hy = (frame?.head?.[1] ?? 0) * s;
  // The high z comes and goes (a third of the time away): both stay readable as "zz", not one "z" alone.
  const rising = t !== undefined && Math.floor(t / 0.8) % 3 === 0;
  // Each z one rounded stroke: top, the diagonal back, the bottom.
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, 0.95 * u);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  SLEEP_SPOTS.forEach(([ox, oy], k) => {
    if (rising && k === 1) return;
    ctx.beginPath();
    SLEEP_Z.forEach(([x, y], i) => {
      const px = (ox + x) * u + hx;
      const py = (oy + y) * u + hy;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
  });
}

/** A sleeping agent's pose: eyes closed, the head a little down, breathing slowly (still: no breath). */
export function sleepPose(t, seed = 0) {
  return { expression: "closed", turn: [0, 0.15], squash: t === undefined ? 0 : Math.sin(t * 1.1 + seed) * 0.3 };
}
