import { expect, test } from "bun:test";
import type { Agent } from "../src/api/types";
import { workspaceOrbis } from "../src/lib/workspace-orbis";

function agent(id: string, appearance?: Agent["appearance"], name = id) {
  return { id, name, appearance, createdAt: "2026-12-01" } as Agent;
}

test("the named moon stays Cosmo across sorting, listing and repeated hires", () => {
  const atlas = agent("a", { orbi: "cosmo", eyes: "dots" }, "Atlas");
  const cosmo = { ...agent("b", { orbi: "cosmo" }, "Cosmo"), listed: false };
  const kepler = { ...agent("k", { orbi: "cosmo" }), builtin: "right_hand" } as Agent;
  const team = [atlas, cosmo, kepler];
  const result = workspaceOrbis(team);
  expect(result[1]).toBe(cosmo);
  expect(result[2]).toBe(kepler);
  expect(result[0]?.workspacePortrait).toBeGreaterThan(793);
  expect(result[0]?.appearance).toBe(atlas.appearance);
  expect(atlas.workspacePortrait).toBeUndefined();
  expect(workspaceOrbis([...team].reverse()).reverse()).toEqual(result);
  expect(workspaceOrbis([...team, agent("z", { orbi: "cosmo" })]).slice(0, 3)).toEqual(result);
});

test("aliases, copied catalog portraits and missing looks do not reuse a silhouette", () => {
  const list = [
    agent("a", { orbi: "orb-01" }),
    agent("b", { orbi: "orb-26" }),
    agent("c", { portrait: 793 }),
    agent("d", { portrait: 793 }),
    agent("e", { world: "moon" }),
    agent("f"),
    agent("g", { orbi: "kepler" }),
  ];
  const agents = workspaceOrbis(list);
  expect(agents[0]).toBe(list[0]);
  expect(agents[2]).toBe(list[2]);
  const seeds = agents.flatMap((a) => (a.workspacePortrait ? [a.workspacePortrait] : []));
  expect(new Set(seeds).size).toBe(5);
  expect(agents[3]?.appearance?.portrait).toBe(793);
});

test("a large team does not wrap at the catalog size", () => {
  const list = Array.from({ length: 1600 }, (_, i) => agent(String(i), { portrait: 1 }));
  expect(new Set(workspaceOrbis(list).map((a) => a.workspacePortrait ?? a.appearance?.portrait)).size).toBe(
    list.length,
  );
});
