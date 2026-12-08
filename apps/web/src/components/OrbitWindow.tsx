import type { AgentAppearance } from "@cyryx-orbit/ui";
import { type CSSProperties, type MutableRefObject, type ReactNode, useEffect, useRef } from "react";
import { AgentAvatar } from "./AgentAvatar";
import "./orbit-window.css";

/**
 * The window onto a team's system that sits beside sign-in and the first steps: a star field drifting at three
 * depths, a sun, tilted orbits and the agents as worlds riding them, all leaning a little toward the pointer.
 * `lit` lights that many orbits from the inside out (each step of a flow lights one more), `worlds` shows that many
 * agents, `zoom` moves the camera. Drawn for the eye only: it says nothing a screen reader needs.
 */
export function OrbitWindow({
  lit = 0,
  worlds = WORLDS.length,
  zoom = "wide",
  top,
  caption,
}: {
  lit?: number;
  worlds?: number;
  zoom?: "wide" | "near" | "turn";
  /** The corner's mark (the logo). */
  top?: ReactNode;
  /** A title and a line at the window's foot, under the system. */
  caption?: { title: string; text: string };
}) {
  const pointer = usePointer();
  return (
    // The picture is decoration; only what sits at its top (the product's mark, with its name) is read out.
    <section className="ow">
      <div className="ow__neb" aria-hidden="true" />
      <Stars pointer={pointer} />
      {top && <span className="ow__top">{top}</span>}
      <System lit={lit} worlds={worlds} zoom={zoom} pointer={pointer} />
      {caption && (
        <div className="ow__cap" key={caption.title} aria-hidden="true">
          <b>{caption.title}</b>
          <span>{caption.text}</span>
        </div>
      )}
    </section>
  );
}

/** The agents riding the orbits: their look, the glow around them. */
const WORLDS: { look: AgentAppearance; glow: string }[] = [
  { look: { color: "violet", eyes: "happy", world: "ring" }, glow: "#8b6cff" },
  { look: { color: "teal", eyes: "round", world: "ocean" }, glow: "#2ec4b6" },
  { look: { color: "rose", eyes: "dots", world: "nebula" }, glow: "#ff5c8a" },
  { look: { color: "amber", eyes: "wide", world: "desert" }, glow: "#ffb547" },
  { look: { color: "green", eyes: "sleepy", world: "crystal" }, glow: "#3ccf7a" },
];
/** The orbits' widths on a 640 square, and how far they lean back. */
const RINGS = [230, 350, 476, 600];
const TILT = 0.42;
/** Each world: its ring, where it starts (radians), seconds per turn, its size. */
const ORBITS = [
  [0, -1.9, 24, 44],
  [1, 0.4, 36, 54],
  [2, 2.5, 50, 50],
  [3, 1.2, 68, 46],
  [3, 4.1, 68, 40],
] as const;

const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The pointer from the window's centre (-0.5…0.5), eased, plus a slow drift so the scene breathes when nobody moves. */
export function usePointer() {
  const pointer = useRef({ x: 0, y: 0 });
  useEffect(() => {
    if (still()) return;
    const target = { x: 0, y: 0 };
    const move = (e: PointerEvent) => {
      target.x = e.clientX / innerWidth - 0.5;
      target.y = e.clientY / innerHeight - 0.5;
    };
    addEventListener("pointermove", move);
    let raf = 0;
    const t0 = performance.now();
    const ease = (now: number) => {
      const t = (now - t0) / 1000;
      const tx = target.x + Math.sin(t * 0.21) * 0.12;
      const ty = target.y + Math.cos(t * 0.17) * 0.1;
      const p = pointer.current;
      pointer.current = { x: p.x + (tx - p.x) * 0.04, y: p.y + (ty - p.y) * 0.04 };
      raf = requestAnimationFrame(ease);
    };
    raf = requestAnimationFrame(ease);
    return () => {
      removeEventListener("pointermove", move);
      cancelAnimationFrame(raf);
    };
  }, []);
  return pointer;
}

/** Three layers of stars that drift at their depth and twinkle, and now and then a shooting star. */
export function Stars({ pointer }: { pointer: MutableRefObject<{ x: number; y: number }> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext?.("2d");
    if (!c || !ctx) return;
    const dpr = devicePixelRatio || 1;
    let w = 0;
    let h = 0;
    const fit = () => {
      w = c.clientWidth;
      h = c.clientHeight;
      c.width = w * dpr;
      c.height = h * dpr;
    };
    fit();
    const sized = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
    sized?.observe(c);
    let seed = 7;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const stars = Array.from({ length: 260 }, () => ({
      x: rnd(),
      y: rnd(),
      z: rnd() ** 2,
      p: rnd() * 6.28,
      s: 0.5 + rnd() * 1.6,
    }));
    let shoot: { x: number; y: number; t: number } | null = null;
    let next = 2.5;
    let raf = 0;
    const t0 = performance.now();
    const calm = still();
    const draw = (now: number) => {
      const t = calm ? 0 : (now - t0) / 1000;
      const { x: px, y: py } = pointer.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      for (const s of stars) {
        const d = 0.2 + s.z;
        const x = ((((s.x - t * 0.004 * d) % 1) + 1) % 1) * w - px * 18 * d;
        const y = s.y * h - py * 12 * d;
        ctx.globalAlpha = (0.25 + 0.75 * s.z) * (0.55 + 0.45 * Math.sin(t * (0.8 + s.z * 2) + s.p));
        ctx.fillStyle = s.z > 0.7 ? "#fff4e0" : "#dfe6ff";
        ctx.beginPath();
        ctx.arc(x, y, s.s * (0.4 + s.z * 0.8), 0, 6.283);
        ctx.fill();
      }
      if (!calm && !shoot && t > next) {
        shoot = { x: 0.3 + rnd() * 0.6, y: rnd() * 0.35, t };
        next = t + 5 + rnd() * 4;
      }
      if (shoot) {
        const k = (t - shoot.t) / 1.1;
        if (k > 1) shoot = null;
        else {
          const sx = shoot.x * w - k * 260;
          const sy = shoot.y * h + k * 120;
          const g = ctx.createLinearGradient(sx, sy, sx + 90, sy - 42);
          g.addColorStop(0, "#ffffffdd");
          g.addColorStop(1, "#ffffff00");
          ctx.globalAlpha = Math.sin(k * Math.PI);
          ctx.strokeStyle = g;
          ctx.lineWidth = 1.4;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx + 90, sy - 42);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      if (!calm) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      sized?.disconnect();
    };
  }, [pointer]);
  return <canvas ref={ref} />;
}

