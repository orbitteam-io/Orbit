import { ATTRIBUTION, OPENROUTER_API, objectOf } from "./address";

/** A key is printable ASCII: a pasted curly quote or zero-width space would fail inside `fetch` and look like an outage. */
const PRINTABLE = /^[\x21-\x7E]+$/;

/**
 * What OpenRouter says of a key, with no model call (`GET /api/v1/key`): `invalid` (refused), `management` (a key
 * that manages keys and can't call models), `ok`, or `unchecked` when it answered neither way.
 */
export async function checkOpenRouterKey(
  apiKey: string,
  http: typeof fetch = fetch,
): Promise<"ok" | "invalid" | "management" | "unchecked"> {
  if (!PRINTABLE.test(apiKey)) return "invalid";
  let answer: Response;
  try {
    answer = await http(`${OPENROUTER_API}/key`, {
      headers: { authorization: `Bearer ${apiKey}`, ...ATTRIBUTION },
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    return "unchecked";
  }
  if (answer.status === 401 || answer.status === 403) return "invalid";
  if (!answer.ok) return "unchecked";
  try {
    const body = objectOf(await answer.json().catch(() => null));
    return objectOf(body?.data)?.is_management_key === true ? "management" : "ok";
  } catch {
    return "unchecked";
  }
}
