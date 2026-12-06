/**
 * The connected computers' portraits, defined once.
 * Every place that shows a computer at 48 px and up draws it from here: the
 * computers list, the computer page, `/conectar`, the agent's computer, the
 * desktop app, and plain HTML pages that import this file as is (so it stays
 * plain JavaScript with types in portrait.d.ts and no imports).
 *
 * Our own drawings, never the vendors' marks: each system is told apart by its
 * device and what its screen shows.
 *   mac      an aluminum laptop with the screen notch; the screen shows space with a small planet agent
 *   windows  a light monitor on a stand; a window and a taskbar over the sky
 *   linux    a server tower: drive bays, vents, a green light (most Linux machines are servers)
 *   android  a phone with a silver rail and a punch-hole camera (a phone reached through a computer)
 *   iphone   a phone with a darker rail, rounder corners and the island
 * The screen goes dark when the computer is offline and dims when it's paused.
 * Drawn in vector shapes on a 48×48 unit grid, at any scale. The context subset is the agents' engine's
 * (`Ctx2D`: paths, round rectangles, ellipses, solid fills), so the phone replays it on Skia as it does agents.
 */

/** The grid's side, in cells. */
export const COMPUTER_GRID = 48;
export const COMPUTER_KINDS = ["mac", "windows", "linux"];
/** Phones people plug into a computer: drawn by the same engine, told apart by the camera and the rail. */
export const PHONE_KINDS = ["android", "iphone"];
export const COMPUTER_STATES = ["online", "paused", "offline"];
/**
 * The columns each drawing covers, shadow included, in every state and frame: [first, count]. A portrait's box
 * is this wide, so its drawing meets the row's edge like any other lead (the tower is half the grid's width).
 */
export const COMPUTER_ART = {
  mac: [3, 42],
  windows: [4, 40],
  linux: [12, 25],
  android: [13, 23],
  iphone: [13, 23],
};
/**
 * The rows each drawing covers, in every state and frame: [first, count]. The box keeps the whole grid's height, so
 * a row that starts text at a picture's top (`.ac-faceline`) starts it at the drawing's first row instead.
 */
export const COMPUTER_ROWS = { mac: [6, 33], windows: [5, 39], linux: [3, 42], android: [4, 42], iphone: [4, 42] };

