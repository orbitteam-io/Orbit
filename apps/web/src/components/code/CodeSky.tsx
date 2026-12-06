import { agentTones, isDarkSurface, mix, PixelSky, type SkyOptions, softTones, spriteTone } from "@cyryx-orbit/ui";
import { type CSSProperties, useEffect, useMemo, useRef } from "react";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";

/*
 * The Code page's skies (ADR 0215), the agent page's fine sky (`agentCoverOptions`): 2 px pixels, only the light tones
 * of the agents' blue in light, the surface rising into it in dark, a few faint pixel agents drifting. Decorative, as
 * every sky is: what it says is said in words beside it.
 */

const S = Math.sin;

/** Light: the agents' blue from mid to near white, then the surface itself (so the sky ends with no seam). */
function fineTones(surface: string) {
  if (isDarkSurface(surface)) return { dark: true, tones: softTones("sky", surface) };
  const light = agentTones("sky").slice(3);
  return { dark: false, tones: [...light, mix(light[light.length - 1] ?? surface, surface, 0.6), surface] };
}

const smooth = (from: number, v: number) => {
  const s = Math.max(0, Math.min(1, (v - from) / (1 - from)));
  return s * s * (3 - 2 * s);
};

function fineSky(field: (u: number, v: number, t: number, dark: boolean) => number, extra: Partial<SkyOptions> = {}) {
  // Read with the tones on each frame (the theme can change), before the field is drawn.
  let dark = false;
  const options: SkyOptions = {
    pixel: 2,
    surface: "--pane",
    palette: (surface) => {
      const fine = fineTones(surface);
      dark = fine.dark;
      return fine.tones;
    },
    body: spriteTone("sky"),
    near: 0,
    faint: 1,
    light: 0,
    sprites: { area: 10_560, max: 8 },
    base: (u, v, t) => field(u, v, t, dark),
    ...extra,
  };
  return options;
}

/** The home's sky, the whole stage: the color high up in dark, lighter toward the floor in light. */
export function CodeHomeSky() {
  return <CodeSpace />;
}

/**
 * The foot of a session's conversation: a light sky rising from its floor behind the composer, which stands on it as
 * the home's does on its sky. Lower and quieter than the panel's horizon, with no pixel agents: someone types there.
 */
export function CodeDockSky() {
  const options = useMemo(
    () =>
      fineSky(
        (u, v, t, dark) => {
          const top = 0.32 + 0.08 * S(u * 3.1 + t * 0.15) + 0.04 * S(u * 7.7 - t * 0.1);
          const e = smooth(top, v) ** 1.6;
          const wave = 0.03 * S(u * 4 + t * 0.5) * e * e;
          return dark ? Math.max(0, 0.44 * e + wave) : Math.min(1, 1 - 0.62 * e + wave);
        },
        // Where it has no pixel, what is behind shows: no band of the surface's color over the conversation.
        { sprites: 0, seeThrough: true },
      ),
    [],
  );
  return (
    <div className="code-dock-sky" aria-hidden="true">
      <PixelSky options={options} />
    </div>
  );
}

/**
 * The foot of a session's side panel: the sky rises from the bottom with no edge, behind what the panel shows. Its top
 * third is the bare surface; the contour moves like slow hills (never a straight line where it starts), and a pool of
 * light sits behind whoever stands on it (bottom left).
 */
export function CodeHorizon() {
  const options = useMemo(
    () =>
      fineSky(
        (u, v, t, dark) => {
          const top = 0.3 + 0.1 * S(u * 3.1 + t * 0.15) + 0.05 * S(u * 7.7 - t * 0.1);
          const e = smooth(top, v) ** 1.5;
          const wave = 0.04 * S(u * 4 + t * 0.5) * e * e;
          const pool = Math.exp(-(((u - 0.08) * 1.4) ** 2 + (v - 0.9) ** 2) / 0.06) * e;
          return dark ? Math.max(0, 0.58 * e + wave + 0.14 * pool) : Math.min(1, 1 - 0.82 * e + wave + 0.7 * pool);
        },
        { sprites: { area: 9_000, max: 4 }, ceil: 0.55 },
      ),
    [],
  );
  return <PixelSky options={options} />;
}

/**
 * The screen's stage: the bare surface at the top, under its bar, and the sky rising toward the foot behind the screen
 * (its contour moves like slow hills, never a straight line where it starts).
 */
export function CodeScreenSky() {
  const options = useMemo(
    () =>
      fineSky(
        (u, v, t, dark) => {
          const top = 0.14 + 0.08 * S(u * 2.7 + t * 0.12) + 0.04 * S(u * 6.1 - t * 0.09);
          const e = smooth(top, v) ** 1.3;
          const wave = 0.04 * S(u * 4 + t * 0.5) * e;
          return dark ? Math.max(0, 0.6 * e + wave) : Math.min(1, 1 - 0.8 * e + wave);
        },
        // No agents drifting here: the screen is what to look at, and the line under it is read over the sky.
        { sprites: { area: 12_000, max: 0 }, ceil: 0.55 },
      ),
    [],
  );
  return <PixelSky options={options} />;
}

