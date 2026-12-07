/**
 * The top band's sky (ADR 0280): a strip of night that never looks the same for long. Bright stars twinkle under
 * everything, and one scene after another fades in and out over them: an aurora's curtains, drifting nebulae, a meteor
 * shower, a comet, the Milky Way turning, a far planet passing its sun. Scenes come in a random order, never the same
 * twice in a row. Only one canvas, drawn about 30 times a second while the band is on screen and the page visible; with
 * reduced motion one still frame. No pictures, no network: everything is drawn.
 */

export type SpaceScene = "aurora" | "nebula" | "meteors" | "comet" | "milkyway" | "eclipse";
export const SPACE_SCENES: readonly SpaceScene[] = ["aurora", "nebula", "meteors", "comet", "milkyway", "eclipse"];

/** How long a scene stays, and how long two scenes overlap as one fades into the next (seconds). */
export const SCENE_SECONDS = 16;
export const FADE_SECONDS = 3.5;

type Star = { x: number; y: number; r: number; p: number; s: number; hue: number };

/** A small steady random source, so a band drawn twice from the same seed looks the same (tests, still frames). */
function rng(seed: number) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The scene order: a shuffle of every scene, never starting with the one that ended the last round. */
export function sceneOrder(seed: number, rounds = 4): SpaceScene[] {
  const r = rng(seed);
  const out: SpaceScene[] = [];
  for (let k = 0; k < rounds; k++) {
    const round = [...SPACE_SCENES];
    for (let i = round.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [round[i], round[j]] = [round[j] as SpaceScene, round[i] as SpaceScene];
    }
    if (out.length && round[0] === out[out.length - 1]) round.push(round.shift() as SpaceScene);
    out.push(...round);
  }
  return out;
}

/** Which scenes show at `t` and how strongly (0..1): the current one, and the next while it fades in. */
export function scenesAt(order: readonly SpaceScene[], t: number): { scene: SpaceScene; weight: number }[] {
  const n = order.length;
  const k = Math.floor(t / SCENE_SECONDS);
  const into = t - k * SCENE_SECONDS;
  const now = order[((k % n) + n) % n] as SpaceScene;
  const next = order[(((k + 1) % n) + n) % n] as SpaceScene;
  const fade = Math.max(0, (into - (SCENE_SECONDS - FADE_SECONDS)) / FADE_SECONDS);
  const ease = fade * fade * (3 - 2 * fade);
  const out = [{ scene: now, weight: 1 - ease }];
  if (ease > 0) out.push({ scene: next, weight: ease });
  return out;
}

const TAU = Math.PI * 2;

export interface SpaceBand {
  /** Draws the band at `t` seconds (a still frame when the caller asks for one). */
  draw(t: number): void;
  /** The canvas changed size. */
  resize(): void;
}

