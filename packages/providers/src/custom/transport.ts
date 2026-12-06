import { ProviderError } from "../types";

/** A reply's ceilings: a server people pointed us at, stuck or hostile, can't fill this process's memory or hold a worker. */
export const ENDPOINT_REPLY_MAX_BYTES = 32_000_000;
export const ENDPOINT_CALL_TIMEOUT_MS = 20 * 60_000;

/** A body that fails once more than `maxBytes` have streamed through it. */
function cappedBody(body: ReadableStream<Uint8Array>, maxBytes: number): ReadableStream<Uint8Array> {
  let seen = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength;
        if (seen <= maxBytes) controller.enqueue(chunk);
        else controller.error(new ProviderError("the endpoint's reply is too large", false));
      },
    }),
  );
}

/** `http` with each exchange bounded: over within `timeoutMs` (its streamed body included), its body within `maxBytes`. */
export function boundedFetch(
  http: typeof fetch = fetch,
  limits = { maxBytes: ENDPOINT_REPLY_MAX_BYTES, timeoutMs: ENDPOINT_CALL_TIMEOUT_MS },
): typeof fetch {
  const bounded = async (input: string | URL | Request, init: RequestInit = {}) => {
    const deadline = AbortSignal.timeout(limits.timeoutMs);
    const signal = init.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
    const answer = await http(input, { ...init, signal });
    if (!answer.body) return answer;
    const { status, statusText, headers } = answer;
    return new Response(cappedBody(answer.body, limits.maxBytes), { status, statusText, headers });
  };
  return bounded as typeof fetch;
}

/** `http` with `headers` set on every request, over what the SDK set itself (its own User-Agent). */
export function withHeaders(http: typeof fetch, headers: Record<string, string>): typeof fetch {
  const sending = (input: string | URL | Request, init: RequestInit = {}) => {
    const merged = new Headers(init.headers);
    for (const [name, value] of Object.entries(headers)) merged.set(name, value);
    return http(input, { ...init, headers: merged });
  };
  return sending as typeof fetch;
}

/**
 * What OpenCode's gateway asks of a client that isn't OpenCode itself (opencode.ai/v2/docs/console/go, "Where can I
 * use it", read 2026-11-07): its own User-Agent, never an SDK's, and one session id per conversation in
 * `x-opencode-session`; its Go plan refuses a call without them ("400 Request is missing x-opencode-session"). Null
 * for every other endpoint.
 */
export function endpointHeaders(baseURL: string, session: string, version = "dev"): Record<string, string> | null {
  let host: string;
  try {
    host = new URL(baseURL).hostname.toLowerCase();
  } catch {
    return null;
  }
  const opencode = host === "opencode.ai" || host.endsWith(".opencode.ai");
  return opencode ? { "user-agent": `orbit/${version}`, "x-opencode-session": session } : null;
}
