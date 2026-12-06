import { getAgentCached } from "../agents";
import { browserServicesOf, publishesOn, publishShownProblem } from "../browser/publish";
import { type BrowserLink, browserSurface, LOOK, observationOf } from "../browser/surface";
import { STEP_SCHEMA, serviceLabel, wrapPage } from "../browser/tools";
import { BROWSER_SCOPE } from "../browser/types";
import type { Judge } from "../judge";
import { outboundRefusal } from "../outbound";
import { typedPersonBehindCall } from "../requester";
import {
  createTargetCache,
  formatPlanReport,
  runPlan,
  type ScreenStep,
  type ScreenVerb,
  screenRef,
  screenStepOf,
} from "../screen";
import type { JsonSchema } from "../tools/json-schema";
import type { ToolContext, ToolDefinition, ToolOutput, ToolSource } from "../tools/types";
import { type ChromeHub, type ChromeLiveLink, ChromeUnreachableError } from "./hub";
import type { ChromeTab } from "./protocol";

/**
 * The person's own browser as tools (ADR 0277 §5): the tabs they shared through Orbit's extension, for the runs of
 * requests they typed in Orbit. The same plans, targets in words and checks as the agent's own browser (ADR 0054),
 * the same publishing gate (ADR 0272 §5), no secrets typed.
 */

export const CHROME_TOOLS = ["chrome_tabs", "chrome_read", "chrome_do", "chrome_publish"] as const;
export const CHROME_PUBLISH_TOOL = "chrome_publish";
const MAX_STEPS = 15;

/** The steps a shared tab takes: the browser's, without typing a secret (the person is already signed in there). */
const VERBS: readonly ScreenVerb[] = [
  "open",
  "click",
  "fill",
  "select",
  "check",
  "uncheck",
  "press",
  "scroll",
  "hover",
  "wait",
  "back",
  "read",
];

const STEP: JsonSchema = (() => {
  const base = STEP_SCHEMA as { properties: Record<string, JsonSchema> } & Record<string, unknown>;
  const { secret: _s, login: _l, targets: _t, ...properties } = base.properties;
  return { ...base, properties: { ...properties, do: { type: "string", enum: [...VERBS] } } } as JsonSchema;
})();

const stepOf = (v: unknown): ScreenStep | null => {
  const out = screenStepOf(v, VERBS);
  if (out?.do === "scroll") delete out.target;
  return out;
};

const TAB_PROP = {
  type: "string",
  description: "The shared tab's id from chrome_tabs. Optional when the person shared one tab.",
  maxLength: 32,
} as const;

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Whether `url`'s host is one of the agent's allowed sites (or under one); no list allows every site. */
export function siteAllowed(url: string, domains: readonly string[] | null | undefined): boolean {
  if (!domains || domains.length === 0) return true;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return domains.some((d) => {
    const domain = d.trim().toLowerCase().replace(/^\*\./, "").replace(/^\.+/, "");
    return domain !== "" && (host === domain || host.endsWith(`.${domain}`));
  });
}

const tabsText = (links: ChromeLiveLink[]) => {
  const tabs = links.flatMap((l) => l.tabs);
  if (tabs.length === 0) {
    return "The person's browser is connected, but no tab is shared. Ask them to open the page and click \"Share this tab\" in Orbit's extension panel.";
  }
  return `Tabs the person shared from their own browser (signed in as them, from their own internet):\n${tabs
    .map((t) => `- tab ${t.id}: ${t.title.replace(/\s+/g, " ").trim() || "(untitled)"} — ${t.url}`)
    .join("\n")}`;
};

const unreachable = (error: unknown): ToolOutput => ({
  content: `${
    error instanceof ChromeUnreachableError ? error.message : "The person's browser didn't answer"
  }. Nothing more ran there. Ask the person to open their browser and share the tab again in Orbit's extension, then try again.`,
  isError: true,
  data: { code: "chrome.unreachable" },
});

export interface ChromeToolDeps {
  hub: ChromeHub;
  judge?: Judge;
  /** Gyro's vision model is on: a target the text lacks may be found on a picture of the tab. */
  vision?: () => boolean;
}

