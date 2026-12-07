import { modelProvider } from "@cyryx-orbit/providers";

/** The router's rules (ADR 0074), as a decision stores them after `rule:`. */
const ROUTER_RULES = ["reply", "only_agent", "follow_up", "coordinator", "default", "alone"] as const;
type RouterRule = (typeof ROUTER_RULES)[number];
const isRouterRule = (name: string): name is RouterRule => (ROUTER_RULES as readonly string[]).includes(name);

/**
 * The step of the router's chain that chose who answers a message that named nobody (ADR 0074): Gyro, a model, the
 * author's own plan (`ownerId` is the author), or a rule. Of the rules, `default` answered with the agent the person
 * talks with, or the best placed one, when nobody was chosen (ADR 0074, R5); `alone` with the best placed one when the
 * person is alone here with two or more agents (ADR 0137 §5); `coordinator` is only ever read, from decisions stored
 * before ADR 0137 retired the team's coordinator (ADR 0093).
 */
export type DecidedBy =
  | { step: "gyro" }
  | { step: "model"; model: string; provider: string }
  | { step: "plan"; brand: "claude" | "chatgpt"; ownerId: string }
  | { step: "rule"; rule: RouterRule };

/** A routed message that reached no agent: nothing could read it and no rule fit (strategy `none`). */
export const MENTION_NEEDED = "mention_needed";

/** The plans whose brain can pick who answers, by the brand the apps show. */
const PLAN_BRANDS: Record<string, "claude" | "chatgpt"> = { claude_code: "claude", codex: "chatgpt" };

/**
 * A stored decision's `strategy` (`gyro`, `llm:<model>`, `plan:<kind>`, `rule:<name>`) as a `DecidedBy`; undefined for
 * any other, such as a mention's judge or a decision older than the chain.
 */
export function decidedByOf(strategy: string, authorUserId: string | null): DecidedBy | undefined {
  if (strategy === "gyro") return { step: "gyro" };
  const colon = strategy.indexOf(":");
  if (colon < 0) return undefined;
  const step = strategy.slice(0, colon);
  const name = strategy.slice(colon + 1);
  switch (step) {
    case "llm":
      return name ? { step: "model", model: name, provider: modelProvider(name) ?? "" } : undefined;
    case "plan": {
      const brand = Object.hasOwn(PLAN_BRANDS, name) ? PLAN_BRANDS[name] : undefined;
      return brand && authorUserId ? { step: "plan", brand, ownerId: authorUserId } : undefined;
    }
    case "rule":
      return isRouterRule(name) ? { step: "rule", rule: name } : undefined;
    default:
      return undefined;
  }
}
