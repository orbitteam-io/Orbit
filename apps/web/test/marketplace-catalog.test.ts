import { expect, test } from "bun:test";
import { categories, face, findProfiles, profiles, toolProfiles } from "@cyryx-orbit/client/lib/marketplace/catalog";
import { englishAgentCopy } from "@cyryx-orbit/client/lib/marketplace/english";
import { recommendProfiles } from "@cyryx-orbit/client/lib/marketplace/recommend";
import { AGENT_ORBIS } from "@cyryx-orbit/ui";

const portugueseOnly =
  /\b(você|vocês|usuários?|equipe|objetivo|período|fornecid[oa]s?|peça|ações?|especialista|transforme|identifique|evidências|responsáveis?|próxim[oa]|decisões|apenas|nunca|solicite|alegue|confirme|resumo|fontes|perguntas|abertas|jurídic[oa]|médic[oa]|irreversível)\b/iu;

function withoutProductName(value: string, product?: string) {
  return product ? value.replaceAll(product, "product") : value;
}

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

test("all 793 English profiles contain complete English copy", () => {
  expect(profiles).toHaveLength(793);
  for (const profile of profiles) {
    expect(profile.name.trim().length).toBeGreaterThan(1);
    for (const field of ["role", "description", "prompt", "instructions"] as const) {
      const english = profile.en[field].trim();
      expect(english.length).toBeGreaterThan(8);
      expect(english).not.toBe(profile.pt[field].trim());
      expect(withoutProductName(english, profile.tool)).not.toMatch(portugueseOnly);
    }
  }
});

test("tool specialists describe the data source they can actually use", () => {
  for (const profile of toolProfiles) {
    expect(profile.en.instructions).toContain("Never request credentials or claim an unavailable integration.");
    if (profile.kind === "Connector") {
      expect(profile.en.prompt).toContain(`authorized ${profile.tool} data available in Orbit`);
      expect(profile.en.instructions).toContain(`authorized ${profile.tool} data available in Orbit`);
      expect(profile.en.prompt).not.toContain("export");
    } else {
      expect(profile.en.prompt).toContain(`${profile.tool} export`);
      expect(profile.en.instructions).toContain(`authorized ${profile.tool} export`);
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

test("English display localizes all saved Portuguese templates without changing custom fields", () => {
  for (const profile of profiles) {
    const original = {
      name: profile.name,
      appearance: { portrait: profile.portrait },
      role: profile.pt.role,
      instructions: profile.pt.instructions,
    };
    const shown = englishAgentCopy(original);
    expect(shown.role).toBe(profile.en.role);
    expect(shown.instructions).toBe(profile.en.instructions);
    expect(original.instructions).toBe(profile.pt.instructions);
    const edited = { ...original, role: "Custom role", instructions: "My own workflow" };
    expect(englishAgentCopy(edited)).toBe(edited);
  }
  expect(englishAgentCopy({ name: "Argo", role: "Engenharia" }).role).toBe("Engineering");
  expect(englishAgentCopy({ name: "Cosmo", role: "Suporte" }).role).toBe("Support");
  expect(englishAgentCopy({ name: "Custom", role: "Engenharia" }).role).toBe("Engenharia");
  expect(findProfiles(profiles, "comunicacao", "", "en")).toHaveLength(0);
  expect(findProfiles(profiles, "comunicacao", "", "pt").length).toBeGreaterThan(0);
});

test("Kepler ranks needs across the full catalog with transparent evidence", () => {
  const sales = recommendProfiles(profiles, "Qualify sales leads in our CRM and prepare follow-ups", "en");
  expect(sales).toHaveLength(3);
  expect(sales.every((item) => item.score > 0 && item.evidence.length > 0)).toBe(true);
  expect(sales.some((item) => item.profile.category === "Sales" || item.profile.tool === "CRM")).toBe(true);

  expect(recommendProfiles(profiles, "Which agent should I hire for customer support?", "en")[0]?.profile.name).toBe(
    "Careline",
  );
  expect(recommendProfiles(profiles, "Who should I hire for lead generation?", "en")[0]?.profile.name).toBe("Leadflow");
  const github = recommendProfiles(profiles, "Review our GitHub code and debug a deployment", "en");
  expect(github[0]?.evidence).toContain("GitHub");
  expect(github[0]?.profile.tool).toBe("GitHub");

  const portuguese = recommendProfiles(profiles, "Preciso analisar dados e montar um dashboard", "pt");
  expect(portuguese.some((item) => item.profile.category === "Data & Analytics")).toBe(true);
  expect(recommendProfiles(profiles, "Which agent should I hire for GitHub?", "en")[0]?.profile.tool).toBe("GitHub");
  expect(recommendProfiles(profiles, "Qual agente contratar para analisar dados?", "pt")[0]?.profile.category).toBe(
    "Data & Analytics",
  );
  expect(recommendProfiles(profiles, "please help me with this", "en")).toEqual([]);
});