export function createChromeToolSource(deps: ChromeToolDeps): ToolSource {
  const { hub } = deps;
  const targets = createTargetCache();

  /** The person this run works for, when it may reach their Chrome: they typed the request in Orbit. */
  async function personOf(ctx: ToolContext) {
    if (!hub.anyIn(ctx.orgId)) return null;
    return typedPersonBehindCall(ctx).catch(() => null);
  }

  async function tabFor(
    ctx: ToolContext,
    asked: string,
  ): Promise<{ ok: true; link: ChromeLiveLink; tab: ChromeTab } | { ok: false; out: ToolOutput }> {
    const person = await personOf(ctx);
    const links = person ? hub.linksOf(ctx.orgId, person) : [];
    if (!person || links.length === 0) {
      return {
        ok: false,
        out: {
          content:
            "Only the person who asked can lend their own browser, and theirs isn't connected now. Use your own browser, or ask them to open their browser with Orbit's extension.",
          isError: true,
          data: { code: "chrome.unreachable" },
        },
      };
    }
    const all = links.flatMap((link) => link.tabs.map((tab) => ({ link, tab })));
    const id = asked.trim();
    const found = id ? all.find((x) => x.tab.id === id) : all.length === 1 ? all[0] : undefined;
    if (!found) {
      return {
        ok: false,
        out: {
          content: id
            ? `Tab ${id} isn't shared (any more). ${tabsText(links)}`
            : `Say which tab (\`tab\`). ${tabsText(links)}`,
          isError: true,
        },
      };
    }
    return { ok: true, ...found };
  }

  function linkOf(ctx: ToolContext, linkId: string, tabId: string, agent: string): BrowserLink {
    return {
      async act(command) {
        const [first] = await hub.batch(
          linkId,
          { kind: "batch", tabId, commands: [command], agent },
          { signal: ctx.signal },
        );
        return first ?? { ok: false, text: "The tab didn't answer" };
      },
      batch: (commands) => hub.batch(linkId, { kind: "batch", tabId, commands, agent }, { signal: ctx.signal }),
      async capture() {
        if (!deps.vision?.()) return null;
        return hub.capture(linkId, tabId, { signal: ctx.signal });
      },
    };
  }

  async function plan(ctx: ToolContext, tabInput: unknown, steps: ScreenStep[], publishing: boolean) {
    const found = await tabFor(ctx, str(tabInput));
    if (!found.ok) return found.out;
    const agent = await getAgentCached(ctx.db, ctx.orgId, ctx.agentId);
    for (const s of steps) {
      if (s.do !== "open") continue;
      const url = s.url ?? "";
      if (!/^https?:\/\//i.test(url)) return { content: "`open` takes a full address (https://…).", isError: true };
      if (!siteAllowed(url, agent?.browserAllowedDomains)) {
        return { content: `Not done: ${new URL(url).hostname} isn't among the sites you may open.`, isError: true };
      }
      const refused = await outboundRefusal(ctx, url);
      if (refused) return refused;
    }
    if (!publishing) {
      // A step that names its element by ref is read by that element's words, from a fresh look of the tab.
      let words: Map<string, string> | null = null;
      const byRef = steps.some((s) => s.target && screenRef(s.target));
      if (byRef && (browserServicesOf(found.tab.url).length > 0 || steps.some((s) => s.do === "open"))) {
        try {
          const look = await linkOf(ctx, found.link.linkId, found.tab.id, agent?.name ?? "An agent").act(LOOK);
          const o = look.ok ? observationOf(look.data) : null;
          words = new Map((o?.elements ?? []).map((e) => [e.ref, `${e.role} ${e.name}`]));
        } catch (error) {
          return unreachable(error);
        }
      }
      const wordsOf = (target: string) => {
        const ref = screenRef(target);
        return ref && words ? (words.get(ref) ?? "post") : null;
      };
      const service = publishesOn(steps, { url: found.tab.url }, wordsOf);
      if (service) {
        return {
          content: `Not done: this would publish or send on ${serviceLabel(service)} from the person's own account, which they approve first. Nothing ran. Call ${CHROME_PUBLISH_TOOL} with the same tab, the steps that type and send it, \`text\` with exactly the words that go out and \`media\` with what's attached.`,
          isError: true,
          data: { code: "browser.publish_asks", service },
        };
      }
    }
    try {
      const report = await runPlan(
        {
          judge: deps.judge ?? {
            name: "none",
            ask: () => Promise.reject(new Error("name it by its number from chrome_read")),
          },
          orgId: ctx.orgId,
          agentId: ctx.agentId,
          runId: ctx.runId,
          surface: browserSurface({ link: linkOf(ctx, found.link.linkId, found.tab.id, agent?.name ?? "An agent") }),
          cache: targets,
          scope: `chrome:${found.link.linkId}:${found.tab.id}`,
          signal: ctx.signal,
          vision: deps.vision?.() === true,
        },
        steps,
      );
      const f = formatPlanReport(report);
      const summary = `In the person's own browser (tab ${found.tab.id}): ${f.summary}`;
      return {
        content: f.screen ? `${summary}\n${wrapPage(f.screen)}` : summary,
        data: { chrome: { tab: found.tab.id }, ...(report.after?.url ? { url: report.after.url } : {}) },
      };
    } catch (error) {
      return unreachable(error);
    }
  }

  const stepsOf = (input: Record<string, unknown>) => {
    const raw = Array.isArray(input.steps) ? input.steps : [];
    const steps = raw.map(stepOf);
    return steps.length > 0 && steps.length <= MAX_STEPS && steps.every((s) => s !== null)
      ? (steps as ScreenStep[])
      : null;
  };

  const definitions: ToolDefinition[] = [
    {
      name: "chrome_tabs",
      description:
        "Lists the tabs the person shared with you from their own browser (Orbit's extension). Those tabs are signed in as the person, from their own internet: use them for sites that block your own browser or need their account, such as X.",
      scope: BROWSER_SCOPE,
      readsOutside: true,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      async execute(_input, ctx) {
        const person = await personOf(ctx);
        const links = person ? hub.linksOf(ctx.orgId, person) : [];
        if (links.length === 0) return { content: "The person's browser isn't connected now.", isError: true };
        return { content: tabsText(links) };
      },
    },
    {
      name: "chrome_read",
      description:
        "Reads a tab the person shared from their own browser as text, with a number for each button, field and link.",
      scope: BROWSER_SCOPE,
      readsOutside: true,
      inputSchema: { type: "object", properties: { tab: TAB_PROP }, additionalProperties: false },
      async execute(input, ctx) {
        const found = await tabFor(ctx, str(input.tab));
        if (!found.ok) return found.out;
        const agent = await getAgentCached(ctx.db, ctx.orgId, ctx.agentId);
        try {
          const r = await linkOf(ctx, found.link.linkId, found.tab.id, agent?.name ?? "An agent").act(LOOK);
          if (!r.ok) return { content: r.text, isError: true };
          const o = observationOf(r.data);
          if (!o) return { content: "The tab didn't return its page.", isError: true };
          return {
            content: `Tab ${found.tab.id} of the person's browser, at ${o.url ?? found.tab.url}:\n${wrapPage(o.lines.join("\n"))}`,
            data: { chrome: { tab: found.tab.id }, url: o.url ?? found.tab.url },
          };
        } catch (error) {
          return unreachable(error);
        }
      },
    },
    {
      name: "chrome_do",
      readsOutside: true,
      description:
        "Does several steps in a tab the person shared from their own browser (open, fill, click, wait, read), checking each one, and answers with the page. Anything that posts, sends or buys stops here: use chrome_publish for it.",
      scope: BROWSER_SCOPE,
      inputSchema: {
        type: "object",
        properties: { tab: TAB_PROP, steps: { type: "array", minItems: 1, maxItems: MAX_STEPS, items: STEP } },
        required: ["steps"],
        additionalProperties: false,
      },
      async execute(input, ctx) {
        const steps = stepsOf(input);
        if (!steps) return { content: "Give `steps`, each with a known `do`.", isError: true };
        return plan(ctx, input.tab, steps, false);
      },
    },
    {
      name: CHROME_PUBLISH_TOOL,
      readsOutside: true,
      description:
        "Posts, sends or buys from the person's own account in a tab they shared (X, Instagram, LinkedIn…), after they approved exactly what goes out: they see `text` and `media` on the card first.",
      scope: BROWSER_SCOPE,
      // What goes out of the person's account waits for them (ADR 0277 §6, as ADR 0272 §5).
      sensitive: true,
      inputSchema: {
        type: "object",
        properties: {
          tab: TAB_PROP,
          where: { type: "string", description: "The site or service (`X`, `LinkedIn`).", maxLength: 80 },
          text: {
            type: "string",
            description: "Exactly the words that go out, as typed. Empty only for a post that is only its media.",
            maxLength: 10_000,
          },
          media: {
            type: "array",
            maxItems: 10,
            items: { type: "string", minLength: 1, maxLength: 200 },
            description: "What's attached, one line each.",
          },
          steps: { type: "array", minItems: 1, maxItems: MAX_STEPS, items: STEP },
        },
        required: ["where", "text", "steps"],
        additionalProperties: false,
      },
      describe: (input) => ({
        title: `Publish on ${str(input.where).trim() || "a site"} from your browser`,
        detail: [str(input.text).trim(), ...(Array.isArray(input.media) ? input.media.map((m) => `+ ${str(m)}`) : [])]
          .filter(Boolean)
          .join("\n"),
      }),
      async execute(input, ctx) {
        const steps = stepsOf(input);
        if (!steps) return { content: "Give `steps`, each with a known `do`.", isError: true };
        const media = Array.isArray(input.media) ? input.media.filter((m): m is string => typeof m === "string") : [];
        const problem = publishShownProblem(steps, str(input.text), media);
        if (problem) return { content: problem, isError: true };
        return plan(ctx, input.tab, steps, true);
      },
    },
  ];

  return {
    name: "chrome",
    async tools(ctx) {
      const person = await personOf(ctx);
      return person && hub.linksOf(ctx.orgId, person).length > 0 ? definitions : [];
    },
  };
}
