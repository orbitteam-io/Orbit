import { htmlToText } from "@cyryx-orbit/adapters";
import { cutText } from "../format";
import type { ToolContext, ToolDefinition } from "../tools/types";
import { withoutTrailingSlashes } from "../url-text";
import { blockedPage } from "./blocked";
import { parseDuckDuckGoHtml } from "./duckduckgo";
import { errorText, getJson, lentFirst, timeout, USER_AGENT, usageRecorder } from "./http";
import { type Fetch, type SearchResult, WEB_SEARCH_TOOL, WEB_USAGE_PROVIDER, type WebToolDeps } from "./names";

/** What a provider found: results, or a whole results page read in the agent's browser. */
type Found = { results: SearchResult[] } | { page: string; url: string | null };
type SearchProvider = { id: string; search(query: string, limit: number, ctx: ToolContext): Promise<Found> };

/** A result from a service's fields, whatever their types. */
const resultOf = (title: unknown, url: unknown, snippet: unknown): SearchResult => ({
  title: typeof title === "string" ? htmlToText(title) : "",
  url: typeof url === "string" ? url : "",
  snippet: typeof snippet === "string" ? htmlToText(snippet) : "",
});

/** The engines the agent's browser tries, in turn, while one shows a wall. */
const BROWSER_ENGINES = (query: string) => [
  `https://www.google.com/search?q=${query}`,
  `https://www.bing.com/search?q=${query}`,
  `https://html.duckduckgo.com/html/?q=${query}`,
];

/** The providers a search asks, in order, from what the server has set up. */
function searchProviders(deps: WebToolDeps, http: Fetch): SearchProvider[] {
  const providers: SearchProvider[] = [];
  const braveKey = deps.braveKey;
  if (braveKey) {
    providers.push({
      id: "brave",
      async search(query, limit, ctx) {
        const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${limit}`;
        const data = await getJson(http, url, { "x-subscription-token": braveKey }, ctx.signal);
        const found = ((data.web as { results?: unknown[] } | undefined)?.results ?? []) as Record<string, unknown>[];
        return { results: found.map((one) => resultOf(one.title, one.url, one.description)) };
      },
    });
  }
  if (deps.searxngUrl) {
    const base = withoutTrailingSlashes(deps.searxngUrl);
    providers.push({
      id: "searxng",
      async search(query, _limit, ctx) {
        const data = await getJson(http, `${base}/search?q=${encodeURIComponent(query)}&format=json`, {}, ctx.signal);
        const found = (data.results ?? []) as Record<string, unknown>[];
        return { results: found.map((one) => resultOf(one.title, one.url, one.content)) };
      },
    });
  }
  const browser = deps.browser;
  if (browser) {
    providers.push({
      id: "browser",
      async search(query, _limit, ctx) {
        for (const engine of BROWSER_ENGINES(encodeURIComponent(query))) {
          const page = await browser(ctx, engine);
          if (!page) throw new Error("no browser for this agent");
          const walled = blockedPage(page.text) || /\/sorry\//.test(page.url ?? "");
          if (page.text.trim() && !walled) return { page: page.text, url: page.url ?? engine };
        }
        throw new Error("no search engine opened in the browser without a captcha or a block");
      },
    });
  }
  providers.push({
    id: "duckduckgo",
    async search(query, _limit, ctx) {
      const open = await lentFirst(deps, ctx.orgId, http);
      const answer = await open(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
        headers: { "user-agent": USER_AGENT, accept: "text/html" },
        signal: timeout(ctx.signal),
      });
      const html = await answer.text();
      if (!answer.ok) throw new Error(`answered ${answer.status}`);
      if (blockedPage(html)) throw new Error("showed a bot check");
      return { results: parseDuckDuckGoHtml(html) };
    },
  });
  return providers;
}

const DEFAULT_RESULTS = 8;
const MAX_RESULTS = 10;
/** How much of a results page read in the browser goes to the model. */
const PAGE_CHARS = 12_000;

const resultLine = (result: SearchResult, index: number) =>
  `${index + 1}. ${result.title || result.url}\n   ${result.url}${result.snippet ? `\n   ${result.snippet}` : ""}`;

/** `web_search`: the first provider that finds something answers; the others' failures are told when none does. */
export function webSearchTool(deps: WebToolDeps, http: Fetch): ToolDefinition {
  const providers = searchProviders(deps, http);
  const record = usageRecorder(deps, WEB_USAGE_PROVIDER);
  return {
    name: WEB_SEARCH_TOOL,
    scope: "",
    external: true,
    description:
      "Search the public web: titles, links and snippets. Read a result with web_fetch (or your browser). When it finds nothing useful, change the words (shorter, other terms, another language) or the source before concluding.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 400 },
        limit: { type: "integer", minimum: 1, maximum: 10, description: "How many results (default 8)." },
      },
      required: ["query"],
      additionalProperties: false,
    },
    async execute(input, ctx) {
      const query = String(input.query ?? "").trim();
      const limit =
        typeof input.limit === "number" ? Math.min(MAX_RESULTS, Math.max(1, Math.round(input.limit))) : DEFAULT_RESULTS;
      const failed: string[] = [];
      for (const provider of providers) {
        let found: Found;
        try {
          found = await provider.search(query, limit, ctx);
        } catch (error) {
          failed.push(`${provider.id}: ${errorText(error)}`);
          continue;
        }
        await record(ctx, provider.id);
        if ("page" in found) {
          return {
            content: `Results page (${found.url}), read in your browser:\n${cutText(found.page.trim(), PAGE_CHARS)}`,
            data: { provider: provider.id, url: found.url },
          };
        }
        const results = found.results.filter((result) => result.url).slice(0, limit);
        if (results.length === 0) {
          failed.push(`${provider.id}: no results`);
          continue;
        }
        return {
          content: results.map(resultLine).join("\n"),
          data: { provider: provider.id, results: results.length },
        };
      }
      return {
        content: `Nothing found for "${query}" (${failed.join("; ")}). Change the words or the language, open a site you know with web_fetch, or search in your browser if you have one.`,
        data: { provider: null, failed },
      };
    },
  };
}
