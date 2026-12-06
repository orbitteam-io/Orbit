/**
 * Prompt-caching breakpoints. A request may carry at most four: one is taken by top-level automatic caching (the
 * growing conversation), one by the stable tools when there are any, and one by a cached history message when there
 * is one; system blocks get what remains.
 */
import type { ModelRequest } from "../types";

export type CacheControl = { type: "ephemeral"; ttl?: "1h" };

const BREAKPOINT_LIMIT = 4;

/** Five minutes by default; an hour when the request asks for it. */
export function cacheControl(request: ModelRequest): CacheControl {
  return request.cacheTtl === "1h" ? { type: "ephemeral", ttl: "1h" } : { type: "ephemeral" };
}

function cachesHistory(request: ModelRequest): boolean {
  return request.messages.some(
    (m) => typeof m.content !== "string" && m.content.some((block) => block.type === "text" && block.cache),
  );
}

/** How many breakpoints the system blocks may use, and with which lifetime. */
export function systemBreakpoints(request: ModelRequest): { control: CacheControl; max: number } {
  let max = BREAKPOINT_LIMIT - 1; // the automatic one
  if (request.tools?.some((tool) => tool.stable)) max -= 1;
  if (cachesHistory(request)) max -= 1;
  return { control: cacheControl(request), max };
}
