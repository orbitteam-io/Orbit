import { bodyTones, drawAgent, mixHex } from "../agent/engine.js";
import { drawOrbi } from "../agent/painted";
import { cx } from "../cx";
import { reduced, unitCanvas, useCanvas } from "./RunPixels";

/** The scene in units of `UNIT` CSS pixels: the agent (16 units) in the middle, the glass over its right eye. */
const COLS = 22;
const ROWS = 16;
const AGENT_X = 3;
const UNIT = 4;
/** The lens: its centre and radius, and how much bigger it shows what is behind it. */
const LENS = { x: AGENT_X + 9.9, y: 7.7, r: 3.4, zoom: 1.5 };

/**
 * Nothing found, drawn: the sky agent from the engine holding a magnifier over its right eye, which looks big through
 * the lens. It looks around and blinks, and the glass bobs gently. Still with reduced motion. Decorative: the caller
 * says it in words.
 */
export function AgentSearching({ className }: { className?: string }) {
  const ref = useCanvas((ctx, canvas, tt) => {
    unitCanvas(canvas, ctx, COLS, ROWS, UNIT);
    const still = reduced();
    const t = still ? 0 : tt;
    const bob = still ? 0 : (Math.sin(t * 1.4) + 1) * 0.3;
    const pose = {
      blink: !still && t % 4.3 > 4.15,
      look: [still ? 0 : 0.015 * Math.sin(t * 0.9), 0] as [number, number],
    };
    const tones = bodyTones("sky");
    const agent = () =>
      drawOrbi(ctx, AGENT_X, 0, 16, { color: "sky", pose }, () =>
        drawAgent(ctx, AGENT_X, 0, 16, { color: "sky", pose }),
      );
    agent();
    const cx0 = LENS.x;
    const cy0 = LENS.y + bob;
    // Through the lens: the same agent, bigger around the lens's centre and a touch lighter.
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx0, cy0, LENS.r, LENS.r, 0, 0, Math.PI * 2);
    ctx.clip();
    ctx.translate(cx0, cy0);
    ctx.scale(LENS.zoom, LENS.zoom);
    ctx.translate(-cx0, -cy0);
    agent();
    ctx.restore();
    ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
    ctx.beginPath();
    ctx.ellipse(cx0, cy0, LENS.r, LENS.r, 0, 0, Math.PI * 2);
    ctx.fill();
    // Its handle, then the rim and a shine on the glass.
    ctx.lineCap = "round";
    ctx.strokeStyle = "#5b6270";
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(cx0 + LENS.r * 0.72, cy0 + LENS.r * 0.72);
    ctx.lineTo(cx0 + LENS.r * 1.55, cy0 + LENS.r * 1.55);
    ctx.stroke();
    ctx.strokeStyle = "#1d1d1b";
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.ellipse(cx0, cy0, LENS.r, LENS.r, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = mixHex(tones[4] ?? "#c6e1ff", "#ffffff", 0.6);
    ctx.lineWidth = 0.55;
    ctx.beginPath();
    ctx.ellipse(cx0, cy0, LENS.r * 0.68, LENS.r * 0.68, 0, Math.PI * 1.05, Math.PI * 1.45);
    ctx.stroke();
  }, true);
  return (
    <canvas ref={ref} className={cx("ac-searchpx", className)} style={{ width: COLS * UNIT, height: ROWS * UNIT }} />
  );
}
