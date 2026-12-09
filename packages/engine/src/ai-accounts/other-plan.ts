import { NEXT_ACCOUNT_KINDS } from "@cyryx-orbit/providers/plans";
import type { Agent } from "../agents";
import type { BrainPlan } from "../brains/select";
import type { MachineStatus } from "../machine-hub";

/**
 * Another plan's account on the same computer for a run whose own plan is at its limit (ADR 0041 addendum of
 * 2026-12-09): Claude Code's sign-in for Codex's, or Codex's for Claude Code's, when no account of its own kind has room.
 * The same rules as the next account of its kind (`nextAccountPlan`): a CLI's own sign-in (never a key), shared between
 * agents, serving the agent's owner and whoever asked, not at its limit by what is stored. The run's reply then gets one
 * line saying which plan answered and why (`postStandInLine`), so the switch is never silent.
 */
export interface OtherPlan {
  kind: string;
  accountId: string;
  label: string;
}

/** The kinds a run on `kind` may go on with at its limit, its own kind left out: the other CLI with its own sign-in. */
export const otherPlanKinds = (kind: string): string[] => NEXT_ACCOUNT_KINDS.filter((k) => k !== kind);

type ChainAgent = Pick<Agent, "id" | "orgId" | "ownerUserId" | "brainAccountPinned" | "builtin">;

/**
 * The first account of another kind on `machineId` that may take the run now (`otherPlanKinds`, each in the
 * workspace's order of use). Null: none, or the agent is pinned to its account (its owner chose that one alone).
 */
export async function otherPlanFor(
  deps: { db: import("@cyryx-orbit/db").Executor; machines?: { status(id: string): Promise<MachineStatus | null> } },
  agent: ChainAgent,
  kind: string,
  machineId: string,
  asker: string | null,
): Promise<OtherPlan | null> {
  if (agent.brainAccountPinned || !agent.ownerUserId) return null;
  const { nextAccountPlan } = await import("../spill");
  for (const other of otherPlanKinds(kind)) {
    // No account of that kind is the run's own: a placeholder id keeps none of them, so only shared ones are taken.
    const probe: BrainPlan = {
      kind: other as BrainPlan["kind"],
      account: { id: "00000000-0000-4000-8000-000000000000", label: "", status: "active" },
      session: { id: "", resume: false, machineId, cwd: "" },
    } as BrainPlan;
    const next = await nextAccountPlan(deps, agent, probe, [], { asker });
    const account = next.plan?.account;
    if (account) return { kind: other, accountId: account.id, label: account.label };
  }
  return null;
}
