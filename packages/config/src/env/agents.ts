import { z } from "zod";
import {
  allowedHost,
  allowedRange,
  checkedList,
  flag,
  modelId,
  optionalText,
  splitList,
  wholeNumberUpTo,
} from "./kinds";

/* How agents think: their models, the router that picks who answers, limits, platform keys, learning. */

/** A whole number from `min` to `max`, unset by default. */
const optionalUpTo = (min: number, max: number) => z.coerce.number().int().min(min).max(max).optional();
/** A share from 0 to 1. */
const share = (whenUnset: number) => z.coerce.number().min(0).max(1).default(whenUnset);

/** The server's own key for one provider, which workspaces without their own may use. */
const platformKey = (description: string) =>
  ({ schema: optionalText(), description, section: "Agents", secret: true }) as const;

export const agentVars = {
  AGENT_DEFAULT_MODEL: {
    schema: modelId().default("claude-sonnet-5-5"),
    description:
      "No longer used: new agents start on Automático (`auto`, where each run chooses its model and effort) whatever it says. A value is still checked; it will be removed.",
    section: "Agents",
  },
  MODEL_PROGRESS_NOTES: {
    schema: flag(true),
    description:
      "Ask models that keep notes between tool calls separate from their reply (Claude's progress updates, OpenAI's reasoning summaries) to send those notes, so a conversation shows what an agent is doing as it works. Reasoning itself stays hidden either way. Off: only what a model writes as text.",
    section: "Agents",
  },
  ROUTER_ENABLED: {
    schema: flag(true),
    description:
      "Let the router choose which agents (4 at most) answer a message that mentions no one. Off: agents answer only when @mentioned.",
    section: "Agents",
  },
  ROUTER_MODEL: {
    schema: modelId().default("claude-haiku-5-5"),
    description:
      "The small model the router asks on a Claude key when Gyro doesn't decide. On an OpenAI key `OPENAI_CHEAP_MODEL` is used, and other providers use their catalog's routing model. Any catalog model works, and each organization may choose another in its settings.",
    section: "Agents",
  },
  ROUTER_STRATEGY: {
    schema: z.enum(["gyro", "llm"]).optional(),
    description:
      "Where routing starts: `gyro` (with the server's Gyro key, from `GYRO_API_KEY` or Settings › AI accounts) or `llm` (Gyro skipped). Whenever a step can't decide, the next one does: a small model on the organization's keys, then the author's own plan on a self-hosted server, then plain rules. Default: `gyro` when there is a Gyro key.",
    section: "Agents",
  },
  GYRO_API_KEY: {
    schema: optionalText(),
    description:
      "An optional TypeSafe key for Gyro (https://console.typesafe.ai/keys). Gyro picks who answers messages that mention no one, keeps memory in order and finds what agents look for on their screens. An OpenRouter key (sk-or-…) also works: the same Gyro, called and billed through OpenRouter. The installation's owner may instead add a key in Settings › AI accounts; this variable takes precedence. It never reaches a browser, and its account pays for the calls.",
    section: "Agents",
    secret: true,
  },
  GYRO_TIMEOUT_MS: {
    schema: wholeNumberUpTo(200, 30_000, 2000),
    description:
      "How long each Gyro call may take (picking who answers, and its judgments on memory, stops, hand-offs and which tools a turn loads); screen judgments get 6 s at least. Past it, the next step decides, as if there were no Gyro.",
    section: "Agents",
  },
  GYRO_VISION_MODEL: {
    schema: z
      .string()
      .regex(/^[a-z0-9][a-z0-9._-]{0,63}$/)
      .default("jev-preview"),
    description:
      "The Gyro model that judges pictures, such as an agent locating a target in a screenshot of its browser or desktop. It must be a release that accepts images.",
    section: "Agents",
  },
  SCREEN_JUDGMENTS: {
    schema: z.enum(["full", "small", "shadow"]).default("small"),
    description:
      "What the judge receives when an agent checks or searches its screen. `small` (default): the parts of a long page that matter (its top, what changed, the lines holding the check's words), and no judgment at all when the quoted words a check names are on screen. `full`: the whole page, up to 60k characters. `shadow`: both, with `full` deciding and `small` only compared; every judgment writes a `screen judgment shadow` log line (a warning when they disagree) with both decisions and sizes and none of the page's text. `shadow` calls the judge twice. Applies to the organizations in `SCREEN_JUDGMENTS_ORGS`.",
    section: "Agents",
  },
  SCREEN_JUDGMENTS_ORGS: {
    schema: splitList().pipe(z.array(z.uuid()).optional()),
    description:
      "The organization ids, separated by commas, that use `SCREEN_JUDGMENTS`; all others use `full`. Unset (default): every organization uses it.",
    section: "Agents",
    example: "00000000-0000-4000-8000-000000000000",
  },
  OPENAI_CHEAP_MODEL: {
    schema: modelId().default("gpt-6-luna"),
    description:
      "The small OpenAI model for an organization's own calls on an OpenAI key: picking who answers when Gyro doesn't, summaries and reflection.",
    section: "Agents",
  },
  ROUTER_MIN_SCORE: {
    schema: share(0.5),
    description: "The lowest router score (0 to 1) at which an agent answers a message that mentions no one.",
    section: "Agents",
  },
  ROUTER_MENTION_THRESHOLD: {
    schema: share(0.6),
    description:
      "When one agent @mentions another, how likely (0 to 1) it must be that the message clearly asks that agent to act before it answers. Otherwise a mention is credit or a reference: agents ask each other through ask_agent and tell_agent.",
    section: "Agents",
  },
  AGENT_MAX_OUTPUT_TOKENS: {
    schema: optionalUpTo(256, 128_000),
    description:
      "The most tokens an agent may produce in one model call, thinking included. Unset: 64,000 (128,000 at maximum effort), within the model's own limit, whether known, read from the provider's model list or learned from a refusal. A reply cut at the limit continues in the next call, and the agent's monthly budget is reserved before every call regardless.",
    section: "Agents",
  },
  CLAUDE_PLAN_CONCURRENCY: {
    schema: optionalUpTo(0, 50),
    description:
      "An optional limit on how many agent runs a single Claude plan sign-in (a subscription, never an API key) handles at once. Beyond it the next run queues like any other and starts as soon as one finishes. Unset or 0: no limit.",
    section: "Agents",
  },
  AGENT_MAX_TOOL_TURNS: {
    schema: wholeNumberUpTo(1, 200, 200),
    description:
      "The most model calls in one agent run, each tool round trip counting as one (browser and desktop steps too). It only catches runaways: a run going in circles stops well before. Close to it the agent wraps up, and a conversation run finishes with Continuar.",
    section: "Agents",
  },
  AGENT_WORK_MAX_PER_ORG: {
    schema: wholeNumberUpTo(1, 1000, 10),
    description:
      "How many background works (long tasks an agent moved out of a conversation) one workspace runs at a time. More wait their turn and start on their own as others end. One agent runs 3 at most.",
    section: "Agents",
  },
  AGENT_CONTEXT_MESSAGES: {
    schema: wholeNumberUpTo(1, 500, 30),
    description: "How many of the latest messages of a channel or thread an agent's context includes.",
    section: "Agents",
  },
  AGENT_MAX_HOPS: {
    schema: wholeNumberUpTo(1, 500, 100),
    description:
      "A last-resort depth limit: the most agent replies in a row on one chain with no person in between. The stretch limit (50 runs agents start on their own since a person last acted) stops them far sooner, so hitting this means a path lost track of its stretch.",
    section: "Agents",
  },
  PLATFORM_ANTHROPIC_API_KEY: platformKey(
    "The server's own Claude API key. Workspaces with no key of their own may use it (setup's key step offers it beside the providers), and the router uses its small model for a workspace with no key that has one. Usage is still recorded per organization.",
  ),
  PLATFORM_ANTHROPIC_WORKSPACE_ID: {
    schema: optionalText(),
    description:
      "The workspace id for the platform key when the key itself isn't tied to a workspace (sent as `anthropic-workspace-id`).",
    section: "Agents",
  },
  PLATFORM_OPENAI_API_KEY: platformKey(
    "The server's own OpenAI API key. Workspaces with no OpenAI key of their own use it to make images on canvases (GPT Image, ADR 0197) and for agents on OpenAI models. Usage is still recorded per organization.",
  ),
  PLATFORM_GEMINI_API_KEY: platformKey(
    "The server's own Gemini API key. Workspaces with no Gemini key of their own use it to make images on canvases (Nano Banana, ADR 0197) and for agents on Gemini models. Usage is still recorded per organization.",
  ),
  PLATFORM_OPENROUTER_API_KEY: platformKey(
    "The server's own OpenRouter API key. Workspaces with no OpenRouter key of their own use it to make images on canvases (ADR 0197) and for agents on OpenRouter models. Usage is still recorded per organization.",
  ),
  MODEL_ENDPOINTS_PRIVATE: {
    schema: z.stringbool().optional(),
    description:
      "Whether a workspace's own model endpoint (Settings › AI keys › Other provider) may sit on this server's network or use plain http, such as an Ollama, vLLM, LM Studio or LiteLLM next to it. Every other address a workspace names (custom MCP servers and their sign-in, its own bucket, server icons, pages agents read) reaches a private network only through `OUTBOUND_ALLOW_CIDRS` or `OUTBOUND_ALLOW_HOSTS`. Unset: allowed, except on Orbit Cloud (https://app.orbitteam.io) and with `ALLOW_SIGNUP=true`, where only public https addresses are, checked again on every connection.",
    section: "Agents",
  },
} as const;

