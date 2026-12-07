import { useEffect, useRef } from "react";
import { onSight, sight } from "../sight";
import { createSpaceBand } from "../sky/space-band";

/**
 * A strip of live night sky behind a bar (ADR 0280): the scenes of `createSpaceBand`, one after another. It moves only
 * while someone looks (`sight`), the page is visible and motion is allowed; otherwise it holds one still frame.
 * Decoration only: an empty canvas, which screen readers pass over, and never under the pointer.
 */
export function SpaceSky({ className, seed }: { className?: string; seed?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || typeof window === "undefined") return;
    const band = createSpaceBand(canvas, seed);
    const reduce = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
    // Each visit starts somewhere else in the cycle.
    const start = Math.random() * 200;
    let raf = 0;
    const still = () => reduce?.matches === true || sight() !== "present";
    const frame = (now: number) => {
      raf = 0;
      band.draw(start + now / 1000);
      if (!still()) raf = requestAnimationFrame(frame);
    };
    const go = () => {
      if (raf) return;
      if (still()) band.draw(start);
      else raf = requestAnimationFrame(frame);
    };
    const resized =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(() => {
            band.resize();
            go();
          })
        : null;
    resized?.observe(canvas);
    const off = onSight(go);
    reduce?.addEventListener?.("change", go);
    go();
    return () => {
      if (raf) cancelAnimationFrame(raf);
      resized?.disconnect();
      off();
      reduce?.removeEventListener?.("change", go);
    };
  }, [seed]);
  return <canvas ref={ref} className={className} />;
}
