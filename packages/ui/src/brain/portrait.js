/**
 * The engines' portraits, defined once: what an agent thinks and works with
 * (ADR 0032).
 * Every place that shows an engine at 48 px and up draws it from here: the
 * agent page's "Motor", the desktop app's Ferramentas, the phone app, and
 * plain HTML pages that import this file as is (so it stays plain JavaScript
 * with types in portrait.d.ts; its only import is the agent engine, by a
 * relative path).
 *
 * Our own drawings, never the vendors' marks: each engine is told apart by its
 * tool, its temperature and what the screen shows, with the agent's own small
 * self beside the tool, using it.
 *   claude_code  a warm console; a line written by hand grows on its screen
 *   codex        a cool terminal over a stacked code block, the code between braces
 *   agent        the agent alone, thinking (a thought bubble): no tool, through the API
 * The agent is drawn from the agent engine in its own look (color, eyes,
 * accessory) when one is given, the default look otherwise.
 * States: idle · working (the line writes / the code types / the agent looks
 * around and thinks) · off (not installed or computer offline: the screen goes
 * dark and the agent sleeps; the caller also desaturates).
 * Drawn in vector shapes on a 48×48 unit grid, at any scale (the agents' engine's
 * context subset, `Ctx2D`).
 */
import {
  drawAccessory,
  drawAgent,
  drawSleep,
  EYE_COLOR,
  gradientOf,
  idlePose,
  rgbOf,
  sleepPose,
  spriteBody,
} from "../agent/engine.js";

/** The grid's side, in units. */
export const BRAIN_GRID = 48;
export const BRAIN_KINDS = ["claude_code", "codex", "agent"];
export const BRAIN_STATES = ["idle", "working", "off"];

const N = BRAIN_GRID;
const TAU = Math.PI * 2;
const ALU = ["#fbfbf9", "#eeeeea", "#dcdcd7", "#c4c4be", "#a3a39d", "#7d7d77"];
/* Claude Code: warm paper frame, a warm dark screen, clay ink. */
const WARM = ["#fdfaf5", "#f5ede2", "#e8dccb", "#d2c1a9", "#ae977d", "#806b56"];
const WSCR = ["#1d1815", "#251f1a", "#30271f"];
const CLAY = { hi: "#f2a982", mid: "#d4744a", lo: "#9c4b2a" };
/* Codex: cool slate frame, a cold screen, mint and ice code. */
const COOL = ["#f7f9fb", "#eaeef2", "#d6dde4", "#b9c3cd", "#8f9ba8", "#67737f"];
const COOL_BACK = ["#eef2f5", "#e0e6eb", "#cbd3db", "#b1bbc6", "#8f9ba8", "#67737f"];
const CSCR = ["#0e1317", "#131a1f", "#19232a"];
const MINT = "#6fd6bf";
const ICE = "#9cc0d8";
const SLATE = "#5f7b90";