/** Sets up a band on a canvas. `seed` picks the stars and the scene order. */
export function createSpaceBand(canvas: HTMLCanvasElement, seed = Math.floor(Math.random() * 1e9)): SpaceBand {
  const ctx = canvas.getContext("2d");
  const order = sceneOrder(seed);
  let W = 0;
  let H = 0;
  let stars: Star[] = [];
  let meteors: { x: number; y: number; t0: number; len: number; v: number }[] = [];
  let nextMeteor = 0;
  const r = rng(seed ^ 0x9e3779b9);

  function resize() {
    if (!ctx) return;
    const dpr = Math.min(2, typeof devicePixelRatio === "number" ? devicePixelRatio : 1);
    W = canvas.clientWidth;
    H = canvas.clientHeight;
    canvas.width = Math.max(1, Math.round(W * dpr));
    canvas.height = Math.max(1, Math.round(H * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const sr = rng(seed);
    stars = [];
    const count = Math.round((W * H) / 520);
    for (let i = 0; i < count; i++) {
      const big = sr() < 0.07;
      stars.push({
        x: sr() * W,
        y: sr() * H,
        r: big ? 1 + sr() * 0.7 : 0.3 + sr() * 0.6,
        p: sr() * TAU,
        s: 0.6 + sr() * 2.4,
        hue: sr() < 0.2 ? 30 : sr() < 0.5 ? 210 : 0,
      });
    }
  }

  function glow(x: number, y: number, rad: number, color: string, alpha: number) {
    if (!ctx || alpha <= 0) return;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, color.replace("A", String(alpha)));
    g.addColorStop(1, color.replace("A", "0"));
    ctx.fillStyle = g;
    ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }

  function drawStars(t: number, boost: number) {
    if (!ctx) return;
    for (const s of stars) {
      const tw = 0.5 + 0.5 * Math.sin(t * s.s + s.p);
      const a = Math.min(1, (0.25 + 0.75 * tw) * boost);
      ctx.fillStyle =
        s.hue === 30 ? `rgba(255,226,190,${a})` : s.hue === 210 ? `rgba(200,224,255,${a})` : `rgba(240,245,255,${a})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, TAU);
      ctx.fill();
      // The brightest catch a cross of light as they peak.
      if (s.r > 1 && tw > 0.82) {
        const k = (tw - 0.82) / 0.18;
        ctx.fillStyle = `rgba(210,230,255,${k * 0.8})`;
        const L = 2 + s.r * 2.5 * k;
        ctx.fillRect(s.x - L, s.y - 0.35, L * 2, 0.7);
        ctx.fillRect(s.x - 0.35, s.y - L, 0.7, L * 2);
      }
    }
  }

  function aurora(t: number, w: number) {
    if (!ctx) return;
    const bands = [
      { h: 150, a: 0.55, y: 0.7, f: 0.0016, sp: 0.6, amp: 9 },
      { h: 185, a: 0.45, y: 0.55, f: 0.0022, sp: -0.45, amp: 8 },
      { h: 275, a: 0.4, y: 0.75, f: 0.0012, sp: 0.3, amp: 10 },
      { h: 320, a: 0.28, y: 0.45, f: 0.0019, sp: -0.7, amp: 7 },
    ];
    bands.forEach((b, k) => {
      for (let px = 0; px < W; px += 3) {
        const w1 = Math.sin(px * b.f + t * b.sp + k);
        const w2 = Math.sin(px * b.f * 2.7 - t * b.sp * 1.5 + k * 2);
        const base = H * b.y + w1 * b.amp + w2 * b.amp * 0.4;
        const len = H * 0.3 + H * 0.35 * (0.5 + 0.5 * Math.sin(px * b.f * 3.1 + t * 0.7 + k));
        const lum = w * b.a * (0.3 + 0.7 * (0.5 + 0.5 * Math.sin(px * b.f * 1.7 + t * 0.45 + k * 1.3)) ** 2);
        const g = ctx.createLinearGradient(0, base - len, 0, base + 4);
        g.addColorStop(0, `hsla(${b.h + w2 * 18},95%,65%,0)`);
        g.addColorStop(0.75, `hsla(${b.h + w2 * 18},95%,65%,${lum})`);
        g.addColorStop(1, `hsla(${b.h + 30},95%,80%,0)`);
        ctx.fillStyle = g;
        ctx.fillRect(px, base - len, 3, len + 4);
      }
    });
  }

  function nebula(t: number, w: number) {
    const clouds = [
      { x: 0.18, y: 0.5, r: 0.55, c: "rgba(90,120,255,A)", s: 0.013 },
      { x: 0.45, y: 0.3, r: 0.45, c: "rgba(190,90,255,A)", s: -0.009 },
      { x: 0.7, y: 0.65, r: 0.6, c: "rgba(255,90,150,A)", s: 0.011 },
      { x: 0.9, y: 0.35, r: 0.4, c: "rgba(40,210,220,A)", s: -0.014 },
    ];
    for (const c of clouds) {
      const x = ((c.x + Math.sin(t * c.s * 6) * 0.05 + t * c.s * 0.2) % 1.2) * W;
      const rad = c.r * H * 3.2 * (1 + 0.08 * Math.sin(t * 0.3 + c.x * 9));
      glow(x, c.y * H, rad, c.c, 0.5 * w);
    }
  }

  function meteors_(t: number, w: number) {
    if (!ctx) return;
    if (t > nextMeteor) {
      meteors.push({ x: r() * W * 0.9, y: r() * H * 0.3 - 6, t0: t, len: 60 + r() * 90, v: 260 + r() * 260 });
      nextMeteor = t + 0.25 + r() * 0.7;
    }
    meteors = meteors.filter((m) => t - m.t0 < 1.1);
    for (const m of meteors) {
      const k = (t - m.t0) / 1.1;
      const hx = m.x + k * m.v;
      const hy = m.y + k * m.v * 0.22;
      const a = Math.sin(k * Math.PI) * w;
      const g = ctx.createLinearGradient(hx - m.len, hy - m.len * 0.22, hx, hy);
      g.addColorStop(0, "rgba(174,220,255,0)");
      g.addColorStop(1, `rgba(240,248,255,${a})`);
      ctx.strokeStyle = g;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(hx - m.len, hy - m.len * 0.22);
      ctx.lineTo(hx, hy);
      ctx.stroke();
      glow(hx, hy, 6, "rgba(220,240,255,A)", a * 0.8);
    }
  }

  function comet(t: number, w: number) {
    if (!ctx) return;
    const k = (t % SCENE_SECONDS) / SCENE_SECONDS;
    const hx = -80 + k * (W + 300);
    const hy = H * (0.25 + 0.3 * k);
    const tail = Math.min(260, W * 0.3);
    const g = ctx.createLinearGradient(hx - tail, hy - tail * 0.18, hx, hy);
    g.addColorStop(0, "rgba(120,200,255,0)");
    g.addColorStop(0.7, `rgba(160,220,255,${0.35 * w})`);
    g.addColorStop(1, `rgba(235,250,255,${0.9 * w})`);
    ctx.strokeStyle = g;
    ctx.lineCap = "round";
    for (const [lw, off] of [
      [5, 0],
      [2, -3],
      [1.5, 4],
    ] as const) {
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(hx - tail, hy - tail * 0.18 + off * 3);
      ctx.quadraticCurveTo(hx - tail * 0.4, hy - tail * 0.05 + off, hx, hy);
      ctx.stroke();
    }
    glow(hx, hy, 22, "rgba(200,240,255,A)", 0.9 * w);
    glow(hx, hy, 5, "rgba(255,255,255,A)", w);
  }

  function milkyway(t: number, w: number) {
    if (!ctx) return;
    // A band of dust and light across the sky, slowly sliding, with a galaxy turning in it.
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.rotate(-0.06);
    for (let i = 0; i < 26; i++) {
      const x = ((i / 26) * 1.4 - 0.7) * W + ((t * 6) % (W / 13));
      const yy = Math.sin(i * 1.7 + t * 0.05) * H * 0.12;
      glow(x, yy, H * (0.7 + 0.4 * Math.sin(i * 2.3)), i % 3 ? "rgba(150,170,255,A)" : "rgba(255,200,170,A)", 0.2 * w);
    }
    ctx.restore();
    const gx = W * 0.72;
    const gy = H * 0.45;
    ctx.save();
    ctx.translate(gx, gy);
    ctx.scale(1, 0.38);
    ctx.rotate(t * 0.12);
    for (let arm = 0; arm < 2; arm++)
      for (let i = 0; i < 40; i++) {
        const a = arm * Math.PI + i * 0.16;
        const rad = 3 + i * 1.3;
        glow(Math.cos(a) * rad, Math.sin(a) * rad, 5 + i * 0.2, "rgba(200,190,255,A)", (0.5 - i / 90) * w);
      }
    ctx.restore();
    glow(gx, gy, 14, "rgba(255,240,220,A)", 0.9 * w);
  }

  function eclipse(t: number, w: number) {
    if (!ctx) return;
    // A far planet drifts in front of its sun: the corona flares, a ring of light, then it moves on.
    const k = (t % SCENE_SECONDS) / SCENE_SECONDS;
    const sx = W * 0.62;
    const sy = H * 0.5;
    const R = H * 0.42;
    const px = sx + (k - 0.5) * R * 7;
    const cover = Math.max(0, 1 - Math.abs(px - sx) / (R * 2));
    glow(sx, sy, R * (5 + cover * 3), "rgba(255,200,140,A)", (0.45 + cover * 0.3) * w);
    glow(sx, sy, R * 1.6, "rgba(255,245,225,A)", 0.9 * w);
    // Rays of the corona.
    ctx.save();
    ctx.translate(sx, sy);
    ctx.globalAlpha = w * (0.25 + cover * 0.5);
    for (let i = 0; i < 12; i++) {
      ctx.rotate(TAU / 12);
      const L = R * (3 + 2 * Math.sin(t * 0.8 + i));
      const g = ctx.createLinearGradient(0, 0, L, 0);
      g.addColorStop(0, "rgba(255,230,200,0.8)");
      g.addColorStop(1, "rgba(255,230,200,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, -0.6, L, 1.2);
    }
    ctx.restore();
    ctx.globalAlpha = w;
    ctx.fillStyle = "#04060d";
    ctx.beginPath();
    ctx.arc(px, sy + R * 0.1, R * 1.05, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = `rgba(255,220,180,${0.6 * cover})`;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  const SCENES: Record<SpaceScene, (t: number, w: number) => void> = {
    aurora,
    nebula,
    meteors: meteors_,
    comet,
    milkyway,
    eclipse,
  };

  function draw(t: number) {
    if (!ctx || !W) return;
    ctx.clearRect(0, 0, W, H);
    const now = scenesAt(order, t);
    ctx.globalCompositeOperation = "lighter";
    for (const { scene, weight } of now) SCENES[scene](t, weight);
    ctx.globalCompositeOperation = "source-over";
    drawStars(t, now.some((s) => s.scene === "nebula" || s.scene === "milkyway") ? 1.15 : 1);
  }

  resize();
  return { draw, resize };
}
