import { type Endpoint, ProviderError } from "../types";

/** What reading an endpoint's model list may take, and what of it is kept. */
const LIST = { timeoutMs: 10_000, maxBytes: 2_000_000, maxModels: 500, labelMax: 120 } as const;

/** A model id as endpoints write them; anything else in the list is outside data and dropped. */
const MODEL_ID = /^[\w.:/@+-]{1,200}$/;

type Raw = Record<string, unknown>;

function objectOf(value: unknown): Raw | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Raw;
}

/** The rows of a model list: `{ data: [...] }` (OpenAI's, Anthropic's and most servers'), or Ollama's `{ models }`. */
function rowsOf(body: unknown): unknown[] {
  const root = objectOf(body);
  if (Array.isArray(root?.data)) return root.data;
  if (Array.isArray(root?.models)) return root.models;
  return [];
}

/** A row's id: `id`, else Ollama's `model` or `name`, the first that is text. */
const idOf = (row: Raw) => [row.id, row.model, row.name].find((value): value is string => typeof value === "string");

/**
 * The model ids an endpoint lists: `{ data: [{ id }] }` (OpenAI's and Anthropic's `GET /v1/models`, LiteLLM, vLLM,
 * LM Studio, Ollama's `/v1`) or Ollama's own `{ models: [{ model | name }] }`. Ids that don't look like one and
 * repeats are dropped, and at most 500 are kept.
 */
export function parseEndpointModels(body: unknown): { id: string; label?: string }[] {
  const seen = new Set<string>();
  const models: { id: string; label?: string }[] = [];
  for (const entry of rowsOf(body)) {
    const row = objectOf(entry);
    const id = row ? idOf(row) : undefined;
    if (!row || !id || !MODEL_ID.test(id) || seen.has(id)) continue;
    seen.add(id);
    const name = row.display_name;
    const label = typeof name === "string" && name.trim() && name.length <= LIST.labelMax ? name.trim() : undefined;
    models.push(label ? { id, label } : { id });
    if (models.length >= LIST.maxModels) break;
  }
  return models;
}

const positive = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;

/** Where a list names a model's own output limit, in the order they are trusted. */
const OUTPUT_FIELDS = [
  "max_output_tokens",
  "max_completion_tokens",
  "@top_provider",
  "max_tokens",
  "output_token_limit",
  "outputTokenLimit",
];
/** Where it names the window that prompt and output share. */
const WINDOW_FIELDS = ["context_length", "context_window", "max_model_len", "max_context_length"];

/**
 * The most output tokens `model` takes, as an endpoint's list says: its own output limit (OpenAI's and routers'
 * fields, Anthropic's `max_tokens`, Google's `outputTokenLimit`), else a quarter of the window it names, since prompt
 * and output share it. Null when the list doesn't name the model or says neither.
 */
export function endpointOutputLimit(body: unknown, model: string): number | null {
  const row = rowsOf(body)
    .map(objectOf)
    .find((candidate) => candidate && [candidate.id, candidate.model, candidate.name].includes(model));
  if (!row) return null;
  for (const field of OUTPUT_FIELDS) {
    // A router names it under the provider it picks.
    const value = field === "@top_provider" ? objectOf(row.top_provider)?.max_completion_tokens : row[field];
    const limit = positive(value);
    if (limit) return limit;
  }
  for (const field of WINDOW_FIELDS) {
    const window = positive(row[field]);
    if (window) return Math.floor(window / 4);
  }
  return null;
}

/** A response body as JSON, read up to `max` bytes: a longer one is refused. */
async function jsonWithin(answer: Response, max: number): Promise<unknown> {
  const reader = answer.body?.getReader();
  if (!reader) return null;
  const parts: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new ProviderError("the model list is too large", false);
    }
    parts.push(value);
  }
  return JSON.parse(new TextDecoder().decode(Buffer.concat(parts)));
}

/**
 * An endpoint's model list as it answers, with the key: `GET {baseURL}/models` for Chat Completions and
 * `GET {baseURL}/v1/models` for Anthropic Messages, in ten seconds and 2 MB at most. A refusal or an unreadable answer
 * is a `ProviderError` whose message the admin reads.
 */
export async function endpointModelList(endpoint: Endpoint, apiKey: string, http: typeof fetch): Promise<unknown> {
  const anthropic = endpoint.style === "anthropic";
  const url = anthropic ? `${endpoint.baseURL}/v1/models` : `${endpoint.baseURL}/models`;
  const headers: Record<string, string> = anthropic
    ? { "x-api-key": apiKey, "anthropic-version": "2023-06-01", accept: "application/json" }
    : { authorization: `Bearer ${apiKey}`, accept: "application/json" };
  let answer: Response;
  try {
    answer = await http(url, { headers, signal: AbortSignal.timeout(LIST.timeoutMs) });
  } catch (error) {
    throw new ProviderError(`could not reach provider: ${(error as Error).message}`, true);
  }
  if (!answer.ok) {
    await answer.body?.cancel().catch(() => {});
    throw new ProviderError(`the provider answered ${answer.status}`, false, answer.status);
  }
  try {
    return await jsonWithin(answer, LIST.maxBytes);
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError("could not read the model list", false);
  }
}

/** The ids an endpoint lists (`endpointModelList`, read by `parseEndpointModels`). */
export async function listEndpointModels(
  endpoint: Endpoint,
  apiKey: string,
  http: typeof fetch,
): Promise<{ id: string; label?: string }[]> {
  return parseEndpointModels(await endpointModelList(endpoint, apiKey, http));
}
