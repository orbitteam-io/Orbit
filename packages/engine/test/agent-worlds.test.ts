import { expect, test } from "bun:test";
import { createAgent, listAgents } from "../src/agents.js";
import { freshLook } from "../src/appearance.js";
import { setup } from "./fixtures.js";

const MODEL = { model: "claude-sonnet-5-5" };

// ADR 0270: a new agent made without a world wears one no agent of the team wears, else a color and world pair.
test("each new agent gets a world the team does not wear yet, and a chosen look keeps its parts", async () => {
  const f = await setup();
  const worlds = new Set<string>();
  for (const name of ["Ana", "Talia", "Cyrus", "Hydra", "Edu", "Fabi"]) {
    const agent = await createAgent(f.db, f.owner.id, f.org.id, { name, handle: name.toLowerCase() }, MODEL);
    const world = agent.appearance?.world;
    expect(world).toBeString();
    expect(worlds.has(world as string)).toBe(false);
    worlds.add(world as string);
  }
  const chosen = await freshLook(f.db, f.org.id, "gil", { color: "rose", eyes: "happy", accessory: "crown" } as never);
  expect(chosen).toMatchObject({ color: "rose", eyes: "happy", accessory: "crown" });
  expect(worlds.has(chosen.world as string)).toBe(false);
});

// ADR 0280 addendum of 2026-12-08: new agents also take a color nobody wears while one is free, never the navigator's teal.
test("new agents take colors nobody wears yet, never teal", async () => {
  const f = await setup();
  const worn = new Set<string>();
  for (const a of await listAgents(f.db, f.owner.id, f.org.id)) worn.add(a.appearance?.color ?? "sky");
  const colors: string[] = [];
  for (const name of ["Ana", "Talia", "Cyrus", "Hydra"]) {
    const agent = await createAgent(f.db, f.owner.id, f.org.id, { name, handle: name.toLowerCase() }, MODEL);
    colors.push(agent.appearance?.color as string);
  }
  expect(colors).not.toContain("teal");
  expect(new Set(colors).size).toBe(colors.length);
  for (const c of colors) expect(worn.has(c)).toBe(false);
});

// ADR 0280 addendum of 2026-12-08: every new agent wears a painted Orbi nobody in the workspace wears, never Kepler.
test("new agents each wear an Orbi of their own, and a chosen one is kept", async () => {
  const f = await setup();
  const orbis: string[] = [];
  for (const name of ["Ana", "Talia", "Cyrus", "Hydra", "Edu", "Fabi", "Gil", "Hana"]) {
    const agent = await createAgent(f.db, f.owner.id, f.org.id, { name, handle: name.toLowerCase() }, MODEL);
    orbis.push(agent.appearance?.orbi as string);
  }
  for (const o of orbis) expect(o).toBeString();
  expect(orbis).not.toContain("kepler");
  expect(new Set(orbis).size).toBe(orbis.length);
  const chosen = await freshLook(f.db, f.org.id, "ivo", {
    color: "rose",
    eyes: "happy",
    accessory: "none",
    orbi: "orb-07",
  } as never);
  expect(chosen.orbi).toBe("orb-07");
});
