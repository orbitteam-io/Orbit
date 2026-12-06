/*
 * Coding plans whose key thinks through Claude Code on a computer ("key accounts", ADR 0059). Plain data shared by the
 * runner (endpoint, key variable, what each alias runs), the engine and the apps (names, where a key is made, model
 * choices), so it imports nothing. The key is sealed to the computer and stays there: the server never holds or routes
 * it, and a turn's endpoint comes from the runner's own copy of this table.
 *
 * Settings as each maker documents them for Claude Code (2026-10-24): docs.z.ai/devpack/tool/claude,
 * kimi.com/code/docs (third-party tools), platform.minimax.io/docs/coding-plan/claude-code and
 * opencode.ai/v2/docs/console/harnesses/claude-code. Models as each maker lists them (2026-10-30):
 * docs.z.ai/devpack/overview, kimi.com/code/docs/en/kimi-code/models.html, platform.minimax.io/docs/coding-plan/intro
 * and opencode.ai/v2/docs/console/go with its live list. Flagships in their makers' words (2026-10-30):
 * docs.z.ai/guides/llm/glm-5.3, Kimi's models page, Alibaba's Qwen3.8-Max announcement and
 * ai.google.dev/gemini-api/docs/models/gemini-4-argon.
 */

/** Claude Code's model aliases. "Automático" picks one per run; each plan says which of its models an alias runs. */
export type PlanAlias = "opus" | "sonnet" | "haiku";
export const PLAN_ALIASES: readonly PlanAlias[] = ["opus", "sonnet", "haiku"];

/**
 * The picker's word for a model, from its plan's or maker's own description: `smart` the maker's flagship, `fast` its
 * high-speed version, `cheap` the one the plan's limits stretch furthest with.
 */
export type PlanModelTag = "cheap" | "fast" | "smart";

/**
 * A setting the plan's account must allow before the model answers (OpenCode's Settings › Privacy): `globalRegion`
 * its Global region, `paidTraining` paid models that train on what they're sent, `freeTraining` free ones that do.
 */
export type PlanModelNeed = "globalRegion" | "paidTraining" | "freeTraining";

export interface PlanModel {
  /** What Claude Code is sent (`--model`, or `ANTHROPIC_DEFAULT_SONNET_MODEL` for an alias); `[1m]` asks a 1M window. */
  id: string;
  label: string;
  /**
   * The alias it answers for ("Automático"'s tiers, or an agent that chose the alias): `sonnet` on exactly one model,
   * the others on at most one each; an alias a plan leaves out runs `sonnet`'s model. Without one it runs only when
   * chosen by id.
   */
  alias?: PlanAlias;
  tag?: PlanModelTag;
  needs?: PlanModelNeed;
  /** Costs nothing on the plan (its maker prices it at 0): the pickers mark it "Free". */
  free?: true;
  /** Reads text only, no pictures or PDFs: the pickers say so, and an agent that must see screens needs another. */
  images?: false;
  /**
   * Its maker, on a plan selling several makers' models (the picker groups them): an API provider's id when there is
   * one (its name and logo come from `@cyryx-orbit/providers`), else the maker's name.
   */
  maker?: string;
}

export interface CodingPlan {
  /** The account's first name ("GLM Coding"), numbered per owner. */
  label: string;
  /** The plan as its maker sells it ("GLM Coding Plan"), for titles. */
  name: string;
  /** Who sells it: shown beside the logo and in the terms notice ("{{maker}} says…"). */
  maker: string;
  /** Where its owner makes a key. */
  site: string;
  /** A loose shape of its keys (a `RegExp` source), only to catch a paste that is no key. */
  keyPattern: string;
  /** How its keys begin, as the key field's example; absent where the maker publishes no prefix. */
  placeholder?: string;
  claudeCode: {
    /** Its Anthropic Messages endpoint (Claude Code appends `/v1/messages`). */
    baseUrl: string;
    /** The variable Claude Code reads the key from. */
    tokenEnv: "ANTHROPIC_AUTH_TOKEN" | "ANTHROPIC_API_KEY";
    /** Every model that answers through Claude Code, grouped by maker, the aliases' makers first. */
    models: readonly PlanModel[];
    /** The maker's other documented settings. */
    env?: Readonly<Record<string, string>>;
  };
  /**
   * The maker's public list of the plan's models. Once the server has read it, it replaces `claudeCode.models`
   * (`readPlanModels`, `planOf`), so a model the maker adds appears with no release; the table is the fallback.
   */
  modelsUrl?: string;
  /** The maker's usage endpoint for a key (read by `apps/server/runner/plan-usage.ts`). */
  usage?: { url: string; auth: "bearer" | "raw" };
  /** Every model has limits of its own: a refusal while no window of the account is full is that model's alone. */
  limitsPerModel?: true;
}

