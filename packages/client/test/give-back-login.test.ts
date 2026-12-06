import { expect, test } from "bun:test";
import type { AgentBrain, AgentBrainInput } from "../src/api/types";
import { giveBackLogin, loginHolders } from "../src/lib/ai-choice";

test("a login taken from other agents: who loses it, and Desfazer gives each back what it thought with", async () => {
  expect(loginHolders({ usedByIds: ["alya", "tycho", "bianca"] }, "alya")).toEqual(["tycho", "bianca"]);
  // A shared login thinks for several agents: taking it takes it from nobody.
  expect(loginHolders({ shared: true, usedByIds: ["tycho"] }, "alya")).toEqual([]);
  expect(loginHolders({}, "alya")).toEqual([]);

  const brains: Record<string, Partial<AgentBrain>> = {
    tycho: { brain: "claude_code", account: "acc-1", model: "claude-opus" },
  };
  const saved: [string, AgentBrainInput][] = [];
  const agents = {
    brain: async (_org: string, id: string) => {
      const b = brains[id];
      // Bianca's AI isn't this person's to read: she is left as the move left her.
      if (!b) throw new Error("forbidden");
      return b as AgentBrain;
    },
    setBrain: async (_org: string, id: string, input: AgentBrainInput) => {
      saved.push([id, input]);
      return {} as AgentBrain;
    },
  };
  const giveBack = await giveBackLogin(agents, "org", ["tycho", "bianca"]);
  // Read before the move: what the move changes afterwards doesn't matter.
  brains.tycho = { brain: "model", account: null, model: null };
  expect(saved).toEqual([]);
  await giveBack();
  expect(saved).toEqual([["tycho", { brain: "claude_code", account: "acc-1", model: "claude-opus" }]]);
});
