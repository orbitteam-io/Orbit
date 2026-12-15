import { expect, test } from "bun:test";
import { marketplaceAdvice, searchMarketplace } from "../src/marketplace-advice";

test("catalog advice is bounded, read-only and does not copy a user message into the system block", () => {
  expect(marketplaceAdvice("Summarize today's support tickets")).toBeUndefined();
  const reply = marketplaceAdvice("Which agent should I hire for customer support? MY_PRIVATE_DETAIL");
  expect(reply).toContain("Careline");
  expect(reply).not.toContain("MY_PRIVATE_DETAIL");
  expect(reply).toContain("Prefer an existing teammate");
  expect(reply).toContain("never authorizes hiring");
  expect(reply?.split("\n").length).toBeLessThanOrEqual(6);
  expect(marketplaceAdvice("Qual agente contratar para prospecção de vendas?")).toContain("Quasar");
  expect(marketplaceAdvice("Which agent should I hire for GitHub?")).toContain("GitHub");
  expect(marketplaceAdvice("What does Careline do?")).toContain("Support response specialist");
  expect(marketplaceAdvice("Which agent should I hire?")).toContain("clarifying question");
});

test("a vague request asks for clarification and the whole catalog can be browsed", () => {
  const broad = marketplaceAdvice("Preciso de ajuda para crescer o Orbit. Qual agente contratar?");
  expect(broad).toContain("clarifying question");
  expect(broad).not.toContain("profileId=");
  expect(marketplaceAdvice("Teste de decisão. Preciso crescer o Orbit. Qual agente contratar?")).toBe(broad);
  expect(marketplaceAdvice("Which agent should I hire for growth A/B experiments?")).toContain("Momentum");
  expect(marketplaceAdvice("Who can help with GitHub?")).toContain("GitHub");
  const crm = searchMarketplace("CRM");
  expect(crm.guidance).toContain("Results are partial");
  expect(crm.guidance).toContain("No pricing or measurement period");
  const all = new Set<string>();
  let offset: number | null = 0;
  while (offset !== null) {
    const result = searchMarketplace("", "", offset);
    expect(result.catalogSize).toBe(793);
    expect(result.profiles.length).toBeLessThanOrEqual(6);
    for (const row of result.profiles) all.add(row.split("profileId=")[1] ?? "");
    offset = result.nextOffset;
  }
  expect(all.size).toBe(793);
  expect(searchMarketplace("Momentum", "Sales").profiles.some((p) => p.startsWith("Momentum |"))).toBe(false);
  expect(searchMarketplace("Momentum", "Marketing").profiles[0]).toStartWith("Momentum |");
});
