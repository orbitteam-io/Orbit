/**
 * An agent's backup AI (ADR 0279): one model, through the Model Gateway, that takes a turn over when the agent's own AI
 * can't answer, instead of the run waiting. The run then goes on with it to its end, and its reply gets one line
 * saying with what and why (`postStandInLine`).
 *
 * Never where it would hand words to a provider that may not read them: a confidential thread (ADR 0190) keeps the one
 * provider that read it first. Never on a model with a smaller context window than the one it replaces: the
 * transcript was cut to that window.
 */

import type { Executor } from "@cyryx-orbit/db";
import { DEFAULT_CONTEXT_WINDOW } from "@cyryx-orbit/providers";
import type { Agent } from "../agents";
import { modelInfoFor } from "../credentials";
import type { ModelGateway } from "../gateway";

/** Who answered in place of the agent's own AI, as the line under its reply names it. */
export interface BackupTurn<T extends Thinker = Agent> {
  /** The agent as its backup thinks: its model and key in place of its own, on the API. */
  thinker: T;
  /** The backup's name ("Claude Sonnet 5.5"). */
  via: string;
}

/** What of the agent the backup replaces: how it thinks now. */
type Thinker = Pick<Agent, "orgId" | "model" | "credentialId" | "brain">;

/**
 * The agent's backup as a thinker for this run, or null when it has none or none may take over now.
 * `current`: the agent as it thinks now (its model for this run); `confidential`: the run reads a confidential thread;
 * `used`: the backup already answered in this run (it never stands in for itself).
 */
export async function backupThinker<T extends Thinker>(
  deps: { db: Executor; gateway: Pick<ModelGateway, "hasModelCredential"> },
  agent: Pick<Agent, "orgId"> & Partial<Pick<Agent, "backupModel" | "backupCredentialId">>,
  current: T,
  options: { confidential: boolean; used?: boolean },
): Promise<BackupTurn<T> | null> {
  const model = agent.backupModel;
  if (!model || options.used || options.confidential) return null;
  // Its own model already failed: the same model again is no backup.
  if (current.brain === "model" && model === current.model) return null;
  const [backup, own] = await Promise.all([
    modelInfoFor(deps.db, model, agent.orgId).catch(() => undefined),
    current.brain === "model" ? modelInfoFor(deps.db, current.model, agent.orgId).catch(() => undefined) : undefined,
  ]);
  if (!backup) return null;
  const window = (info: { contextWindow?: number } | undefined) => info?.contextWindow ?? DEFAULT_CONTEXT_WINDOW;
  if (current.brain === "model" && window(backup) < window(own)) return null;
  const thinker: T = {
    ...current,
    brain: "model",
    model,
    credentialId: agent.backupCredentialId ?? null,
    ...("brainModel" in current ? { brainModel: null } : {}),
    ...("brainEffort" in current ? { brainEffort: null } : {}),
  };
  if (!(await deps.gateway.hasModelCredential(thinker).catch(() => false))) return null;
  return { thinker, via: backup.label };
}
