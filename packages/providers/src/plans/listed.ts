import { CODING_PLANS, type CodingPlan, isPlanId, type PlanId, type PlanModel } from "./coding";

/*
 * A plan's live list of models (`modelsUrl`): how its answer is read, what this process has learned from it, and the
 * plan a turn runs with when a computer's copy of the table is older than the list.
 */

/** What each plan's list last said in this process; empty until read (and always empty on a computer). */
const fromLists = new Map<PlanId, CodingPlan>();

/** A plan by id, with the models its list last gave where it has been read. */
export const planOf = (id: unknown): CodingPlan | undefined => {
  if (!isPlanId(id)) return undefined;
  return fromLists.get(id) ?? CODING_PLANS[id];
};

/** Keeps what a plan's list gave: on the server from `readPlanModels`, in the apps as the server passes it on. */
export function learnPlanModels(lists: Partial<Record<string, readonly PlanModel[]>>) {
  for (const [id, models] of Object.entries(lists)) {
    if (!isPlanId(id) || !models?.length) continue;
    if (fromLists.get(id)?.claudeCode.models === models) continue;
    const table = CODING_PLANS[id];
    fromLists.set(id, { ...table, claudeCode: { ...table.claudeCode, models } });
  }
}

/** Everything `learnPlanModels` holds, for the server to pass on. */
export function learnedPlanModels(): Record<string, PlanModel[]> {
  const out: Record<string, PlanModel[]> = {};
  for (const [id, plan] of fromLists) out[id] = plan.claudeCode.models.slice();
  return out;
}

/** The learned list of one plan alone, without the table behind it. */
export const learnedPlan = (id: PlanId): CodingPlan | undefined => fromLists.get(id);

/**
 * A model id a list may give: it ends up in Claude Code's `--model` and environment, so a plain name of a sane length,
 * and never a word that already means something to the pickers (`auto`) or to Claude Code (its aliases).
 */
export function isListedModelId(v: unknown): v is string {
  if (typeof v !== "string" || !/^[A-Za-z0-9][\w.-]{0,79}$/.test(v)) return false;
  return !/^(?:auto|default|opus|sonnet|haiku|fable)$/i.test(v);
}

/** No plan lists anywhere near this many: an answer longer than this is not a list of models. */
const LIST_CEILING = 300;

/** Makers named by a `canonical_id`'s first part where that part, capitalized, isn't the name we use. */
const MAKER_OF_PREFIX: Readonly<Record<string, string>> = {
  anthropic: "anthropic",
  deepseek: "deepseek",
  google: "gemini",
  minimax: "minimax",
  moonshotai: "moonshot",
  openai: "openai",
  stepfun: "StepFun",
  xai: "xAI",
  zhipuai: "zai",
};

/** The maker of a listed model, by the first part of its `canonical_id`; the plan's own maker when that says nothing. */
function makerOf(canonicalId: unknown, plan: CodingPlan): string {
  const head = typeof canonicalId === "string" ? (canonicalId.split("/", 1)[0] ?? "") : "";
  if (!/^[a-z][a-z0-9-]{0,39}$/i.test(head)) return plan.maker;
  return Object.hasOwn(MAKER_OF_PREFIX, head)
    ? (MAKER_OF_PREFIX[head] as string)
    : head[0]?.toUpperCase() + head.slice(1);
}

/** The parts of one model in a list's answer that are read. */
interface ListEntry {
  id?: unknown;
  name?: unknown;
  canonical_id?: unknown;
  type?: unknown;
  capabilities?: { tools?: { supported?: unknown } };
  cost?: { text?: { input?: { price?: unknown }; output?: { price?: unknown } } };
}

/** One list entry as a plan model, or null when it is no chat model that calls tools (every turn calls them). */
function entryModel(entry: ListEntry, plan: CodingPlan): PlanModel | null {
  const id = entry?.id;
  if (!isListedModelId(id)) return null;
  if (entry.type !== "chat" || entry.capabilities?.tools?.supported === false) return null;
  const known = plan.claudeCode.models.find((m) => m.id === id);
  const maker = makerOf(entry.canonical_id, plan);
  const text = entry.cost?.text;
  const free = text?.input?.price === 0 && text.output?.price === 0;
  // OpenCode's rules for each kind (opencode.ai/v2/docs/console/go, 2026-11-06): DeepSeek's need the Global region, a
  // "Contributor" model needs training allowed, paid or free.
  const training: PlanModel["needs"] = /contributor/i.test(id) ? (free ? "freeTraining" : "paidTraining") : undefined;
  const needs = known?.needs ?? (maker === "deepseek" ? "globalRegion" : training);
  const noPictures = known === undefined ? maker === "deepseek" : known.images === false;
  const name = typeof entry.name === "string" ? entry.name.trim() : "";
  const readable = name !== "" && !/\p{C}/u.test(name);
  const out: PlanModel = { id, label: readable ? name.slice(0, 80) : id, maker };
  if (known?.alias) out.alias = known.alias;
  if (known?.tag) out.tag = known.tag;
  if (needs) out.needs = needs;
  if (free) out.free = true;
  if (noPictures) out.images = false;
  return out;
}

/**
 * The plan's models from its list's answer, or none when the answer isn't one. Names, makers and prices come from the
 * list, alias and tag from the table. A table model the list leaves out is dropped unless an alias runs it, since the
 * computers map aliases from their own copy of the table. Models end up grouped by maker, in order of first sight.
 */
export function readPlanModels(plan: CodingPlan, body: unknown): PlanModel[] {
  const entries = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(entries) || entries.length > LIST_CEILING) return [];
  const byId = new Map<string, PlanModel>();
  for (const entry of entries as ListEntry[]) {
    const read = entryModel(entry, plan);
    if (read) byId.set(read.id, read);
  }
  if (byId.size === 0) return [];
  const table = plan.claudeCode.models;
  const inTable = new Set(table.map((m) => m.id));
  const ordered: PlanModel[] = [];
  for (const m of table) {
    const live = byId.get(m.id);
    if (live) ordered.push(live);
    else if (m.alias) ordered.push(m);
  }
  for (const m of byId.values()) if (!inTable.has(m.id)) ordered.push(m);
  const groups = new Map<string | undefined, PlanModel[]>();
  for (const m of ordered) {
    const group = groups.get(m.maker);
    if (group) group.push(m);
    else groups.set(m.maker, [m]);
  }
  return [...groups.values()].flat();
}

/**
 * The plan a turn runs with on a computer whose copy of the table may be older than the plan's list: the id the server
 * picked from that list (`claudeCodeModel` there already turned anything else into `sonnet`) counts as the plan's.
 * Only for a plan with a list, and only an id shaped like a listed one.
 */
export function planForTurn(plan: CodingPlan, value: unknown): CodingPlan {
  if (!plan.modelsUrl || !isListedModelId(value)) return plan;
  const { models } = plan.claudeCode;
  if (models.some((m) => m.id === value)) return plan;
  return { ...plan, claudeCode: { ...plan.claudeCode, models: [...models, { id: value, label: value }] } };
}