type ModelExtras = Omit<PlanModel, "id" | "label">;

/** A plan's model: its id, its name, then what else is known of it. */
const model = (id: string, label: string, extras: ModelExtras = {}): PlanModel => ({ id, label, ...extras });

/** One maker's models on a plan that sells many, each marked with that maker (ahead of a text-only mark). */
const from = (maker: string, rows: readonly (readonly [id: string, label: string, extras?: ModelExtras])[]) =>
  rows.map(([id, label, { images, ...extras } = {}]) =>
    model(id, label, { ...extras, maker, ...(images === false ? { images } : {}) }),
  );

/** The `images: false` mark, at the end of a row the way the pickers read it. */
const textOnly = { images: false } as const;

const ZAI = {
  label: "GLM Coding",
  name: "GLM Coding Plan",
  maker: "Z.ai",
  site: "https://z.ai/manage-apikey/apikey-list",
  keyPattern: "^[A-Za-z0-9._-]{16,256}$",
  claudeCode: {
    baseUrl: "https://api.z.ai/api/anthropic",
    tokenEnv: "ANTHROPIC_AUTH_TOKEN",
    // Every tier has both; Flash spends about a third of GLM-5.3's credits a token.
    models: [
      model("glm-5.3[1m]", "GLM-5.3", { alias: "sonnet", tag: "smart" }),
      model("glm-5.3-flash[1m]", "GLM-5.3 Flash", { alias: "haiku", tag: "cheap" }),
    ],
    env: { API_TIMEOUT_MS: "3000000" },
  },
  usage: { url: "https://api.z.ai/api/monitor/usage/quota/limit", auth: "raw" },
} satisfies CodingPlan;

const KIMI = {
  label: "Kimi Code",
  name: "Kimi Code",
  maker: "Kimi",
  site: "https://www.kimi.com/code/console",
  keyPattern: "^[A-Za-z0-9._-]{16,256}$",
  claudeCode: {
    baseUrl: "https://api.kimi.ai/coding/",
    tokenEnv: "ANTHROPIC_API_KEY",
    // Plus or above for `kimi-for-coding` (K2.8 Preview), K3.1 Pro and both K3s; Pro or above for the high-speed ones.
    // K3.1 Pro Highspeed spends about twice K3.1 Pro's quota; K2.7 Code Highspeed is its own model, about three times
    // K2.7 Code's (which the plan doesn't have); K3 256K spends about half of K3's.
    models: [
      model("kimi-for-coding", "Kimi for Coding", { alias: "sonnet" }),
      model("k3.1-pro", "K3.1 Pro", { alias: "opus", tag: "smart" }),
      model("k3.1-pro-highspeed", "K3.1 Pro Highspeed", { tag: "fast" }),
      model("kimi-for-coding-highspeed", "K2.7 Code Highspeed", { tag: "fast" }),
      model("k3", "K3"),
      model("k3-256k", "K3 256K"),
    ],
  },
  usage: { url: "https://api.kimi.com/coding/v1/usages", auth: "bearer" },
} satisfies CodingPlan;

const MINIMAX = {
  label: "MiniMax",
  name: "MiniMax M Plan",
  maker: "MiniMax",
  site: "https://platform.minimax.io/console/plan",
  keyPattern: "^[A-Za-z0-9._-]{16,2048}$",
  claudeCode: {
    baseUrl: "https://api.minimax.io/anthropic",
    tokenEnv: "ANTHROPIC_AUTH_TOKEN",
    models: [model("MiniMax-M3.1-Flash[1m]", "MiniMax M3.1 Flash", { alias: "sonnet" })],
  },
} satisfies CodingPlan;

/*
 * OpenCode Go answers in Anthropic's format for every model, translating the others, and caps each model monthly on
 * its own; `cheap` here means 20,000 requests a month or more by OpenCode's estimates. DeepSeek's models answer only
 * once the OpenCode workspace allows the Global region, and the models that train on what they're sent only once it
 * allows that (paid and free are two switches); none has an alias, so "Automático" never picks one. This is the
 * fallback for its `modelsUrl` (32 models on 2026-11-17, every one here) and the only place each model's alias and tag
 * are known. Zen's free models are not Go's: OpenCode serves its free tier to its own CLI alone ("Free-tier chat
 * models require OpenCode", opencode.ai/v2/docs/console/models, 2026-11-06), so they can't answer through Claude Code.
 */
