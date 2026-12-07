import type { Fetch, WebToolDeps } from "./names";

/** How long one request may take, and how much of a body is read. */
const REQUEST_TIMEOUT_MS = 10_000;
export const BODY_LIMIT = 2 * 1024 * 1024;
/** How the server names itself to the sites it reads. */
export const USER_AGENT = "Mozilla/5.0 (compatible; Orbit; +https://orbitteam.io)";

/** The run's own signal, if any, with the request's time limit added. */
export const timeout = (signal?: AbortSignal) => {
  const limit = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  return signal ? AbortSignal.any([signal, limit]) : limit;
};

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A body as text, cut at `BODY_LIMIT` while it streams in, so a page that never says its length can't fill memory. */
export async function readCapped(answer: Response): Promise<string> {
  if (!answer.body) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of answer.body) {
    chunks.push(chunk);
    size += chunk.byteLength;
    if (size >= BODY_LIMIT) break;
  }
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, BODY_LIMIT));
}

/**
 * `open`, preceded by the workspace's lending computer while one lends: that computer alone when the workspace uses
 * only its internet, else it first and `open` when it fails.
 */
export async function lentFirst(deps: WebToolDeps, orgId: string, open: Fetch): Promise<Fetch> {
  const lent = await deps.lent?.(orgId).catch(() => null);
  if (!lent) return open;
  if (lent.only) return lent.fetch;
  return (url, init) => lent.fetch(url, init).catch(() => open(url, init));
}

/** A JSON answer from a search service, or an error naming the status when it isn't a success. */
export async function getJson(http: Fetch, url: string, headers: Record<string, string>, signal?: AbortSignal) {
  const answer = await http(url, { headers: { accept: "application/json", ...headers }, signal: timeout(signal) });
  if (!answer.ok) throw new Error(`answered ${answer.status}`);
  return (await answer.json()) as Record<string, unknown>;
}

/** What an outside call records: a usage row with no tokens and no cost, by what it used (`model`). */
export function usageRecorder(deps: WebToolDeps, provider: string) {
  return (ctx: { orgId: string; agentId: string; runId: string }, model: string) =>
    deps.usage
      ?.recordExternalUsage({
        orgId: ctx.orgId,
        agentId: ctx.agentId,
        runId: ctx.runId,
        kind: "agent",
        provider,
        model,
        inputTokens: 0,
        outputTokens: 0,
        costNanoUsd: 0,
      })
      .catch(() => {});
}
