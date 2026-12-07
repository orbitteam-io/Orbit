import { Logo, LogoMark } from "@cyryx-orbit/ui";
import { useEffect, useRef, useState } from "react";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";
import "./entry.css";

/*
 * Entering a workspace: the brand's own moment between signing in and the shell. One scene serves the wait while the
 * workspace opens (`BootSplash`) and the short arrival played once in a browser over the shell (`WorkspaceArrival`):
 * stars come out of a jump and settle, the planet mark grows out of its glow with its ring drawing round it, and the
 * word and the workspace's name follow. Decoration only: hidden from screen readers (the splash says what happens in
 * its own status line); with reduced motion everything stands still and the arrival is skipped.
 */

/** Stars streaming out of the centre and slowing to a drift, on one canvas. */
function Warp({ calm }: { calm: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let w = 0;
    let h = 0;
    const size = () => {
      w = el.clientWidth;
      h = el.clientHeight;
      el.width = Math.round(w * dpr);
      el.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    size();
    // Each star: an angle out of the centre, a depth it travels through, a size and a tint (most white, some blue,
    // a few warm).
    const stars = Array.from({ length: Math.round(Math.min(420, (w * h) / 3200)) }, () => ({
      a: Math.random() * Math.PI * 2,
      z: Math.random(),
      s: 0.4 + Math.random() * 1.2,
      tint: Math.random(),
    }));
    const start = performance.now();
    let frame = 0;
    const draw = (now: number) => {
      const t = (now - start) / 1000;
      // The jump: fast for the first second, easing to a slow drift by about 1.8 s. Standing still with reduced motion.
      const speed = calm ? 0 : 0.012 + 0.9 * Math.max(0, 1 - t / 1.8) ** 3;
      const streak = calm ? 0 : Math.max(0, 1 - t / 1.4) ** 2;
      ctx.clearRect(0, 0, w, h);
      const cx = w / 2;
      const cy = h / 2;
      const reach = Math.hypot(cx, cy);
      for (const p of stars) {
        p.z += speed * (0.3 + p.z) * 0.06;
        if (p.z > 1) {
          p.z = 0.02 + Math.random() * 0.1;
          p.a = Math.random() * Math.PI * 2;
        }
        const r = p.z ** 2 * reach;
        const x = cx + Math.cos(p.a) * r;
        const y = cy + Math.sin(p.a) * r;
        const alpha = Math.min(1, p.z * 2.2);
        const color = p.tint > 0.86 ? "255,214,170" : p.tint > 0.62 ? "170,198,255" : "255,255,255";
        if (streak > 0.02) {
          const back = r * streak * 0.35;
          ctx.strokeStyle = `rgba(${color},${alpha * 0.85})`;
          ctx.lineWidth = p.s * (0.6 + p.z);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(cx + Math.cos(p.a) * (r - back), cy + Math.sin(p.a) * (r - back));
          ctx.stroke();
        } else {
          ctx.fillStyle = `rgba(${color},${alpha * (0.55 + 0.45 * Math.sin(t * 2 + p.a * 7) ** 2)})`;
          ctx.beginPath();
          ctx.arc(x, y, p.s * (0.5 + p.z), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (!calm) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    const resize = () => {
      size();
      if (calm) requestAnimationFrame(draw);
    };
    window.addEventListener("resize", resize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
    };
  }, [calm]);
  return <canvas className="entry__warp" ref={canvas} />;
}

/** The scene itself: warp, nebulae, the big mark in its orbit, the word and a line under it. */
export function EntryScene({ line, leaving = false }: { line?: string; leaving?: boolean }) {
  const reduced = usePrefersReducedMotion();
  return (
    <div className={`entry${leaving ? " is-leaving" : ""}${reduced ? " is-still" : ""}`}>
      <span className="entry__nebula entry__nebula--a" />
      <span className="entry__nebula entry__nebula--b" />
      <Warp calm={reduced} />
      <span className="entry__horizon" />
      <div className="entry__stage" aria-hidden="true">
        <div className="entry__mark">
          <span className="entry__glow" />
          <svg className="entry__orbit" viewBox="0 0 400 400" aria-hidden="true" focusable="false">
            <ellipse cx="200" cy="200" rx="186" ry="186" pathLength="1" />
          </svg>
          <span className="entry__moon" />
          <LogoMark className="entry__planet" />
        </div>
        <Logo className="entry__word" />
        {line && <p className="entry__line">{line}</p>}
      </div>
      <span className="entry__flare" />
    </div>
  );
}

const ARRIVED = "orbit.arrived";
/** How long the arrival holds before it flies into the shell, and how long that takes. */
const HOLD_MS = 2100;
const LEAVE_MS = 650;

// Once in this browser, not once a tab (ADR 0280 addendum of 2026-12-07): an arrival is a first visit's moment, and
// every new tab opening with it again made it a wait.
function arrivedIn(orgId: string): boolean {
  try {
    return (localStorage.getItem(ARRIVED) ?? "").split(",").includes(orgId);
  } catch {
    return true;
  }
}

function markArrived(orgId: string) {
  try {
    const seen = (localStorage.getItem(ARRIVED) ?? "").split(",").filter(Boolean);
    if (!seen.includes(orgId)) localStorage.setItem(ARRIVED, [...seen, orgId].join(","));
  } catch {
    // Without storage the arrival plays at each full load, which is harmless.
  }
}

/**
 * The arrival over the shell the first time a workspace opens in this browser: the scene holds a moment, then flies
 * through into the page. A click or a key ends it at once; with reduced motion it never plays.
 */
export function WorkspaceArrival({ orgId, name }: { orgId: string; name: string }) {
  const reduced = usePrefersReducedMotion();
  const [phase, setPhase] = useState<"on" | "leaving" | "off">(() => (reduced || arrivedIn(orgId) ? "off" : "on"));
  useEffect(() => {
    if (phase === "off") return;
    markArrived(orgId);
    if (phase === "leaving") {
      const done = window.setTimeout(() => setPhase("off"), LEAVE_MS);
      return () => window.clearTimeout(done);
    }
    const leave = window.setTimeout(() => setPhase("leaving"), HOLD_MS);
    const skip = () => setPhase("leaving");
    window.addEventListener("keydown", skip, { once: true });
    window.addEventListener("pointerdown", skip, { once: true });
    return () => {
      window.clearTimeout(leave);
      window.removeEventListener("keydown", skip);
      window.removeEventListener("pointerdown", skip);
    };
  }, [phase, orgId]);
  if (phase === "off") return null;
  return (
    <div className="entry-curtain" aria-hidden="true">
      <EntryScene line={name} leaving={phase === "leaving"} />
    </div>
  );
}
