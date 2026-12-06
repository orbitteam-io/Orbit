import { CUSTOMER_PLAYBOOKS } from "./customers";
import { FINANCE_PLAYBOOKS } from "./finance";
import { GENERALIST_OPERATOR } from "./general";
import { MARKETING_PLAYBOOKS } from "./marketing";
import { OPERATIONS_PLAYBOOKS } from "./operations";
import { PERSONAL_PLAYBOOKS } from "./personal";
import { PRODUCT_PLAYBOOKS } from "./product";
import { SALES_PLAYBOOKS } from "./sales";
import type { Playbook } from "./types";

export * from "./types";

/**
 * The library of expert playbooks (ADR 0275): every agent is born with its field's, as skills of its workspace. The
 * generalist's is last: it is what an agent gets when its role names no field.
 */
export const PLAYBOOKS: readonly Playbook[] = [
  ...MARKETING_PLAYBOOKS,
  ...SALES_PLAYBOOKS,
  ...FINANCE_PLAYBOOKS,
  ...CUSTOMER_PLAYBOOKS,
  ...PRODUCT_PLAYBOOKS,
  ...OPERATIONS_PLAYBOOKS,
  ...PERSONAL_PLAYBOOKS,
  GENERALIST_OPERATOR,
];

export const PLAYBOOK_IDS = PLAYBOOKS.map((p) => p.id);
export const FALLBACK_PLAYBOOK = GENERALIST_OPERATOR.id;
/** An agent's playbooks at most: its main one and the ones it pairs with. */
export const MAX_AGENT_PLAYBOOKS = 3;

const byId = new Map(PLAYBOOKS.map((p) => [p.id, p]));
export const playbookOf = (id: string) => byId.get(id) ?? null;
export const isPlaybookId = (v: unknown): v is string => typeof v === "string" && byId.has(v);

/** Lower case, no accents, words split by single spaces and padded, so a keyword matches whole words only. */
export const playbookWords = (text: string) =>
  ` ${text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9&]+/g, " ")
    .trim()} `;

const keywordsOf = new Map(PLAYBOOKS.map((p) => [p.id, p.keywords.map((k) => playbookWords(k))]));

/**
 * The playbook an agent's role, name and instructions call for: the role weighs most, then the name, then the
 * instructions; each keyword counts once. Null: none matches.
 */
export function matchPlaybook(agent: { role?: string | null; name?: string | null; instructions?: string | null }) {
  const role = playbookWords(agent.role ?? "");
  const name = playbookWords(agent.name ?? "");
  const text = playbookWords((agent.instructions ?? "").slice(0, 4000));
  let best: { id: string; score: number } | null = null;
  for (const p of PLAYBOOKS) {
    let score = 0;
    for (const k of keywordsOf.get(p.id) ?? []) {
      if (role.includes(k)) score += 6;
      else if (name.includes(k)) score += 3;
      else if (text.includes(k)) score += 1;
    }
    if (score > 0 && (!best || score > best.score)) best = { id: p.id, score };
  }
  return best?.id ?? null;
}

/**
 * The playbooks an agent is born with: the ones named (known ids, in order), else the one its role calls for, else the
 * generalist's; then what the main one pairs with, up to `MAX_AGENT_PLAYBOOKS`.
 */
export function playbooksFor(
  agent: { role?: string | null; name?: string | null; instructions?: string | null },
  named?: readonly string[] | null,
) {
  const given = [...new Set((named ?? []).filter(isPlaybookId))];
  const main = given[0] ?? matchPlaybook(agent) ?? FALLBACK_PLAYBOOK;
  const ids = [main, ...given.slice(1), ...(playbookOf(main)?.pairs ?? [])];
  return [...new Set(ids)].filter(isPlaybookId).slice(0, MAX_AGENT_PLAYBOOKS);
}

/**
 * What leads an expert playbook's line in the agent's list of skills: its own craft, used before it acts, so it works by
 * its method from its first message.
 */
export const PLAYBOOK_MARK =
  "Your expert playbook, the method of your craft: load it before any task it covers and follow its heuristics, method and checklist.";

/** The catalog as Kepler reads it in its tool: one line each. */
export const playbookCatalog = () => PLAYBOOKS.map((p) => `${p.id}: ${p.title}. ${p.line}`).join("\n");
