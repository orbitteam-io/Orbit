import { DEFAULT_CONTEXT_WINDOW, type ModelInfo } from "./info";
import { MODEL_CATALOG } from "./table";

/*
 * Where a model id is looked up: the fixed table first, then what a provider listed while the server runs
 * (OpenRouter's long list), and for `custom:` ids a workspace's own endpoint (ADR 0146).
 */

const inTable = (id: string) => Object.hasOwn(MODEL_CATALOG, id);

/** Models a provider listed while running, in its list's order. Never one of the table's ids. */
let runtimeList = new Map<string, ModelInfo>();

/** Takes a provider's new list, dropping any id the table already has. */
export function setListedModels(models: Record<string, ModelInfo>) {
  const kept = new Map<string, ModelInfo>();
  for (const [id, info] of Object.entries(models)) if (!inTable(id)) kept.set(id, info);
  runtimeList = kept;
}

/** Every model: the table's in its order, then the listed ones. */
export const listedModels = (): [string, ModelInfo][] => Object.entries(MODEL_CATALOG).concat([...runtimeList]);

// A workspace endpoint's id names its credential, so neither another workspace's models nor the table's collide.
const ENDPOINT_ID = /^custom:([0-9a-f-]{36}):(.+)$/;

export const customModelId = (credentialId: string, model: string) => `custom:${credentialId}:${model}`;

/** The credential and the endpoint's own name for a `custom:` id; null for any other id. */
export function parseCustomModel(id: string): { credentialId: string; model: string } | null {
  const [, credentialId, model] = ENDPOINT_ID.exec(id) ?? [];
  return credentialId && model ? { credentialId, model } : null;
}

export const isCustomModel = (id: string) => ENDPOINT_ID.test(id);

/** Each workspace's endpoint models, by organization id. */
const endpointsByOrg = new Map<string, Map<string, ModelInfo>>();
/**
 * Every endpoint model this process has seen, kept after it goes away so a call already in flight can still be
 * priced. Only `modelInfo` reads it: whether a workspace may call one is `customModelOf`.
 */
const everSeen = new Map<string, ModelInfo>();

/**
 * Sets a workspace's endpoint models (full `custom:` ids); an empty record forgets them. Runs before every model call,
 * so it does nothing at all for the many workspaces with no endpoint.
 */
export function setCustomModels(orgId: string, models: Record<string, ModelInfo>) {
  const rows = Object.entries(models);
  if (!rows.length) {
    endpointsByOrg.delete(orgId);
    return;
  }
  for (const [id, info] of rows) everSeen.set(id, info);
  endpointsByOrg.set(orgId, new Map(rows));
}

/** A workspace's endpoint models in the order they were set. */
export const customModelsOf = (orgId: string): [string, ModelInfo][] => Array.from(endpointsByOrg.get(orgId) ?? []);

/** One of this workspace's endpoint models; undefined for any other workspace's. */
export const customModelOf = (orgId: string, id: string) => endpointsByOrg.get(orgId)?.get(id);

/** How good an endpoint model's last test was for an agent, lower is better: tool calls are how agents work. */
const TEST_RANK: Record<string, number> = { ok: 0, unchecked: 1, no_tools: 2, failed: 3 };

/**
 * The endpoint model an agent runs when none is named (Automático on an endpoint key, or a key just connected): the
 * best last test, the admin's order breaking ties. Its `custom:` id, or null when the endpoint lists none.
 */
export function endpointModelId(
  credentialId: string,
  models: readonly { id: string; check?: "ok" | "no_tools" | "failed" | null }[],
): string | null {
  // A result this code doesn't know never wins nor loses a comparison (NaN).
  const rank = (m: (typeof models)[number]) => {
    const check = m.check ?? "unchecked";
    return Object.hasOwn(TEST_RANK, check) ? (TEST_RANK[check] as number) : Number.NaN;
  };
  const chosen = models.reduce<(typeof models)[number] | undefined>(
    (best, m) => (best === undefined || rank(m) < rank(best) ? m : best),
    undefined,
  );
  return chosen ? customModelId(credentialId, chosen.id) : null;
}

/** A model of the table, of a runtime list, or of an endpoint this process has loaded (even one gone since). */
export function modelInfo(model: string): ModelInfo | undefined {
  if (inTable(model)) return MODEL_CATALOG[model];
  return (isCustomModel(model) ? everSeen : runtimeList).get(model);
}

export const isKnownModel = (model: string) => modelInfo(model) !== undefined;

/** A model's window in tokens, `DEFAULT_CONTEXT_WINDOW` when nothing says. */
export const contextWindowOf = (model: string) => modelInfo(model)?.contextWindow ?? DEFAULT_CONTEXT_WINDOW;

/**
 * The name with a closing `[…]` taken off (`claude-opus-5-5[1m]` → `claude-opus-5-5`): from the first `[` after the
 * last `]` that comes before the final one. Found by index, never a pattern, because the name may come from a computer
 * and a pattern can backtrack badly over a long run of `[`.
 */
function stripBracketTag(name: string): string {
  const last = name.length - 1;
  if (name[last] !== "]") return name;
  const previousClose = last === 0 ? -1 : name.lastIndexOf("]", last - 1);
  const open = name.indexOf("[", previousClose + 1);
  if (open < 0 || open >= last) return name;
  return name.slice(0, open);
}

/** The priced id behind a name a CLI reports (`claude-opus-5-5[1m]`, a dated `…-20261001`); null when none is. */
export function catalogModelOf(model: string | null | undefined): string | null {
  if (!model) return null;
  const id = stripBracketTag(model).replace(/-\d{8}$/, "");
  return id && isKnownModel(id) ? id : null;
}