const hex = (c) => [1, 3, 5].map((i) => Number.parseInt(c.slice(i, i + 2), 16));
const mix = (a, b, f) => {
  const [x, y] = [hex(a), hex(b)];
  return `#${x
    .map((v, i) =>
      Math.round(v + (y[i] - v) * f)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
};

function painter(ctx) {
  const rr = (x, y, w, h, r, c) => {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
  };
  const el = (cx, cy, rx, ry, c) => {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU);
    ctx.fill();
  };
  const within = (x, y, w, h, r, draw) => {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.clip();
    draw();
    ctx.restore();
  };
  /* Bands from top to bottom between two tones, slightly overlapped so no seam shows. */
  const bands = (x, y, w, h, a, b, steps = 10) => {
    for (let i = 0; i < steps; i++) {
      ctx.fillStyle = mix(a, b, (i + 0.5) / steps);
      ctx.fillRect(x, y + (i * h) / steps, w, h / steps + 0.35);
    }
  };
  const line = (pts, c, width) => {
    ctx.strokeStyle = c;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    pts.forEach(([x, y], i) => {
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    });
    ctx.stroke();
  };
  return { ctx, rr, el, within, bands, line };
}

/* A soft floor shadow: stacked ellipses, darkest in the middle. */
function shadow(p, cx, y, w, dark) {
  const a = dark ? 0.28 : 0.07;
  for (const [k, f] of [
    [1, 1],
    [0.8, 1.1],
    [0.55, 1.2],
  ])
    p.el(cx, y + 0.9, w * k, 0.9 * f, `rgba(${dark ? "0,0,0" : "23,23,22"},${a})`);
}

/* A window: a rounded frame lit from the top, three title dots; returns the screen box. */
function windowFrame(p, x, y, w, h, tones) {
  p.rr(x, y, w, h, 2.2, tones[3]);
  p.within(x + 0.5, y + 0.5, w - 1, h - 1, 1.9, () => p.bands(x, y, w, h, tones[0], tones[2]));
  for (const k of [0, 1, 2]) p.el(x + 3.5 + k * 2, y + 2.6, 0.6, 0.6, tones[3 + (k === 0 ? 1 : 0)]);
  return { sx: x + 2, sy: y + 5, sw: w - 4, sh: h - 7 };
}

const screenFill = (p, s, tones, state) =>
  p.within(s.sx, s.sy, s.sw, s.sh, 1, () =>
    p.bands(s.sx, s.sy, s.sw, s.sh, tones[0], state === "off" ? tones[1] : tones[2]),
  );

/* Claude Code's screen: a prompt, some output, and a line written by hand (it grows while working). */
function ccScreen(p, s, state, t) {
  screenFill(p, s, WSCR, state);
  if (state === "off") return;
  const x = s.sx + 2.2;
  const y = s.sy + 2;
  p.line(
    [
      [x, y],
      [x + 1.2, y + 1.2],
      [x, y + 2.4],
    ],
    CLAY.mid,
    0.6,
  );
  p.rr(x + 3, y + 0.8, Math.min(9, s.sw - 9), 0.8, 0.4, "rgba(245,237,226,.72)");
  p.rr(x, y + 5, Math.min(15, s.sw - 6), 0.8, 0.4, "rgba(174,151,125,.55)");
  p.rr(x, y + 7, Math.min(11, s.sw - 6), 0.8, 0.4, "rgba(174,151,125,.55)");
  if (state === "idle" && t % 1.6 < 0.9) p.rr(x + 4 + Math.min(9, s.sw - 9), y, 1.2, 2.6, 0.3, CLAY.mid);
  const base = s.sy + s.sh - 4.5;
  const full = s.sw - 7;
  const len = state === "working" ? 3 + ((t * 7) % (full - 2)) : full - 4;
  const pts = [];
  for (let i = 0; i <= len; i += 0.5) pts.push([x + i, base + Math.sin(i * 0.75) * 1.3]);
  p.line(pts, CLAY.hi, 0.75);
  const tip = pts[pts.length - 1] ?? [x, base];
  if (state === "working" && t % 0.5 < 0.3) p.rr(tip[0] + 1.6, base - 1.4, 0.8, 2.8, 0.3, CLAY.mid);
}

/* Codex's screen: braces, indented code that types in while working, a cursor. */
function brace(p, x, y, h, right) {
  const d = right ? -1 : 1;
  const m = y + h / 2;
  p.ctx.strokeStyle = MINT;
  p.ctx.lineWidth = 0.7;
  p.ctx.lineCap = "round";
  p.ctx.lineJoin = "round";
  p.ctx.beginPath();
  p.ctx.moveTo(x + 2.2 * d, y);
  p.ctx.quadraticCurveTo(x + 0.8 * d, y, x + 0.8 * d, y + 1.6);
  p.ctx.lineTo(x + 0.8 * d, m - 1);
  p.ctx.quadraticCurveTo(x + 0.8 * d, m, x, m);
  p.ctx.quadraticCurveTo(x + 0.8 * d, m, x + 0.8 * d, m + 1);
  p.ctx.lineTo(x + 0.8 * d, y + h - 1.6);
  p.ctx.quadraticCurveTo(x + 0.8 * d, y + h, x + 2.2 * d, y + h);
  p.ctx.stroke();
}
function cxScreen(p, s, state, t) {
  screenFill(p, s, CSCR, state);
  if (state === "off") return;
  const top = s.sy + Math.floor((s.sh - 11) / 2);
  brace(p, s.sx + 2.2, top + 0.5, 10, false);
  brace(p, s.sx + s.sw - 2.2, top + 0.5, 10, true);
  const lines = [
    [0, 9, ICE],
    [2, 11, SLATE],
    [2, 7, MINT],
    [4, 8, SLATE],
    [0, 5, ICE],
  ];
  const x0 = s.sx + 8;
  const maxw = s.sw - 16;
  const typed = (t * 3.2) % (lines.length + 2);
  let end = null;
  lines.forEach(([ind, len, c], i) => {
    let L = Math.min(len, maxw - ind);
    if (state === "working") {
      const k = typed - i;
      if (k <= 0) return;
      if (k < 1) L = Math.max(1, L * k);
    }
    const y = top + 1 + i * 2;
    p.rr(x0 + ind, y, L, 0.85, 0.42, c);
    end = [x0 + ind + L + 0.8, y];
  });
  if (end && (state === "working" || t % 1.6 < 0.9)) p.rr(end[0], end[1] - 0.8, 0.8, 2.2, 0.3, MINT);
}

/* Idle: blinks, glances a little. Working: looks around (or at its tool). Off: asleep. */
function poseFor(state, t, seed = 0, toward = null) {
  if (state === "off") return sleepPose(t, seed);
  const ip = idlePose(t, seed, { active: state === "working", expressions: [] });
  const k = state === "working" ? 0.11 : 0.05;
  let look = [ip.turn[0] * k, ip.turn[1] * k * 0.7];
  let turn = ip.turn.map((v) => v * (state === "working" ? 0.6 : 0.3));
  if (toward) {
    // Keeps its eyes on the tool, glancing back now and then.
    const glance = state === "working" && (t + seed) % 4 > 3.2;
    look = glance
      ? [0.02, -0.02]
      : [toward[0] * 0.09, toward[1] * 0.05 + (state === "working" ? 0.02 * Math.sin(t * 6) : 0)];
    turn = glance ? [0.1, 0] : toward.map((v) => v * 0.55);
  }
  return { look, turn, blink: ip.blink };
}

/*
 * How an agent is painted where the app has its paintings (ADR 0280): `drawOrbi` from agent/painted, handed in by the
 * app (brain/live.ts) so this file keeps one import. Plain pages without it draw the engine's planet.
 */
let orbi = null;
export function setPortraitOrbi(fn) {
  orbi = fn;
}

/* The agent as the app draws it: its painting, asleep while off; the engine's planet with its accessory without one. */
function agentAt(p, x, y, s, me, state, t, seed, toward) {
  const sleeping = state === "off";
  const pose = poseFor(state, t, seed, toward);
  const planet = () =>
    drawAgent(p.ctx, x, y, s, {
      color: me.color,
      eyes: sleeping ? undefined : me.eyes || "round",
      pose,
      after: (g, side, frame) => {
        if (me.accessory && me.accessory !== "none")
          drawAccessory(g, side, me.accessory, frame, t, state === "working");
        if (sleeping) drawSleep(g, side, frame, EYE_COLOR, t);
      },
    });
  if (orbi) orbi(p.ctx, x, y, s, { color: me.color, pose, sleeping, working: state === "working" }, planet);
  else planet();
}

/* A soft glow behind the thinking agent, in its own color. */
function halo(p, cx, cy, r, dark, color) {
  const [, bottom] = gradientOf(color);
  const [R, G, B] = rgbOf(bottom);
  for (const [k, a] of [
    [1, dark ? 0.08 : 0.1],
    [0.75, dark ? 0.1 : 0.12],
    [0.5, dark ? 0.12 : 0.14],
  ])
    p.el(cx, cy, r * k, r * k, `rgba(${R},${G},${B},${a})`);
}

/* A thought bubble with three dots; while working one dot after the other lights up. */
function bubble(p, x, y, state, t, color) {
  if (state === "off") return;
  const w = 14;
  const h = 8;
  p.rr(x, y, w, h, 4, ALU[3]);
  p.rr(x + 0.5, y + 0.5, w - 1, h - 1, 3.5, "#ffffff");
  p.el(x + 1.2, y + h + 1.6, 1.2, 1.2, ALU[3]);
  p.el(x + 1.2, y + h + 1.6, 0.8, 0.8, "#ffffff");
  p.el(x - 0.3, y + h + 4.3, 0.6, 0.6, ALU[4]);
  const on = Math.floor(t * 3) % 3;
  for (let i = 0; i < 3; i++)
    p.el(
      x + 4 + i * 3,
      y + 4,
      1,
      1,
      state === "working" && i === on ? spriteBody(color) : ALU[state === "working" ? 3 : 4],
    );
}

const bobAt = (state, t, phase = 0) => (state === "working" ? Math.min(0, -Math.sin(t * 5 + phase)) * 0.8 : 0);

const DRAW = {
  claude_code(p, state, dark, t, me) {
    shadow(p, 23, 40, 21, dark);
    const s = windowFrame(p, 2, 7, 33, 31, WARM);
    ccScreen(p, s, state, t);
    agentAt(p, 31.5, 27.5 + bobAt(state, t), 13.5, me, state, t, 2, [-1, -0.3]);
  },
  codex(p, state, dark, t, me) {
    shadow(p, 23, 40, 21, dark);
    windowFrame(p, 6, 3, 31, 28, COOL_BACK);
    const s = windowFrame(p, 2, 8, 32, 30, COOL);
    cxScreen(p, s, state, t);
    agentAt(p, 31.5, 27.5 + bobAt(state, t, 1), 13.5, me, state, t, 3, [-1, -0.3]);
  },
  agent(p, state, dark, t, me) {
    // A painting carries its own light: the glow is the planet's.
    if (state !== "off" && !orbi) halo(p, 22, 25, 20, dark, me.color);
    shadow(p, 23, 39, 14, dark);
    agentAt(p, 11.5, 15.5 + bobAt(state, t), 22, me, state, t, 1, null);
    bubble(p, 33, 2, state, t, me.color);
  },
};

/**
 * Draws an engine's portrait on `ctx`, in units of the 48×48 grid (scale the context to the size shown). Clears
 * the grid first where the context can. `agentLook` is the agent's own look ({ color, eyes, accessory }); without
 * it, the default agent (sky, round eyes).
 */
export function drawBrain(ctx, kind, state, { dark = false, t = 0, agentLook } = {}) {
  ctx.clearRect?.(0, 0, N, N);
  const draw = DRAW[kind] ?? DRAW.agent;
  const st = BRAIN_STATES.includes(state) ? state : "idle";
  draw(painter(ctx), st, dark, t, agentLook ?? {});
}