const N = COMPUTER_GRID;
const TAU = Math.PI * 2;
const ALU = ["#fbfbf9", "#eeeeea", "#dcdcd7", "#c4c4be", "#a3a39d", "#7d7d77"];
const GRAPHITE = ["#3a3a37", "#262624", "#161615"];
/* Space from the deep top to a violet glow at the bottom. */
const SPACE = ["#05081a", "#0a1230", "#121d47", "#1f2a66", "#33378a", "#4d429c", "#6d55b4"];
const NIGHT = ["#141413", "#1b1b1a", "#222220"];
/* A dark screen on a dark surface: a step lighter than the surface, so the switched-off computer keeps its shape. */
const NIGHT_ON_DARK = ["#2a2a28", "#323230", "#3b3b38"];
const OK = "#5fc48a";
const WARN = "#e0a84a";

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
/* A tone along a ramp, 0 to 1, blended between its stops. */
const along = (tones, v) => {
  const k = Math.max(0, Math.min(1, v)) * (tones.length - 1);
  const lo = Math.min(tones.length - 2, Math.floor(k));
  return mix(tones[lo], tones[lo + 1], k - lo);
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
  /* Inside a round rectangle only, for what `draw` paints. */
  const within = (x, y, w, h, r, draw) => {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.clip();
    draw();
    ctx.restore();
  };
  /* Bands of a ramp from top to bottom (`f(v)`, 0 to 1), slightly overlapped so no seam shows between them. */
  const bands = (x, y, w, h, tones, f, steps = 14) => {
    for (let i = 0; i < steps; i++) {
      ctx.fillStyle = along(tones, f((i + 0.5) / steps));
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

/* What a screen shows: space (deep at the top, a glow at the bottom, a few stars that twinkle), dark when off. */
function screen(p, x, y, w, h, r, state, t, dark) {
  p.within(x, y, w, h, r, () => {
    if (state === "offline") {
      const tones = dark ? NIGHT_ON_DARK : NIGHT;
      p.bands(x, y, w, h, tones, (v) => 0.2 + 0.5 * v);
      // A faint sheen across the glass.
      p.ctx.fillStyle = "rgba(255,255,255,.04)";
      p.ctx.beginPath();
      p.ctx.moveTo(x, y);
      p.ctx.lineTo(x + w * 0.55, y);
      p.ctx.lineTo(x + w * 0.25, y + h);
      p.ctx.lineTo(x, y + h);
      p.ctx.closePath();
      p.ctx.fill();
      return;
    }
    p.bands(x, y, w, h, SPACE, (v) => 0.05 + 0.8 * v * v * v);
    // The glow rising from the bottom, breathing slowly.
    const glow = 0.22 + 0.06 * Math.sin(t * 1.3);
    p.el(x + w * 0.5, y + h * 1.05, w * 0.7, h * 0.45, `rgba(109,85,180,${glow.toFixed(3)})`);
    p.el(x + w * 0.5, y + h * 1.08, w * 0.4, h * 0.25, `rgba(160,130,230,${(glow * 0.6).toFixed(3)})`);
    // Stars at fixed places in the upper half, each twinkling on its own beat.
    const count = Math.max(3, Math.round((w * h) / 70));
    for (let n = 0; n < count; n++) {
      const sx = x + ((n * 7 + 3) % Math.max(1, Math.floor(w))) + 0.5;
      const sy = y + ((n * 5 + 1) % Math.max(1, Math.floor(h * 0.6))) + 0.5;
      const a = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t * 2.2 + n * 1.7));
      p.el(sx, sy, 0.38, 0.38, `rgba(230,236,255,${a.toFixed(3)})`);
    }
    if (state === "paused") {
      p.ctx.fillStyle = "rgba(20,20,19,.5)";
      p.ctx.fillRect(x, y, w, h);
    }
  });
}

/* The brand's agent as a small planet: a round amber body lit from the top left, a ring across it, dark eyes (they
   close while paused). (x, y) is the top left of its 5×5 box. */
function agent(p, x, y, state, t) {
  const bob = state === "online" ? Math.sin(t * 2) * 0.45 : 0;
  const cx = x + 2.5;
  const cy = y + 2.5 + bob;
  const r = 2.5;
  const ctx = p.ctx;
  const ring = (front) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-0.28);
    ctx.strokeStyle = "rgba(251,230,166,.9)";
    ctx.lineWidth = 0.55;
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 1.65, r * 0.42, 0, front ? 0 : Math.PI, front ? Math.PI : TAU);
    ctx.stroke();
    ctx.restore();
  };
  ring(false);
  p.el(cx, cy, r, r, "#f2c14e");
  p.within(cx - r, cy - r, r * 2, r * 2, r, () => {
    p.el(cx + r * 0.35, cy + r * 0.45, r * 1.05, r * 1.05, "#c99a2e");
    p.el(cx - r * 0.1, cy - r * 0.05, r * 0.95, r * 0.95, "#f2c14e");
    p.el(cx - r * 0.45, cy - r * 0.5, r * 0.45, r * 0.38, "rgba(251,230,166,.85)");
  });
  ring(true);
  const eye = "#2a1d07";
  const closed = state !== "online" || t % 4 > 3.85;
  for (const dx of [-0.85, 0.85]) {
    if (closed) p.rr(cx + dx - 0.42, cy - 0.05, 0.84, 0.32, 0.16, eye);
    else p.el(cx + dx, cy - 0.15, 0.36, 0.5, eye);
  }
}

const light = (state) => (state === "offline" ? ALU[4] : state === "paused" ? WARN : OK);
/* A status light: the lit one with a soft halo. */
function lamp(p, x, y, state, r = 0.6) {
  const c = light(state);
  if (state === "online") p.el(x, y, r * 2.2, r * 2.2, "rgba(95,196,138,.22)");
  p.el(x, y, r, r, c);
}

/* The phones' shared body, standing on its foot (cols 14..33, rows 4..43): a metal rail lit from the top left, a
   black bezel, the rounded screen. `rail` is [lit, turning, shaded]. */
const PHONE = { x: 14, y: 4, w: 20, h: 40 };
function phone(p, state, dark, t, rail, r) {
  const { x: x0, y: y0, w, h } = PHONE;
  shadow(p, 24, y0 + h, 11, dark);
  p.rr(x0, y0, w, h, r, rail[0]);
  p.rr(x0 + 0.6, y0 + 0.6, w - 0.6, h - 0.6, r - 0.3, rail[2]);
  p.rr(x0 + 0.6, y0 + 0.6, w - 1.2, h - 1.2, r - 0.5, rail[1]);
  p.rr(x0 + 1, y0 + 1, w - 2, h - 2, r - 0.8, GRAPHITE[2]);
  screen(p, x0 + 2, y0 + 2, w - 4, h - 4, r - 2, state, t, dark);
  if (state === "offline") return;
  // The status bar (the time on the left, the battery on the right) and the home bar.
  p.rr(17, 6.9, 2.2, 0.9, 0.45, "rgba(255,255,255,.85)");
  p.rr(28.8, 6.9, 2.2, 0.9, 0.45, "rgba(255,255,255,.85)");
  p.rr(21, 40, 6, 0.8, 0.4, "rgba(255,255,255,.55)");
  agent(p, 21.5, 17, state, t);
}