export const outboundVars = {
  OUTBOUND_ALLOW_HOSTS: {
    schema: checkedList(
      allowedHost,
      "must be host names or *.suffixes such as *.tail1234.ts.net, comma-separated",
      (host) => host.toLowerCase(),
    ),
    description:
      "Host names or `*.` suffixes, separated by commas, that a workspace's own addresses (custom MCP servers and their sign-in, its own bucket, a database, a mail server, a password manager, pages its agents read) may reach on a private network such as a Tailscale tailnet or a LAN, whatever they resolve to, checked again on every connection. Loopback and cloud metadata addresses stay blocked, and Orbit Cloud ignores this. Keep the suffix narrow: anyone who can create a name under it can point that name at your network. Unset: none.",
    section: "Security",
    example: "*.tail1234.ts.net,nas.example.com",
  },
  OUTBOUND_ALLOW_CIDRS: {
    schema: checkedList(allowedRange, "must be IP addresses or CIDR ranges such as 100.64.0.0/10, comma-separated"),
    description:
      "IP addresses or CIDR ranges, separated by commas, that a workspace's own addresses may reach, as with `OUTBOUND_ALLOW_HOSTS` (Tailscale uses `100.64.0.0/10` and `fd7a:115c:a1e0::/48`). Loopback, link-local and cloud metadata addresses stay blocked even inside a range, and Orbit Cloud ignores this. Unset: none.",
    section: "Security",
    example: "100.64.0.0/10,fd7a:115c:a1e0::/48",
  },
} as const;

