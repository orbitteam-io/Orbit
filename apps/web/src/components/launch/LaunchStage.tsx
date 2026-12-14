import type { AgentAppearance, AgentOrbi } from "@cyryx-orbit/ui";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { AgentAvatar } from "@/components/AgentAvatar";
import { Stars, usePointer } from "@/components/OrbitWindow";
import { STORAGE_KEYS, sessionStore } from "@/lib/storage";
import "./launch.css";

/**
 * Orbit's launch stage (ADR 0280 addendum of 2026-12-08): the one scene behind sign-in, sign-up and a workspace's first
 * steps, the same in both themes. A painted view from orbit over an ocean world before dawn (`/launch/orbit-dawn.webp`),
 * twinkling stars over its sky, and a sun that comes up a little more with each step until it has risen on the last.
 * The first time a tab shows it, the view arrives from the stars. Along the foot of the screen the crew stands in
 * formation, the ones the person has met in the middle (the guide first) and Orbis of the family around them, each
 * breathing at its own pace; every choice the person makes, and every new step, sends a hop through them from the
 * middle outward. Decoration only: nothing here is read out, and under reduced motion it holds
 * still and arrives without moving.
 */

/** Someone floating on the stage. */
export interface LaunchRider {
  id: string;
  name: string;
  look: AgentAppearance | undefined;
  asleep?: boolean;
}

/** The most Orbis in the formation, and on a narrow screen. */
const CREW = 7;
const CREW_NARROW = 5;

/**
 * The rest of the crew, standing in formation with the ones the person has met: Orbis of the family, never one the page
 * already shows.
 */
const FLEET: readonly (AgentOrbi | "atlas" | "sol")[] = [
  "argo",
  "nova",
  "orion",
  "lyra",
  "vega",
  "cosmo",
  "atlas",
  "sol",
];

/** A place in the formation: 0 the middle, then right, left, right again, outward. */
const slotOf = (k: number) => (k === 0 ? 0 : k % 2 === 1 ? (k + 1) / 2 : -k / 2);

/** One hop, its body squashing before it springs and as it lands. */
const HOP: Keyframe[] = [
  { transform: "translateY(0) scale(1, 1)" },
  { transform: "translateY(0) scale(1.08, 0.9)", offset: 0.12 },
  { transform: "translateY(-34px) scale(0.95, 1.06)", offset: 0.45 },
  { transform: "translateY(0) scale(1.1, 0.88)", offset: 0.82 },
  { transform: "translateY(0) scale(1, 1)" },
];

const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** How far the sun has come up on a page with no steps (sign-in): before the first step's light. */
const DAWN_AT_SIGN_IN = 0.15;

/** Whether this tab still has the arrival to play (LaunchStage marks it played once it shows). */
const arrivesNow = (): boolean => !still() && !sessionStore.get(STORAGE_KEYS.launchArrived);

