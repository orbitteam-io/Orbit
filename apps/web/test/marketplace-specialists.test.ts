import { describe, expect, test } from "bun:test";
import { specialists } from "@cyryx-orbit/client/lib/marketplace/specialists";

const ids = [
  "helix",
  "echo",
  "meridian",
  "vector",
  "relay",
  "quasar",
  "prism",
  "forge",
  "spark",
  "pulsar",
  "cadence",
  "memo",
  "beacon",
  "lumen",
  "tempo",
  "tone",
  "muse",
  "frame",
  "facet",
  "arcade",
  "ledger",
  "habitat",
  "flora",
  "harbor",
  "scout",
  "station",
  "gather",
  "orbitra",
  "northstar",
  "proto",
  "verity",
  "pilot",
  "parley",
  "signal",
  "bridge",
  "splice",
  "amplify",
  "closer",
  "halo",
  "porter",
  "sentinel",
  "value",
  "radar",
  "nightwatch",
  "followthrough",
  "adscope",
  "talentpulse",
  "link",
  "forecast",
  "qualify",
  "prospect",
  "deepfield",
  "dial",
  "skip",
  "scribe",
  "showcase",
  "archive",
  "careline",
  "coach",
  "accountmap",
  "alliance",
  "leadflow",
  "metric",
  "canvas",
  "priority",
  "stage",
  "spendguard",
  "testbench",
  "chief",
  "kernel",
  "pitch",
  "sequence",
  "proof",
  "clarity",
  "path",
  "insight",
  "momentum",
  "webops",
  "position",
  "horizon",
  "recent",
  "sitescan",
  "brief",
  "cut",
  "motion",
  "daybreak",
  "vital",
  "saver",
  "webcraft",
  "nest",
  "accord",
  "steward",
  "watchtower",
  "crucible",
] as const;

describe("marketplace specialists", () => {
  test("keeps the complete 94-specialist source order with original Orbit names", () => {
    expect(specialists.map(({ id }) => id)).toEqual([...ids]);
    expect(new Set(specialists.map(({ id }) => id)).size).toBe(94);
    expect(new Set(specialists.map(({ name }) => name)).size).toBe(94);
  });

  test("every specialist is ready to hire in English and Brazilian Portuguese", () => {
    for (const specialist of specialists) {
      expect(specialist.category).toMatch(/^[A-Z][A-Za-z ]+$/);
      expect(specialist.orbi).toMatch(/^(kepler|argo|lyra|nova|orion|cosmo|atlas|sol|vega)$/);
      for (const locale of [specialist.en, specialist.pt]) {
        expect(locale.role.length).toBeGreaterThan(8);
        expect(locale.description.length).toBeGreaterThan(30);
        expect(locale.instructions.length).toBeGreaterThan(250);
        expect(locale.prompt.length).toBeGreaterThan(35);
      }
      expect(specialist.en.instructions).toContain("Ask before any external");
      expect(specialist.pt.instructions).toContain("Peça aprovação antes");
      expect(specialist.en.instructions).toContain("Never claim access");
      expect(specialist.pt.instructions).toContain("Nunca alegue acesso");
    }
  });

  test("sensitive specialists keep their explicit domain guardrails", () => {
    expect(specialists.find(({ id }) => id === "ledger")?.en.instructions).toContain("personalized financial");
    expect(specialists.find(({ id }) => id === "vital")?.en.instructions).toContain("never diagnose");
    expect(specialists.find(({ id }) => id === "accord")?.en.instructions).toContain("without diagnosing");
    expect(specialists.find(({ id }) => id === "harbor")?.en.instructions).toContain("protected characteristics");
    expect(specialists.find(({ id }) => id === "sentinel")?.en.instructions).toContain("private individuals");
  });
});