/** Code's own small marks, rising slowly from the horizon like sparks (decoration, the same in every language). */
const MOTES = [
  { c: "{ }", x: "12%", d: "0s", s: "19s" },
  { c: "</>", x: "24%", d: "-7s", s: "23s" },
  { c: ";", x: "37%", d: "-3s", s: "17s" },
  { c: "=>", x: "63%", d: "-11s", s: "21s" },
  { c: "#", x: "76%", d: "-5s", s: "25s" },
  { c: "( )", x: "88%", d: "-14s", s: "20s" },
];

type Star = { x: number; y: number; r: number; phase: number; speed: number; warm: boolean };

/**
 * The Code home's deep space (ADR 0215): a field of stars that breathe, two slow nebulae behind them and, now and then,
 * one shooting star crossing the upper sky. Light reads as a pale dawn sky with ink stars. Drawn on one canvas at the
 * screen's density; with reduced motion the stars stand still and nothing crosses. Decoration only.
 */
export function CodeSpace() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const reduced = usePrefersReducedMotion();
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    let stars: Star[] = [];
    let w = 0;
    let h = 0;
    let seed = 20261204;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const size = () => {
      const box = el.getBoundingClientRect();
      const d = Math.min(window.devicePixelRatio || 1, 2);
      w = box.width;
      h = box.height;
      el.width = Math.round(w * d);
      el.height = Math.round(h * d);
      ctx.setTransform(d, 0, 0, d, 0, 0);
      seed = 20261204;
      const n = Math.round((w * h) / 2400);
      stars = Array.from({ length: n }, () => ({
        x: rnd() * w,
        y: rnd() * h,
        r: rnd() < 0.92 ? 0.35 + rnd() * 0.75 : 1.1 + rnd() * 0.9,
        phase: rnd() * Math.PI * 2,
        speed: 0.4 + rnd() * 1.2,
        warm: rnd() < 0.12,
      }));
    };
    const dark = () => document.documentElement.dataset.theme !== "light";
    let shot: { x: number; y: number; t0: number } | null = null;
    let nextShot = performance.now() + 2600;
    let frame = 0;
    const draw = (now: number) => {
      ctx.clearRect(0, 0, w, h);
      const night = dark();
      const t = now / 1000;
      for (const s of stars) {
        const a = reduced ? 0.6 : 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(t * s.speed + s.phase));
        const ink = night ? (s.warm ? "255,214,170" : "235,240,255") : s.warm ? "190,120,60" : "60,80,150";
        ctx.fillStyle = `rgba(${ink},${(night ? a : a * 0.55).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
        if (s.r > 1.4 && night) {
          ctx.fillStyle = `rgba(${ink},${(a * 0.12).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.r * 4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (!reduced) {
        if (!shot && now > nextShot)
          shot = { x: w * (0.15 + Math.random() * 0.5), y: h * (0.05 + Math.random() * 0.25), t0: now };
        if (shot) {
          const k = (now - shot.t0) / 900;
          if (k >= 1) {
            shot = null;
            nextShot = now + 5000 + Math.random() * 7000;
          } else {
            const len = 120;
            const hx = shot.x + k * 320;
            const hy = shot.y + k * 130;
            const g = ctx.createLinearGradient(hx - len, hy - len * 0.4, hx, hy);
            const ink = night ? "255,255,255" : "47,107,255";
            const fade = Math.sin(Math.PI * k);
            g.addColorStop(0, `rgba(${ink},0)`);
            g.addColorStop(1, `rgba(${ink},${(0.85 * fade).toFixed(3)})`);
            ctx.strokeStyle = g;
            ctx.lineWidth = 1.4;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(hx - len, hy - len * 0.4);
            ctx.lineTo(hx, hy);
            ctx.stroke();
          }
        }
        frame = requestAnimationFrame(draw);
      }
    };
    size();
    const ro = new ResizeObserver(() => {
      size();
      if (reduced) draw(performance.now());
    });
    ro.observe(el);
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [reduced]);
  return (
    <div className="code-space">
      <span className="code-space__nebula code-space__nebula--a" />
      <span className="code-space__nebula code-space__nebula--b" />
      <canvas ref={canvas} className="code-space__stars" />
      <span className="code-space__horizon" />
      <span className="code-space__motes">
        {MOTES.map((m) => (
          <span key={m.c} className="code-space__mote" style={{ "--x": m.x, "--d": m.d, "--s": m.s } as CSSProperties}>
            {m.c}
          </span>
        ))}
      </span>
    </div>
  );
}
