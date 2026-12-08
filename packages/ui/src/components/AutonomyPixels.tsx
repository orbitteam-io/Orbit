import { bodyTones, drawAgent, idlePose, mixHex, type Pose } from "../agent/engine.js";
import { drawOrbi } from "../agent/painted";
import { cx } from "../cx";
import type { AgentColor, AgentEyes } from "./AgentLook";
import { blend, reduced, roundBox, token, unitCanvas, useCanvas } from "./RunPixels";
import { drawAskBubble } from "./ToolPixels";

/**
 * How much a mission asks, drawn: the mission's
 * agent from the engine, bottom left, with a glyph in its own tones: a
 * speech bubble with "?" (asks always), a shield with a shine (asks only
 * what is risky), a bolt with a motion trail (doesn't ask). 22 × 22 units
 * of 2 px, drawn smooth at the screen's resolution. `alive`: blinks and the glyph moves; otherwise still (and with
 * reduced motion always still). Decorative: the row says it in words.
 */
export type AutonomyKind = "always" | "low_risk_auto" | "never";

const N = 22;

/** Draws one frame (exported for tests and prototypes). */
export function drawAutonomy(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  opts: { kind: AutonomyKind; color: AgentColor; eyes: AgentEyes; alive: boolean; t: number },
) {
  unitCanvas(canvas, ctx, N, N, 2);
  const { kind, color, eyes } = opts;
  const on = opts.alive && !reduced();
  const t = on ? opts.t : 2;
  const tn = bodyTones(color);
  const tone = (i: number) => tn[i] ?? "#888888";
  // The agent: bottom left (shifted right for the bolt's trail).
  const ax = kind === "never" ? 5 : 0;
  const as = 14;
  const pose: Pose = idlePose(t, 3, { every: on ? 7 : 999, active: false, expressions: on ? ["happy"] : [] });
  if (!on) {
    pose.blink = false;
    pose.expression = undefined;
  }
  if (kind === "never" && on) pose.turn = [0.35, 0];
  drawOrbi(ctx, ax, N - as, as, { color, eyes, pose }, () => drawAgent(ctx, ax, N - as, as, { color, eyes, pose }));
  if (kind === "always") {
    drawAskBubble(ctx, 12.5, 0.5 + (on ? (Math.sin(t * 3) + 1) / 2 : 0), tn);
  } else if (kind === "low_risk_auto") {
    // A shield with a light passing over it.
    const x = 12.5;
    const shield = () => {
      ctx.beginPath();
      ctx.moveTo(x + 4.5, 0.4);
      ctx.bezierCurveTo(x + 6.4, 1.4, x + 8.2, 1.4, x + 9, 1.2);
      ctx.bezierCurveTo(x + 9.2, 5.6, x + 7.6, 8.4, x + 4.5, 10);
      ctx.bezierCurveTo(x + 1.4, 8.4, x - 0.2, 5.6, x, 1.2);
      ctx.bezierCurveTo(x + 0.8, 1.4, x + 2.6, 1.4, x + 4.5, 0.4);
      ctx.closePath();
    };
    ctx.fillStyle = blend(ctx, 0.4, 10, [tone(1), tone(2), tone(4)]);
    shield();
    ctx.fill();
    ctx.strokeStyle = tone(0);
    ctx.lineWidth = 0.7;
    ctx.stroke();
    if (on) {
      const k = ((t * 0.9) % 2.4) / 2.4;
      ctx.save();
      shield();
      ctx.clip();
      ctx.strokeStyle = mixHex(tone(4), "#ffffff", 0.7);
      ctx.globalAlpha = 0.8;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(x - 4 + k * 18, 0);
      ctx.lineTo(x - 9 + k * 18, 11);
      ctx.stroke();
      ctx.restore();
      ctx.globalAlpha = 1;
    }
  } else {
    // A bolt, and a motion trail of three dashes left of the agent flickering in turn.
    const flash = on ? Math.sin(t * 9) > -0.3 : true;
    ctx.fillStyle = flash ? tone(3) : tone(2);
    ctx.beginPath();
    ctx.moveTo(19.6, 0.4);
    ctx.lineTo(15.2, 5.4);
    ctx.lineTo(18.2, 5.4);
    ctx.lineTo(15.6, 10.2);
    ctx.lineTo(21.2, 4.2);
    ctx.lineTo(18.1, 4.2);
    ctx.closePath();
    ctx.fill();
    const raised = token(canvas, "--raised", "#ffffff");
    (
      [
        [12.5, 4],
        [15.5, 5],
        [18.5, 3],
      ] as const
    ).forEach(([y, len], i) => {
      const lit = on ? (Math.floor(t * 6) + i) % 3 !== 0 : true;
      ctx.fillStyle = lit ? tone(3) : mixHex(tone(3), raised, 0.6);
      roundBox(ctx, 5 - len, y - 0.5, len - 0.3, 1, 0.5);
      ctx.fill();
    });
  }
}

export function AutonomyPixels({
  kind,
  color = "sky",
  eyes = "round",
  alive = false,
  size = 44,
  className,
}: {
  kind: AutonomyKind;
  color?: AgentColor;
  eyes?: AgentEyes;
  /** The chosen one: it blinks and its glyph moves. */
  alive?: boolean;
  size?: number;
  className?: string;
}) {
  const ref = useCanvas((ctx, canvas, t) => {
    try {
      drawAutonomy(ctx, canvas, { kind, color, eyes, alive, t });
    } catch {
      // A canvas without 2D drawing (tests): nothing to show.
    }
  }, alive);
  return (
    <span
      className={cx("ac-autonomy", className)}
      data-kind={kind}
      data-alive={alive || undefined}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <canvas ref={ref} style={{ width: size, height: size }} />
    </span>
  );
}
