import { expect, test } from "bun:test";
import { orbitBody } from "../src/agent/orbit-body";

test("the pilot keeps the signature bodies distinct and the ring reserved", () => {
  const crew = ["Argo", "Lyra", "Nova", "Orion", "Atlas", "Vega", "Cosmo"].map((name) => orbitBody({ name }));
  expect(crew.map((o) => o.shape)).toEqual(["diamond", "cloud", "star", "comet", "hexagon", "triangle", "moon"]);
  expect(new Set(crew.map((o) => o.color)).size).toBe(7);
  expect(orbitBody({ navigator: true, color: "#abc123" }).shape).toBe("saturn");
  expect(orbitBody({ name: "Kepler", key: "agent:copy" }).shape).not.toBe("saturn");
});

test("an old or repeated catalog look can identify a new specialist without a write", () => {
  const look = Object.freeze({ name: "Editing", world: "ice", orbi: "orb-20", color: "sky" });
  const team = Array.from({ length: 150 }, (_, i) => orbitBody({ ...look, key: `agent:${i}` }));
  expect(new Set(team.map((o) => o.seed)).size).toBe(150);
  expect(new Set(team.map((o) => o.color)).size).toBe(150);
  expect(team[90]).toEqual(orbitBody({ ...look, key: "agent:90", name: "Revised" }));
  expect(orbitBody({ ...look, key: "agent:90", color: "#418dda" }).color).toBe("#418dda");
});
