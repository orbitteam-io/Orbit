import { type RefObject, useEffect, useRef } from "react";
import { horizonCrest, horizonHeight, horizonTones, HORIZON_WAVE as WAVE } from "../sky/horizon";
import { PAINT_ATTRS } from "../theme";
import type { AgentColor } from "./AgentLook";

export { horizonCrest, horizonHeight, horizonTones } from "../sky/horizon";

/** A CSS color as "#rrggbb" (color-mix and color() too), read back from one painted pixel; translucent → fallback. */
function hexOf(css: string, fallback: string): string {
  const c = document.createElement("canvas");
  c.width = 1;
  c.height = 1;
  const g = c.getContext("2d", { willReadFrequently: true });
  if (!g) return fallback;
  g.fillStyle = css;
  g.fillRect(0, 0, 1, 1);
  const [r = 0, gr = 0, b = 0, a = 0] = g.getImageData(0, 0, 1, 1).data;
  if (a < 255) return fallback;
  return `#${[r, gr, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** Where `holder`'s content ends: its children's lowest edge (the holder itself may be stretched to the card). */
function contentBottom(holder: HTMLElement): number {
  let bottom = holder.getBoundingClientRect().top;
  for (const child of holder.children) {
    if (child instanceof HTMLElement && child.hidden) continue;
    bottom = Math.max(bottom, child.getBoundingClientRect().bottom);
  }
  return bottom;
}

/**
 * The agents' horizon at the foot of a card with room to spare: a low, still wave washing from the card's own ground
 * into the sky's light tones. It measures the room between `content`'s children and the card's bottom (the card is the
 * canvas's parent, positioned, a stacking context: the canvas sits under its text), and draws nothing when that room
 * is small, so a full card never has it.
 */
export function CardHorizon({
  content,
  color = "sky",
}: {
  /** The element holding the card's content; where its children end is where the room starts. */
  content: RefObject<HTMLElement | null>;
  color?: AgentColor;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const card = canvas?.parentElement;
    const ctx = canvas?.getContext?.("2d");
    if (!canvas || !card || !ctx) return;
    const draw = () => {
      const inner = content.current;
      const box = card.getBoundingClientRect();
      const room = inner ? box.bottom - contentBottom(inner) : 0;
      const height = horizonHeight(room);
      if (!height || !box.width) {
        canvas.hidden = true;
        return;
      }
      canvas.hidden = false;
      const w = box.width;
      const h = Math.round(height);
      const k = Math.min(3, Math.max(1, typeof devicePixelRatio === "number" ? devicePixelRatio : 1));
      canvas.width = Math.ceil(w * k);
      canvas.height = Math.ceil(h * k);
      canvas.style.height = `${h}px`;
      const dark = document.documentElement.dataset.theme === "dark";
      const surface = hexOf(getComputedStyle(card).backgroundColor, dark ? "#191918" : "#f6f6f4");
      const tones = horizonTones(color, surface, dark);
      ctx.setTransform(k, 0, 0, k, 0, 0);
      ctx.clearRect(0, 0, w, h);
      // The crest as one smooth line, the ground under it washing from the card's ground into the light tones.
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let x = 0; x <= w + 4; x += 4) ctx.lineTo(x, horizonCrest((box.left + x) / WAVE) * h);
      ctx.lineTo(w, h);
      ctx.closePath();
      const g = ctx.createLinearGradient(0, h * 0.2, 0, h);
      tones.forEach((tone, i) => {
        g.addColorStop(i / Math.max(1, tones.length - 1), tone);
      });
      ctx.fillStyle = g;
      ctx.fill();
    };
    draw();
    if (typeof ResizeObserver === "undefined") return;
    const size = new ResizeObserver(draw);
    size.observe(card);
    if (content.current) {
      size.observe(content.current);
      for (const child of content.current.children) size.observe(child);
    }
    // Content swapped (an empty line for the rows): watch the new children too.
    const swapped = new MutationObserver(() => {
      for (const child of content.current?.children ?? []) size.observe(child);
      draw();
    });
    if (content.current) swapped.observe(content.current, { childList: true });
    const theme = new MutationObserver(draw);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: PAINT_ATTRS });
    return () => {
      size.disconnect();
      swapped.disconnect();
      theme.disconnect();
    };
  }, [content, color]);
  return <canvas ref={ref} className="ac-card-horizon" aria-hidden="true" tabIndex={-1} hidden />;
}
