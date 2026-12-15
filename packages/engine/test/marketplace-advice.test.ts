import { expect, test } from "bun:test";
import { marketplaceAdvice } from "../src/marketplace-advice";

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