const DRAW = {
  mac(p, state, dark, t) {
    shadow(p, 24, 37, 20.5, dark);
    // Lid: a graphite bezel with rounded corners, the screen inside, a thin lit edge.
    p.rr(7, 6, 34, 26, [2.2, 2.2, 0.6, 0.6], GRAPHITE[0]);
    p.rr(7.3, 6.3, 33.4, 25.7, [2, 2, 0.5, 0.5], GRAPHITE[2]);
    screen(p, 9, 8, 30, 22, 0.8, state, t, dark);
    if (state !== "offline") agent(p, 21.5, 18, state, t);
    p.rr(22, 7.4, 4, 2, [0, 0, 0.9, 0.9], GRAPHITE[2]); // the notch
    // Hinge and base: brushed aluminum, the thumb scoop in the front, rounded ends.
    p.rr(7, 31.6, 34, 1, 0.4, ALU[5]);
    p.rr(3, 32.4, 42, 3.6, [0.8, 0.8, 1.8, 1.8], ALU[2]);
    p.rr(3, 32.4, 42, 1.1, [0.8, 0.8, 0, 0], ALU[0]);
    p.rr(20, 32.4, 8, 1, [0, 0, 0.6, 0.6], ALU[3]);
    p.rr(5, 35.4, 38, 1.4, [0, 0, 0.7, 0.7], ALU[4]);
  },
  windows(p, state, dark, t) {
    shadow(p, 24, 42, 14, dark);
    // A light monitor: rounded frame with a thin edge, a deeper chin with a power light.
    p.rr(4, 5, 40, 28, 2, ALU[3]);
    p.rr(4.5, 5.4, 39, 27.1, 1.7, ALU[1]);
    p.rr(4.5, 5.4, 39, 1.2, [1.7, 1.7, 0, 0], ALU[0]);
    screen(p, 6, 7, 36, 22, 0.8, state, t, dark);
    if (state !== "offline") {
      p.within(6, 7, 36, 22, 0.8, () => {
        // A window over the sky, and the taskbar with its start mark.
        p.rr(11, 10, 17, 11, 1, "#ffffff");
        p.rr(11, 10, 17, 2, [1, 1, 0, 0], "#dfe3e8");
        p.el(25.2, 11, 0.45, 0.45, ALU[4]);
        p.el(26.6, 11, 0.45, 0.45, ALU[4]);
        for (const r of [14, 16, 18]) p.rr(13, r, r === 18 ? 8 : 12, 0.9, 0.45, "#c9ced6");
        p.ctx.fillStyle = "rgba(236,240,245,.92)";
        p.ctx.fillRect(6, 26, 36, 3);
        p.rr(8, 26.9, 1.2, 1.2, 0.3, "#2f6bff");
        p.rr(10.6, 27.1, 2.2, 0.8, 0.4, GRAPHITE[0]);
        p.rr(15, 27.1, 3, 0.8, 0.4, ALU[4]);
        p.rr(19, 27.1, 3, 0.8, 0.4, ALU[4]);
      });
      agent(p, 31.5, 16, state, t);
    }
    lamp(p, 39.5, 30.8, state, 0.5);
    // Neck and foot.
    p.ctx.fillStyle = ALU[2];
    p.ctx.beginPath();
    p.ctx.moveTo(21.5, 33);
    p.ctx.lineTo(26.5, 33);
    p.ctx.lineTo(27.2, 39.2);
    p.ctx.lineTo(20.8, 39.2);
    p.ctx.closePath();
    p.ctx.fill();
    p.rr(21.5, 33, 1.3, 6.2, 0.4, ALU[1]);
    p.rr(13, 39, 22, 3, [1.2, 1.2, 1.5, 1.5], ALU[2]);
    p.rr(13, 39, 22, 1, [1.2, 1.2, 0, 0], ALU[0]);
  },
  linux(p, state, dark, t) {
    shadow(p, 24, 43, 12, dark);
    // A server tower: light body shaded from the left, a darker side edge.
    p.rr(13, 3, 22, 40, 2.2, ALU[4]);
    p.within(13, 3, 22, 40, 2.2, () => {
      p.bands(13, 3, 21, 39.4, ALU, (v) => 0.1 + 0.2 * v, 8);
      p.ctx.fillStyle = ALU[0];
      p.ctx.fillRect(13, 3, 0.8, 40);
      p.ctx.fillStyle = ALU[3];
      p.ctx.fillRect(31, 3, 3, 39.4);
    });
    // Two drive bays with slots and a light each.
    for (const y of [7, 11]) {
      p.rr(16, y, 15, 3, 0.7, ALU[2]);
      p.rr(16, y, 15, 0.9, [0.7, 0.7, 0, 0], ALU[1]);
      p.rr(18, y + 1.3, 9, 0.8, 0.4, ALU[4]);
      const on = state === "online" && (t * 3 + y) % 2 > 0.7;
      p.el(29.4, y + 1.7, 0.55, 0.55, state === "offline" ? ALU[4] : on ? OK : "#2f7a4f");
    }
    // A small status screen: a prompt on black (the terminal, Linux's face).
    p.rr(16, 17, 15, 7, 1, state === "offline" ? NIGHT[1] : "#141413");
    if (state !== "offline") {
      p.line(
        [
          [18, 19],
          [19.4, 20.4],
          [18, 21.8],
        ],
        OK,
        0.6,
      );
      if (state === "online" ? t % 1 > 0.5 : true) p.rr(20.8, 21.3, 3, 0.8, 0.3, OK);
      p.rr(20.8, 19.1, 7, 0.7, 0.35, "rgba(95,196,138,.45)");
    }
    // Vents.
    for (let y = 27; y < 36; y += 2) for (let x = 16.5; x < 31; x += 2) p.el(x, y + 0.5, 0.42, 0.42, ALU[4]);
    // Power button and light.
    p.el(23, 39, 1.35, 1.35, ALU[3]);
    p.el(23, 39, 0.8, 0.8, ALU[1]);
    lamp(p, 27.5, 39.5, state, 0.55);
  },
  /* A modern Android phone: a silver rail, a punch-hole camera, app icons over a search bar, buttons on the right. */
  android(p, state, dark, t) {
    phone(p, state, dark, t, [ALU[3], ALU[4], ALU[5]], 4);
    p.el(24, 8, 0.9, 0.9, GRAPHITE[2]);
    if (state !== "offline") {
      for (const x of [17, 21, 25, 29]) p.rr(x, 31, 2, 2, 0.6, "#ffffff");
      p.rr(17, 35, 14, 2, 1, "rgba(255,255,255,.9)");
    }
    p.rr(34, 13, 0.9, 3, 0.4, ALU[5]);
    p.rr(34, 18, 0.9, 6, 0.4, ALU[5]);
  },
  /* An iPhone: a darker rail, rounder corners, the Dynamic Island, a dock, the action and volume buttons on the left. */
  iphone(p, state, dark, t) {
    phone(p, state, dark, t, [ALU[5], GRAPHITE[0], GRAPHITE[1]], 5);
    p.rr(21, 7, 6, 2, 1, GRAPHITE[2]);
    if (state !== "offline") {
      p.rr(16, 32, 16, 4, 1.4, "rgba(255,255,255,.25)");
      for (const x of [17, 21, 25, 29]) p.rr(x, 33, 2, 2, 0.6, "#ffffff");
    }
    p.rr(13.1, 11, 0.9, 2, 0.4, GRAPHITE[0]);
    p.rr(13.1, 14, 0.9, 4, 0.4, GRAPHITE[0]);
    p.rr(13.1, 19, 0.9, 4, 0.4, GRAPHITE[0]);
    p.rr(34, 15, 0.9, 6, 0.4, GRAPHITE[1]);
  },
};

/**
 * Draws a computer's portrait on `ctx`, in units of the 48×48 grid (scale the context to the size shown). Clears
 * the grid first where the context can. `t` is the time in seconds (the screen's glow and stars, the agent's bob
 * and blink, the drive lights); pass 0 for a still frame. `dark` deepens the floor shadow and lifts a switched-off
 * screen off the dark surface.
 */
export function drawComputer(ctx, kind, state, { dark = false, t = 0 } = {}) {
  ctx.clearRect?.(0, 0, N, N);
  const draw = DRAW[kind] ?? DRAW.linux;
  draw(painter(ctx), COMPUTER_STATES.includes(state) ? state : "offline", dark, t);
}
