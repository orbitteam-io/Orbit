import { expect, test } from "bun:test";
import { AGENT_ORBIS } from "@cyryx-orbit/ui";
import { categories, face, findProfiles, profiles, toolProfiles } from "../src/features/marketplace/catalog";

test("every supplied row has a distinct hireable profile and a persisted Orbit appearance", () => {
  expect(profiles).toHaveLength(793);
  expect(toolProfiles.filter((x) => x.kind === "Plugin")).toHaveLength(672);
  expect(toolProfiles.filter((x) => x.kind === "Connector")).toHaveLength(27);
  expect(new Set(profiles.map((x) => x.id)).size).toBe(793);
  expect(new Set(profiles.map((x) => x.name)).size).toBe(793);
  expect(profiles.map((p) => p.portrait).sort((a, b) => a - b)).toEqual(Array.from({ length: 793 }, (_, i) => i + 1));
  for (const p of profiles) {
    expect(AGENT_ORBIS).toContain(face(p.orbi));
    if (p.tool) {
      expect(categories[p.category]).toBeDefined();
      expect(p.en.instructions).toContain(p.tool);
      expect(p.pt.instructions).toContain(p.tool);
    }
  }
});
test("search matches normalized names, specialties, tools and Portuguese accents", () => {
  expect(findProfiles(profiles, "HELiX", "Research")[0]?.name).toBe("Helix");
  expect(findProfiles(profiles, "github", "").some((x) => x.tool === "GitHub")).toBe(true);
  expect(findProfiles(profiles, "comunicacao", "Inbox and Collaboration").length).toBeGreaterThan(0);
  expect(findProfiles(profiles, "Helix", "Sales")).toHaveLength(0);
  expect(findProfiles(profiles, "not-a-real-profile-1234", "")).toHaveLength(0);
});
