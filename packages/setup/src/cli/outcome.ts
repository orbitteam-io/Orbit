/** How a run ends: either a result for `--json` and the exit code, or a `SetupError` that carries a check and a fix. */
import type { ComputerPlan, GyroChoice, OnOff, Problem, Requirement } from "../lib";

/** Raised anywhere in a run to stop it with a problem a person or an agent can act on. */
export class SetupError extends Error {
  constructor(readonly problem: Problem) {
    super(problem.error);
  }
}

/** The run's outcome, printed as JSON with `--json`. */
export type Result = { ok: boolean } & Record<string, unknown>;

/** What the app reports from inside its container: its health, and whether nobody has signed up yet. */
export type App = { health: { status?: string; version?: string } & Record<string, unknown>; firstRun: boolean };

/** Decisions made along the way (beyond the way in) that the end of the run needs. */
export interface Choices {
  computer: ComputerPlan;
  /** Installed for the agents in this run (`--requirements`). */
  requirements: Requirement[];
  telemetry: OnOff;
  gyro: GyroChoice;
}

/** The part of `Choices` that goes into a result. */
export function results(c: Choices) {
  return { computer: c.computer.state, requirements: c.requirements, telemetry: c.telemetry, gyro: c.gyro };
}

/** The folder's .env as the run sees it: read returns the latest saved content (null when there is none yet). */
export type Env = { read(): string | null; save(content: string): void };
