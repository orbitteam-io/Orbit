import { describe, expect, test } from "bun:test";
import { profiles } from "../src/marketplace/catalog";
import { recommendProfiles } from "../src/marketplace/recommend";

const first = (need: string, lang: "en" | "pt" = "en") => recommendProfiles(profiles, need, lang)[0]?.profile;

describe("marketplace recommendations", () => {
  test("understands natural growth requests in both supported languages", () => {
    expect(first("I need help growing Orbit")?.name).toBe("Momentum");
    expect(first("Help us grow acquisition and conversion with A/B tests")?.name).toBe("Momentum");
    expect(first("Preciso crescer o Orbit")?.name).toBe("Momentum");
    expect(first("Experimentos contínuos de aquisição, conversão e testes A/B", "pt")?.name).toBe("Momentum");
  });

  test("finds the intended specialist for support, analytics, and sales coaching", () => {
    expect(first("Which agent should handle customer support replies?")?.name).toBe("Careline");
    expect(first("Qual agente deve responder clientes do suporte?", "pt")?.name).toBe("Careline");
    expect(first("Use an AWS Data Analytics export to investigate weekly anomalies")?.name).toBe("Vega Sky");
    expect(first("Coach our sales team from forty call transcripts")?.name).toBe("Cadence");
    expect(first("Treinamento de vendas com transcrições de calls", "pt")?.name).toBe("Cadence");
  });

  test("keeps exact names and exact tools authoritative", () => {
    expect(first("What does Momentum do?")?.name).toBe("Momentum");
    expect(first("Careline")?.name).toBe("Careline");
    expect(first("Postman Orbit")?.tool).toBe("Postman Orbit");
  });

  test("does not mistake the product name or generic filler for a catalog need", () => {
    expect(recommendProfiles(profiles, "Orbit", "en")).toEqual([]);
    expect(recommendProfiles(profiles, "Please help me with this", "en")).toEqual([]);
    expect(recommendProfiles(profiles, "Quero ajuda com isso", "pt")).toEqual([]);
  });

  test("preserves bounds and evidence", () => {
    expect(profiles).toHaveLength(793);
    const results = recommendProfiles(profiles, "customer support", "en", 2);
    expect(results).toHaveLength(2);
    expect(results.every(({ score, evidence }) => score > 0 && evidence.length > 0)).toBe(true);
    expect(recommendProfiles(profiles, "customer support", "en", 0)).toEqual([]);
  });
});
