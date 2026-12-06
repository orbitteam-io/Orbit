import { expect, test } from "bun:test";
import { createAgent } from "../src/agents.js";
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
