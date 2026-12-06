import {
  type ComputerKind,
  type ComputerState,
  drawComputer,
  type PortraitKind,
} from "@cyryx-orbit/ui/computer/portrait";
import { asCtx, type CompiledOp, compile, RecordingContext } from "../agent/recorder";

/**
 * A computer portrait (the shared engine, `@cyryx-orbit/ui/computer/portrait`) recorded as drawing commands,
 * the way agents are, so a Skia canvas replays it (./ComputerPortrait.tsx). Pure TypeScript: it runs in `bun test`.
 */
export type { ComputerKind, ComputerState, PortraitKind };

/** One frame of a portrait in units of the 48 grid. `t` in seconds (0 or a fixed time: a still frame). */
export function portraitOps(kind: PortraitKind, state: ComputerState, dark: boolean, t: number): CompiledOp[] {
  const rec = new RecordingContext();
  drawComputer(asCtx(rec), kind, state, { dark, t });
  return compile(rec.commands);
}
