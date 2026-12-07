import { htmlToText } from "@cyryx-orbit/adapters";
import { cutText } from "../format";
import { assertPublicHttpsUrl, outboundFetch } from "../net-guard";
import { outboundRefusal } from "../outbound";
import type { ToolContext, ToolDefinition } from "../tools/types";
import { blockedPage } from "./blocked";
import { errorText, lentFirst, readCapped, timeout, USER_AGENT, usageRecorder } from "./http";
import { WEB_FETCH_TOOL, WEB_USAGE_PROVIDER, type WebToolDeps } from "./names";

/** How much of a page the model reads, and how many redirects are followed. */
const PAGE_CHARS = 20_000;
const MAX_REDIRECTS = 5;
const ACCEPT = "text/html,text/plain,application/json;q=0.9,*/*;q=0.5";
/** Statuses with which a site turns a server away, as a captcha does. */
const TURNED_AWAY = new Set([401, 403, 429, 503]);

type Page = { ok: true; text: string; url: string; status: number } | { ok: false; text: string };

const isRedirect = (status: number) => status >= 300 && status < 400;
const looksLikeMarkup = (contentType: string, body: string) => /html|xml/i.test(contentType) || /^\s*</.test(body);

/**
 * One GET past the public-address guard at every hop, at most `BODY_LIMIT` bytes, as text. A redirect's target isn't
 * checked as outbound: the site chose it, and the page's `Page:` line makes it seen for the rest of the run.
 */
async function readPage(deps: WebToolDeps, asked: string, ctx: Pick<ToolContext, "signal" | "orgId">): Promise<Page> {
  const signal = timeout(ctx.signal);
  // Never the search's `http`, which also reaches the search service the operator set up, perhaps on this server's
  // own network. A lent connection needs no pinning: the lending computer resolves names and reaches public addresses.
  const open = await lentFirst(deps, ctx.orgId, deps.fetch ?? outboundFetch({ resolveHost: deps.resolveHost }));
  let next = asked;
  for (let hop = 0; ; hop++) {
    let at: URL;
    try {
      at = await assertPublicHttpsUrl(next, deps.resolveHost);
    } catch (error) {
      return { ok: false, text: `Can't open ${next}: ${errorText(error)}.` };
    }
    let answer: Response;
    try {
      answer = await open(at.toString(), {
        method: "GET",
        redirect: "manual",
        headers: { "user-agent": USER_AGENT, accept: ACCEPT },
        signal,
      });
    } catch (error) {
      return { ok: false, text: `Couldn't reach ${at.host} (${errorText(error)}). Try another source or a search.` };
    }
    const location = answer.headers.get("location");
    if (isRedirect(answer.status) && location) {
      await answer.body?.cancel();
      if (hop >= MAX_REDIRECTS) return { ok: false, text: `${at.host} redirects too many times.` };
      next = new URL(location, at).toString();
      continue;
    }
    const body = await readCapped(answer);
    const text = looksLikeMarkup(answer.headers.get("content-type") ?? "", body) ? htmlToText(body) : body;
    const walled = blockedPage(text);
    if (TURNED_AWAY.has(answer.status) || walled) {
      const how = walled ? " with a captcha or a bot check" : "";
      return {
        ok: false,
        text: `${at.host} answered ${answer.status}${how}: it blocks this server. Try another source, a search, or open it in your browser if you have one.`,
      };
    }
    if (!answer.ok) return { ok: false, text: `${at.host} answered ${answer.status} for ${at.pathname}.` };
    const url = at.toString();
    const shown = cutText(text.trim() || "(the page is empty)", PAGE_CHARS);
    return { ok: true, status: answer.status, url, text: `Page: ${url}\n${shown}` };
  }
}

/** `web_fetch`: one page's text, from an address the run may ask for. */
export function webFetchTool(deps: WebToolDeps): ToolDefinition {
  const record = usageRecorder(deps, WEB_USAGE_PROVIDER);
  return {
    name: WEB_FETCH_TOOL,
    scope: "",
    external: true,
    description:
      "Read a public web page or file by its address (GET only): its text. When a site blocks you or shows a captcha, try another source, a search, or your browser.",
    inputSchema: {
      type: "object",
      properties: { url: { type: "string", minLength: 1, maxLength: 2048, description: "Full address (https://…)." } },
      required: ["url"],
      additionalProperties: false,
    },
    async execute(input, ctx) {
      const asked = String(input.url ?? "")
        .trim()
        .replace(/^http:\/\//i, "https://");
      const refused = await outboundRefusal(ctx, asked);
      if (refused) return refused;
      const page = await readPage(deps, asked, ctx);
      await record(ctx, "fetch");
      if (!page.ok) return { content: page.text, isError: true, data: { url: asked } };
      return { content: page.text, data: { url: page.url, status: page.status } };
    },
  };
}
