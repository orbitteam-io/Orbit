import { type RefObject, useEffect, useRef } from "react";
import { AgentAvatar } from "@/components/AgentAvatar";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";

/**
 * The Code home's agent (ADR 0215): the picked agent as its own planet, floating over the title in a tilted orbit that a
 * small code moon travels, its glow breathing behind it. The scene leans a little toward the pointer anywhere over the
 * home (`area`). Decoration (the field says who works): hidden from screen readers; with reduced motion it stands still.
 */
export function CodeHomePlanet({
  agentId,
  name,
  area,
}: {
  agentId: string;
  name: string;
  area: RefObject<HTMLElement | null>;
}) {
  const scene = useRef<HTMLDivElement>(null);
  const reduced = usePrefersReducedMotion();
  useEffect(() => {
    const home = area.current;
    const el = scene.current;
    if (!home || !el || reduced) return;
    let frame = 0;
    const move = (e: PointerEvent) => {
      const box = home.getBoundingClientRect();
      const x = (e.clientX - box.left) / box.width - 0.5;
      const y = (e.clientY - box.top) / box.height - 0.5;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        el.style.setProperty("--lean-x", x.toFixed(3));
        el.style.setProperty("--lean-y", y.toFixed(3));
      });
    };
    const leave = () => {
      el.style.setProperty("--lean-x", "0");
      el.style.setProperty("--lean-y", "0");
    };
    home.addEventListener("pointermove", move);
    home.addEventListener("pointerleave", leave);
    return () => {
      cancelAnimationFrame(frame);
      home.removeEventListener("pointermove", move);
      home.removeEventListener("pointerleave", leave);
    };
  }, [area, reduced]);
  return (
    <div className="code-planet" ref={scene} aria-hidden="true">
      <div className="code-planet__lean">
        <span className="code-planet__glow" />
        <svg
          className="code-planet__orbit code-planet__orbit--back"
          viewBox="0 0 320 120"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M 4 60 A 156 46 0 0 1 316 60" />
        </svg>
        <div className="code-planet__body">
          <AgentAvatar agentId={agentId} name={name} size="xl" />
        </div>
        <svg
          className="code-planet__orbit code-planet__orbit--front"
          viewBox="0 0 320 120"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M 316 60 A 156 46 0 0 1 4 60" />
        </svg>
        <span className="code-planet__moon">
          <span className="code-planet__glyph">{"</>"}</span>
        </span>
      </div>
    </div>
  );
}