function System({
  lit,
  worlds,
  zoom,
  pointer,
}: {
  lit: number;
  worlds: number;
  zoom: "wide" | "near" | "turn";
  pointer: MutableRefObject<{ x: number; y: number }>;
}) {
  const bodies = useRef<(HTMLSpanElement | null)[]>([]);
  const lean = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const t0 = performance.now();
    const calm = still();
    const tick = (now: number) => {
      const t = calm ? 0 : (now - t0) / 1000;
      const { x: px, y: py } = pointer.current;
      if (lean.current) lean.current.style.transform = `translate(${px * -14}px,${py * -10}px) rotate(${px * -1.2}deg)`;
      ORBITS.forEach(([ring, a0, period], i) => {
        const el = bodies.current[i];
        if (!el) return;
        const a = a0 + (t / period) * Math.PI * 2;
        const r = (RINGS[ring] ?? 0) / 2;
        const x = Math.cos(a) * r;
        const y = Math.sin(a) * r * TILT;
        const near = (Math.sin(a) + 1) / 2;
        el.style.transform = `translate(calc(-50% + ${x}px),calc(-50% + ${y}px)) scale(${0.78 + 0.28 * near})`;
        el.style.zIndex = y < 0 ? "1" : "4";
        el.style.setProperty("--near", String(0.7 + 0.3 * near));
      });
      if (!calm) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [pointer]);
  const ell = (d: number) => ({ cx: 320, cy: 320, rx: d / 2, ry: (d / 2) * TILT });
  const front = (d: number) => `M ${320 - d / 2} 320 A ${d / 2} ${(d / 2) * TILT} 0 0 0 ${320 + d / 2} 320`;
  return (
    <div className="ow__cam" data-zoom={zoom} aria-hidden="true">
      <div className="ow__lean" ref={lean}>
        <svg className="ow__rings" viewBox="0 0 640 640" style={{ zIndex: 0 }} aria-hidden="true">
          <defs>
            <linearGradient id="ow-lit" x1="0" x2="1">
              <stop offset="0" stopColor="#ffcf7a" stopOpacity=".15" />
              <stop offset=".5" stopColor="#ffcf7a" stopOpacity=".7" />
              <stop offset="1" stopColor="#9b7bff" stopOpacity=".35" />
            </linearGradient>
            <linearGradient id="ow-comet" x1="0" x2="1">
              <stop offset="0" stopColor="#fff" />
              <stop offset="1" stopColor="#ffcf7a" />
            </linearGradient>
          </defs>
          {RINGS.map((d, i) => (
            <g key={d}>
              <ellipse className="ow__ring" {...ell(d)} />
              <ellipse className="ow__lit" pathLength={1} data-on={i < lit || undefined} {...ell(d)} />
              <ellipse
                className="ow__comet"
                pathLength={1}
                data-on={i < lit || undefined}
                style={{ "--t": `${8 + i * 4}s` } as CSSProperties}
                {...ell(d)}
              />
            </g>
          ))}
        </svg>
        <div className="ow__sun" />
        {/* The near half of each lit orbit passes in front of the sun. */}
        <svg className="ow__rings" viewBox="0 0 640 640" style={{ zIndex: 3 }} aria-hidden="true">
          {RINGS.map((d, i) => (
            <path key={d} className="ow__lit" pathLength={1} data-on={i < lit || undefined} d={front(d)} />
          ))}
        </svg>
        {ORBITS.map(([, , , size], i) => {
          const world = WORLDS[i];
          if (!world) return null;
          const on = i < worlds;
          return (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: the worlds are a fixed list
              key={i}
              ref={(el) => {
                bodies.current[i] = el;
              }}
              className="ow__body"
              data-off={on ? undefined : ""}
              style={{ "--glow": world.glow, width: size, height: size } as CSSProperties}
            >
              <span className="ow__glow" />
              {on && <span className="ow__burst" />}
              <AgentAvatar name="" size="xl" appearance={world.look} />
            </span>
          );
        })}
      </div>
    </div>
  );
}