export function LaunchStage({
  step,
  of,
  riders = [],
  top,
  children,
  className,
  part,
}: {
  /** The step the flow is at and how many it has: the sun comes up with them (the question's own count says them). */
  step?: number;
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
  const root = useRef<HTMLDivElement>(null);
  const bodies = useRef<(HTMLSpanElement | null)[]>([]);
  const ships = useRef<(HTMLSpanElement | null)[]>([]);
  const shown = riders.slice(0, CREW);
  // Never an Orbi twice on the stage: the ones the person met stand in the middle, the family fills the rest.
  const worn = new Set(shown.map((r) => r.look?.orbi ?? r.name.toLowerCase()));
  const fleet = FLEET.filter((f) => !worn.has(f)).slice(0, CREW - shown.length);
  const [arriving] = useState(arrivesNow);
  useEffect(() => {
    if (arriving) sessionStore.set(STORAGE_KEYS.launchArrived, "1");
  }, [arriving]);
  const dawn = step !== undefined && of ? Math.min(1, Math.max(0, step / of)) : DAWN_AT_SIGN_IN;

  // One loop leans the scene with the pointer and keeps the formation breathing, each at its own pace.
  // biome-ignore lint/correctness/useExhaustiveDependencies: someone joining the formation restarts the loop that places it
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
      // The formation: a shallow arc along the foot of the screen, under the question, the middle lowest and largest.
      const narrow = w < 720;
      // Large enough to read as characters, smaller on a short screen.
      const fit = Math.min(1, Math.max(0.72, h / 880));
      let lead = (narrow ? 0.95 : 1.45) * fit;
      let gap = Math.min(narrow ? 84 : 176, w / (narrow ? 5.2 : 7.6)) * (narrow ? 1 : fit);
      let base = h - (narrow ? 14 : 22) - 68 * lead;
      // Never over the question: when its card reaches down to the crew, the crew stands in two wings beside it,
      // and where no wing fits (a phone's sign-in) it steps out of view.
      const box = root.current?.querySelector(".ls-glass, .onbx")?.getBoundingClientRect();
      const top = el.getBoundingClientRect();
      const cardBottom = box ? box.bottom - top.top : 0;
      const wings = !!box && cardBottom + 12 > base - 62 * lead;
      const crew = [...bodies.current.slice(0, shown.length), ...ships.current.slice(0, fleet.length)];
      if (wings && box) {
        lead = 1.2 * fit;
        gap = 150 * fit;
        base = h - 22 - 62 * lead;
      }
      const [innerLeft, innerRight] = box ? [box.left - top.left - 24, box.right - top.left + 24] : [w / 2, w / 2];
      crew.forEach((b, k) => {
        if (!b) return;
        const at = slotOf(k);
        const row = wings ? Math.floor(k / 2) : Math.abs(at);
        const x = wings
          ? k % 2 === 0
            ? innerLeft - gap * (row + 0.5)
            : innerRight + gap * (row + 0.5)
          : w / 2 + at * gap;
        const hidden = wings ? x < gap * 0.45 || x > w - gap * 0.45 : narrow && k >= CREW_NARROW;
        b.style.display = hidden ? "none" : "";
        const y = base - row ** 1.6 * (narrow ? 5 : 10) * fit + Math.sin(t * 1.1 + k * 0.9) * 4 + p.y * 6;
        const tilt = Math.sin(t * 0.7 + k * 1.3) * 3 - (wings ? (k % 2 === 0 ? -row - 1 : row + 1) : at) * 1.5;
        const size = lead * (k === 0 ? 1 : 0.84 - Math.min(row, 3) * 0.05);
        b.style.transform = `translate(${(x + p.x * 10).toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%) rotate(${tilt.toFixed(2)}deg) scale(${size.toFixed(3)})`;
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
  }, [pointer, shown.length, fleet.length]);

  // A hop through the formation from the middle outward: on every new step, and on every choice made on the page.
  const hop = useRef(() => {});
  hop.current = () => {
    if (still()) return;
    const crew = [...bodies.current.slice(0, shown.length), ...ships.current.slice(0, fleet.length)];
    crew.forEach((b, k) => {
      const body = b?.querySelector<HTMLElement>(".ls__hop");
      body?.animate?.(HOP, {
        duration: 620,
        delay: Math.abs(slotOf(k)) * 90,
        easing: "cubic-bezier(0.3, 0.7, 0.4, 1)",
      });
    });
  };
  const steps = useRef(step);
  useEffect(() => {
    if (steps.current === step) return;
    steps.current = step;
    hop.current();
  }, [step]);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let last = 0;
    const chose = (e: Event) => {
      const at = e.target instanceof Element ? e.target : null;
      const choice = at?.closest(
        ".ls__stage button, .ls__stage [role='radio'], .ls__stage [role='option'], .ls__stage label",
      );
      if (!choice || performance.now() - last < 700) return;
      last = performance.now();
      hop.current();
    };
    el.addEventListener("click", chose);
    return () => el.removeEventListener("click", chose);
  }, []);

  return (
    // The stage is the same night in both themes: it wears the dark theme's tokens whatever the app's theme is.
    <div
      ref={root}
      className={className ? `ls ${className}` : "ls"}
      data-theme="dark"
      data-arriving={arriving || undefined}
      style={{ "--ls-dawn": dawn } as CSSProperties}
    >
      <div className="ls__sky" ref={stage} aria-hidden="true">
        <div className="ls__world">
          <div className="ls__paint" />
          <i className="ls__wash" />
          <span className="ls__sun">
            <i className="ls__sun-core" />
            <i className="ls__sun-streak" />
          </span>
        </div>
        <div className="ls__stars">
          <Stars pointer={pointer} />
        </div>
        <div className="ls__vignette" />
        <div className="ls__crew">
          {shown.map((r, i) => (
            <span
              key={r.id}
              className={part ? `ls__rider ${part}__agent` : "ls__rider"}
              data-lead={i === 0 ? "" : undefined}
              ref={(n) => {
                bodies.current[i] = n;
              }}
            >
              <span className="ls__hop">
                <AgentAvatar
                  name={r.name}
                  appearance={r.look}
                  size="xl"
                  framed={false}
                  state={r.asleep ? "sleeping" : "idle"}
                />
              </span>
              <span className="ls__rider-name">{r.name}</span>
            </span>
          ))}
          {fleet.map((f, i) => (
            <span
              key={f}
              className="ls__ship"
              ref={(n) => {
                ships.current[i] = n;
              }}
            >
              <span className="ls__hop">
                <AgentAvatar
                  name={f}
                  appearance={f === "atlas" || f === "sol" ? {} : { orbi: f }}
                  size="xl"
                  framed={false}
                  state="idle"
                />
              </span>
            </span>
          ))}
        </div>
      </div>
      {top && <header className={part ? `ls__top ${part}__top` : "ls__top"}>{top}</header>}
      <div className="ls__stage">{children}</div>
    </div>
  );
}
