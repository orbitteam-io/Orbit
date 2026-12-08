import type { AgentAppearance } from "@cyryx-orbit/ui";
import { type CSSProperties, type ReactNode, useEffect, useRef } from "react";
import { AgentAvatar } from "@/components/AgentAvatar";
import { Stars, usePointer } from "@/components/OrbitWindow";
import "./launch.css";

/**
 * Orbit's launch stage (ADR 0280 addendum of 2026-12-08): the one scene behind sign-in, sign-up and a workspace's first
 * steps. Deep space at three depths, a planet's lit horizon across the foot of the screen and the logo's red orbit
 * sweeping behind the question. Each step of a flow is a station on that orbit: the ones behind are lit, the current
 * one pulses. The crew the person has met so far rides the orbit, each with its own painting; with nobody yet a spark
 * of light runs along it. Decoration only: nothing here is read out, and under reduced motion it holds still.
 */

/** Someone riding the orbit. */
export interface LaunchRider {
  id: string;
  name: string;
  look: AgentAppearance | undefined;
  asleep?: boolean;
}

/** The orbit, as shares of the stage: centre, radii and tilt (degrees). Kept in step with launch.css. */
const ORBIT = { cx: 0.5, cy: 0.47, rx: 0.47, ry: 0.15, tilt: -7 };
/** Where the stations sit on the orbit, in radians from its right end, along its front (lower) half. */
const STATIONS = [2.55, 2.05, 1.57, 1.09, 0.59];

const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function onOrbit(a: number, w: number, h: number) {
  const x0 = Math.cos(a) * ORBIT.rx * w;
  const y0 = Math.sin(a) * ORBIT.ry * h;
  const r = (ORBIT.tilt * Math.PI) / 180;
  return {
    x: ORBIT.cx * w + x0 * Math.cos(r) - y0 * Math.sin(r),
    y: ORBIT.cy * h + x0 * Math.sin(r) + y0 * Math.cos(r),
    /** In front of the planet's limb and the question (the orbit's lower half) or behind them. */
    front: Math.sin(a) > 0,
  };
}

export function LaunchStage({
  step = 0,
  of = 0,
  riders = [],
  top,
  children,
  className,
  part,
}: {
  /** The station the flow is at, from 1 (0: none lit, before the flow starts). */
  step?: number;
  /** How many stations the flow has (0: no stations, as on sign-in). */
  of?: number;
  riders?: readonly LaunchRider[];
  /** The bar over the stage: the logo and the way back on one side, the account on the other. */
  top?: ReactNode;
  children: ReactNode;
  className?: string;
  /**
   * The page's own names for its parts, as its styles and the desktop app's title bar address them: `onbw` names the
   * bar `onbw__top` and each rider `onbw__agent`.
   */
  part?: string;
}) {
  const pointer = usePointer();
  const stage = useRef<HTMLDivElement>(null);
  const bodies = useRef<(HTMLSpanElement | null)[]>([]);
  const spark = useRef<HTMLSpanElement>(null);
  const stops = useRef<(HTMLSpanElement | null)[]>([]);
  const count = Math.min(of, STATIONS.length);
  const shown = riders.slice(0, 6);

  // One loop places the riders, the spark and the stations on the orbit as the stage resizes and time runs.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const calm = still();
    const t0 = performance.now();
    let raf = 0;
    const place = (now: number) => {
      const t = calm ? 0 : (now - t0) / 1000;
      const w = el.clientWidth;
      const h = el.clientHeight;
      const p = pointer.current;
      el.style.setProperty("--lean-x", `${(p.x * 10).toFixed(2)}px`);
      el.style.setProperty("--lean-y", `${(p.y * 8).toFixed(2)}px`);
      bodies.current.forEach((b, i) => {
        if (!b) return;
        const a = 0.35 + i * ((Math.PI * 2) / Math.max(shown.length, 3)) + t * (0.035 + i * 0.004);
        const at = onOrbit(a, w, h);
        b.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) translate(-50%, -50%) scale(${at.front ? 1 : 0.78})`;
        b.dataset.front = at.front ? "" : undefined;
        if (!at.front) delete b.dataset.front;
      });
      if (spark.current) {
        const at = onOrbit(t * 0.32, w, h);
        spark.current.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) translate(-50%, -50%)`;
        spark.current.style.opacity = at.front ? "1" : "0.35";
      }
      stops.current.forEach((s, i) => {
        if (!s) return;
        const a = STATIONS[Math.round((i * (STATIONS.length - 1)) / Math.max(1, count - 1))] ?? STATIONS[i]!;
        const at = onOrbit(count === 1 ? Math.PI / 2 : a, w, h);
        s.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) translate(-50%, -50%)`;
      });
      if (!calm) raf = requestAnimationFrame(place);
    };
    raf = requestAnimationFrame(place);
    const sized = typeof ResizeObserver === "function" ? new ResizeObserver(() => calm && place(0)) : null;
    sized?.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      sized?.disconnect();
    };
  }, [pointer, shown.length, count]);

  return (
    <div className={className ? `ls ${className}` : "ls"}>
      <div className="ls__sky" ref={stage} aria-hidden="true">
        <div className="ls__neb" />
        <Stars pointer={pointer} />
        <div className="ls__planet">
          <i className="ls__limb" />
          <i className="ls__glow" />
        </div>
        <svg className="ls__orbit" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
          <ellipse
            cx={ORBIT.cx * 1000}
            cy={ORBIT.cy * 1000}
            rx={ORBIT.rx * 1000}
            ry={ORBIT.ry * 1000}
            transform={`rotate(${ORBIT.tilt} ${ORBIT.cx * 1000} ${ORBIT.cy * 1000})`}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {shown.length === 0 && <span className="ls__spark" ref={spark} />}
        {Array.from({ length: count }, (_, i) => (
          <span
            // Stations are positions on the orbit, never reordered.
            // biome-ignore lint/suspicious/noArrayIndexKey: a station is its place
            key={i}
            className="ls__stop"
            data-state={i + 1 < step ? "done" : i + 1 === step ? "now" : "next"}
            ref={(n) => {
              stops.current[i] = n;
            }}
          />
        ))}
        {shown.map((r, i) => (
          <span
            key={r.id}
            className={part ? `ls__rider ${part}__agent` : "ls__rider"}
            data-lead={i === 0 ? "" : undefined}
            style={{ "--i": i } as CSSProperties}
            ref={(n) => {
              bodies.current[i] = n;
            }}
          >
            <AgentAvatar
              name={r.name}
              appearance={r.look}
              size="lg"
              framed={false}
              state={r.asleep ? "sleeping" : "idle"}
            />
            <span className="ls__rider-name">{r.name}</span>
          </span>
        ))}
      </div>
      {top && <header className={part ? `ls__top ${part}__top` : "ls__top"}>{top}</header>}
      <div className="ls__stage">{children}</div>
    </div>
  );
}
