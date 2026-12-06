import { type ModelInfo, modelInfo, setListedModels } from "../catalog";
import { ATTRIBUTION, OPENROUTER_API } from "./address";
import { parseOpenRouterModels } from "./models";

/** How long a list answers before a read refreshes it, and how long after a failure the next read waits. */
const FRESH_MS = 60 * 60_000;
const PAUSE_MS = 60_000;
const READ_TIMEOUT_MS = 10_000;

/** The list kept in this process. `http` stays null until the server turns reading on: tests seed their own list. */
const state: { http: typeof fetch | null; readAt: number; failedAt: number; reading: Promise<void> | null } = {
  http: null,
  readAt: 0,
  failedAt: 0,
  reading: null,
};

/** Lets this process read OpenRouter's list (the server, at boot); null turns reading off. */
export function enableOpenRouterModels(f: typeof fetch | null) {
  state.http = f;
}

/** Puts a list in place, as a read does (tests seed one). */
export function setOpenRouterModels(models: Record<string, ModelInfo>, at = Date.now()) {
  setListedModels(models);
  state.readAt = at;
  state.failedAt = 0;
}

/** Whether a list is in place: without one, no OpenRouter model can be priced. */
export const openRouterListed = () => state.readAt > 0;

/** One read of the list, `GET /models`, most popular first. A failure is noted and the list in place stays. */
async function readList(http: typeof fetch) {
  try {
    // One page of up to 1000; past that, `links.next` would have to be followed.
    const answer = await http(`${OPENROUTER_API}/models?sort=most-popular&limit=1000`, {
      headers: ATTRIBUTION,
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    if (!answer.ok) throw new Error(`OpenRouter answered ${answer.status}`);
    const models = parseOpenRouterModels(await answer.json());
    if (Object.keys(models).length === 0) throw new Error("OpenRouter listed no model we can use");
    setOpenRouterModels(models);
  } catch {
    state.failedAt = Date.now();
  }
}

/** Starts a read unless one is already going: every caller waits on the same one. */
function refresh(): Promise<void> {
  const http = state.http;
  if (!http) return Promise.resolve();
  if (!state.reading) {
    state.reading = readList(http).finally(() => {
      state.reading = null;
    });
  }
  return state.reading;
}

/**
 * The list, read when due. It is waited for only while there is none, or when `model` isn't in it and the list is
 * over a minute old (a model just added); otherwise a list over an hour old keeps answering while one read refreshes
 * it. After a failed read, nothing is tried for a minute. Does nothing until reading is turned on.
 */
export async function ensureOpenRouterModels(model?: string): Promise<void> {
  if (!state.http) return;
  const now = Date.now();
  if (now - state.failedAt < PAUSE_MS) return;
  const none = state.readAt === 0;
  const missing = model !== undefined && !modelInfo(model) && now - state.readAt > PAUSE_MS;
  if (none || missing) return refresh();
  if (now - state.readAt > FRESH_MS) void refresh();
}