const OPENCODE_GO_MODELS: readonly PlanModel[] = [
  ...from("minimax", [
    ["minimax-m3", "MiniMax M3", { alias: "sonnet" }],
    ["minimax-m3.1-flash", "MiniMax M3.1 Flash"],
  ]),
  ...from("anthropic", [["claude-haiku-5-5", "Claude Haiku 5.5", { alias: "haiku" }]]),
  ...from("zai", [
    ["glm-5.3", "GLM-5.3", { tag: "smart" }],
    ["glm-5.3-flash", "GLM-5.3 Flash", { tag: "cheap" }],
    ["glm-5.2", "GLM-5.2"],
  ]),
  ...from("moonshot", [
    ["kimi-k3.1-pro", "Kimi K3.1 Pro", { tag: "smart" }],
    ["kimi-k3", "Kimi K3"],
    ["kimi-k2.7-code", "Kimi K2.7 Code"],
  ]),
  ...from("Alibaba", [
    ["qwen4-max", "Qwen4 Max"],
    ["qwen3.8-max", "Qwen3.8 Max", { tag: "smart" }],
    ["qwen3.8-flash", "Qwen3.8 Flash", { tag: "cheap" }],
    ["qwen3.7-plus", "Qwen3.7 Plus", { tag: "cheap" }],
  ]),
  ...from("deepseek", [
    ["deepseek-v4-pro", "DeepSeek V4 Pro", { needs: "globalRegion", ...textOnly }],
    ["deepseek-v4.1-flash", "DeepSeek V4.1 Flash", { tag: "cheap", needs: "globalRegion", ...textOnly }],
  ]),
  ...from("Xiaomi", [
    ["mimo-v2.6-pro", "MiMo V2.6 Pro"],
    ["mimo-v2.6-flash", "MiMo V2.6 Flash", { tag: "cheap" }],
  ]),
  ...from("openai", [
    ["gpt-6-luna", "GPT-6 Luna", { tag: "cheap" }],
    ["gpt-5.6-luna", "GPT-5.6 Luna"],
  ]),
  ...from("gemini", [["gemini-4-argon", "Gemini 4 Argon", { tag: "smart" }]]),
  ...from("xAI", [["grok-4.7", "Grok 4.7"]]),
  ...from("Meituan", [
    ["longcat-2.0", "LongCat 2.0", { tag: "cheap" }],
    ["longcat-2.5-free", "LongCat 2.5 Free", { free: true }],
  ]),
  ...from("Tencent", [
    ["hy3", "Hy3", { tag: "cheap" }],
    ["hy4", "Hy4"],
    ["hy4-preview", "Hy4 Preview"],
    ["hy4-flash-free", "Hy4 Flash Free", { free: true }],
  ]),
  ...from("StepFun", [["step-5-preview", "Step 5 Preview"]]),
  ...from("Meta", [
    ["muse-spark-1.3-contributor", "Muse Spark 1.3 Contributor", { needs: "paidTraining" }],
    ["muse-spark-1.2-contributor", "Muse Spark 1.2 Contributor", { needs: "paidTraining" }],
  ]),
  ...from("Reflection", [["beam-free", "Beam Free", { free: true }]]),
  ...from("OpenCode", [["iceman-contributor-free", "Iceman Contributor Free", { needs: "freeTraining", free: true }]]),
];

const OPENCODE_GO = {
  label: "OpenCode Go",
  name: "OpenCode Go",
  maker: "OpenCode",
  site: "https://opencode.ai/console",
  keyPattern: "^oc_sk_[A-Za-z0-9._-]{8,256}$",
  placeholder: "oc_sk_…",
  claudeCode: {
    baseUrl: "https://opencode.ai/inference/go/anthropic",
    tokenEnv: "ANTHROPIC_AUTH_TOKEN",
    models: OPENCODE_GO_MODELS,
    // Its models that aren't Claude refuse some of Claude Code's betas; the OpenCode CLI, should the agent run it,
    // reads no project config that could send it elsewhere.
    env: { CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: "1", OPENCODE_DISABLE_PROJECT_CONFIG: "1" },
  },
  modelsUrl: "https://opencode.ai/inference/go/v1/models",
  usage: { url: "https://opencode.ai/zen/go/v1/usage", auth: "bearer" },
  // "Each model has the following usage limits: 5-hour, weekly, monthly" (opencode.ai/docs/go, 2026-11-05).
  limitsPerModel: true,
} satisfies CodingPlan;

export const CODING_PLANS = {
  zai: ZAI,
  kimi: KIMI,
  minimax: MINIMAX,
  opencode: OPENCODE_GO,
} as const;

export type PlanId = keyof typeof CODING_PLANS;
export const PLAN_IDS = Object.keys(CODING_PLANS) as PlanId[];
export const isPlanId = (v: unknown): v is PlanId => typeof v === "string" && Object.hasOwn(CODING_PLANS, v);

/** A pasted key that fits the plan: one line, the plan's shape. */
export const planKeyFits = (plan: Pick<CodingPlan, "keyPattern">, key: string) => new RegExp(plan.keyPattern).test(key);