export const learningVars = {
  SUMMARY_MODEL: {
    schema: modelId().default("claude-haiku-5-5"),
    description:
      "The model that summarizes threads and channels and pulls out decisions, facts and lessons (reflection). Each organization may choose another, and pays for it (usage kind `summary`).",
    section: "Agents",
  },
  REFLECT_EVERY_MESSAGES: {
    schema: wholeNumberUpTo(2, 500, 20),
    description: "Reflect on a thread (pull out decisions, facts and lessons) every time it gains this many replies.",
    section: "Agents",
  },
  REFLECT_IDLE_MINUTES: {
    schema: wholeNumberUpTo(5, 10_080, 120),
    description: "Reflect on a thread as well once it has been quiet for this many minutes.",
    section: "Agents",
  },
  REFLECT_MAX_PER_THREAD: {
    schema: wholeNumberUpTo(1, 100, 5),
    description: "The most reflections one thread gets, which bounds the cost and loops between agents.",
    section: "Agents",
  },
  LEARN_MAX_PER_AGENT_DAY: {
    schema: wholeNumberUpTo(0, 1000, 20),
    description:
      "The most background learning jobs one agent gets in a day (after a run where it worked something out or was corrected). 0 turns learning off.",
    section: "Agents",
  },
  LEARN_MIN_TOOL_CALLS: {
    schema: wholeNumberUpTo(1, 100, 6),
    description:
      "With no judge, a run with a failed tool call that it later fixed learns only if it made at least this many tool calls.",
    section: "Agents",
  },
  LEARN_SKILL_AFTER: {
    schema: wholeNumberUpTo(2, 100, 3),
    description: "After an agent reuses a how-to successfully this many times, it becomes one of the agent's skills.",
    section: "Agents",
  },
} as const;
