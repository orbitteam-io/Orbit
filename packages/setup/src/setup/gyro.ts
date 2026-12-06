/**
 * Gyro, the router that picks which agent answers (ADR 0073). The setup only accepts and checks a key; without one
 * the app asks the server's owner later.
 */
import type { Problem } from "./basics";
import { envValue } from "./env-file";

/** Where TypeSafe keys are made. */
export const TYPESAFE_CONSOLE = "https://console.typesafe.ai";
export const TYPESAFE_KEYS = `${TYPESAFE_CONSOLE}/keys`;
/** OpenRouter also serves Gyro (ADR 0073 §9): its key page and its credit page. */
const OPENROUTER_KEYS = "https://openrouter.ai/keys";
const OPENROUTER_CREDITS = "https://openrouter.ai/settings/credits";

type Via = "typesafe" | "openrouter";

/** The server tells the two apart the same way (`gyroViaOf`): OpenRouter keys start with `sk-or-`. */
function viaOf(key: string): Via {
  return key.startsWith("sk-or-") ? "openrouter" : "typesafe";
}

/** Keys are printable ASCII; a smart quote or stray space from a paste would make every request fail silently. */
export function gyroKeyProblem(key: string): string | null {
  return /^[\x21-\x7E]{8,512}$/.test(key)
    ? null
    : `that isn't a whole key. Copy it again from ${TYPESAFE_KEYS}, or ${OPENROUTER_KEYS} for an OpenRouter key.`;
}

type ErrorBody = {
  detail?: { error_type?: unknown; message?: unknown } | string;
  error?: { message?: unknown };
} | null;

/** All the words an error body carries, wherever the provider put them. */
function wordsOf(body: unknown): string {
  const b = body as ErrorBody | undefined;
  const detail = b?.detail;
  const fromDetail = typeof detail === "string" ? detail : `${detail?.error_type ?? ""} ${detail?.message ?? ""}`;
  const fromError = typeof b?.error?.message === "string" ? b.error.message : "";
  return `${fromDetail} ${fromError}`;
}

export type GyroState = "ok" | "no_credit" | "invalid" | "rate_limited" | "down";

/**
 * Reads a provider's answer as a statement about the key. It mirrors the server's `gyroStateOf`
 * (packages/engine/src/gyro-key.ts); both packages test the same fixtures, which keeps them in step since the setup
 * cannot import the engine. Null means the request itself was at fault and says nothing about the key.
 */
export function gyroStateOf(status: number, body?: unknown, via: Via = "typesafe"): GyroState | null {
  if (status >= 200 && status < 300) return "ok";
  const words = wordsOf(body);
  if (status === 402 || /credit|balance|billing|payment|funds/i.test(words)) return "no_credit";
  if (via === "openrouter") {
    if (status === 403 && /key limit/i.test(words)) return "no_credit";
    if (status === 403 && /flagged|moderation/i.test(words)) return null;
    if (status === 404) return "down";
  }
  // TypeSafe answers 403 when no key was sent at all.
  if (status === 401 || status === 403) return "invalid";
  if (status === 429) return "rate_limited";
  return status >= 500 ? "down" : null;
}

export type GyroCheck = "ok" | "invalid" | "no_credit" | "unchecked";

const ENDPOINT: Record<Via, string> = {
  typesafe: "https://api.typesafe.ai/v1/systemone",
  openrouter: "https://openrouter.ai/api/alpha/decisions",
};
const MODEL: Record<Via, string> = { typesafe: "jev-latest", openrouter: "~typesafe/jev-latest" };

/**
 * Spends about 50 tokens on a single real question, as the server does when it checks a key: nothing short of a real
 * call reveals that a key has run out of credit.
 */
export async function checkGyroKey(key: string, fetchFn: typeof fetch = fetch): Promise<GyroCheck> {
  const via = viaOf(key);
  const headers: Record<string, string> = { authorization: `Bearer ${key}`, "content-type": "application/json" };
  if (via === "openrouter") {
    headers["HTTP-Referer"] = "https://orbitteam.io";
    headers["X-OpenRouter-Title"] = "Orbit";
  }
  const body = {
    model: MODEL[via],
    state: "ok",
    questions: {
      ok: {
        type: "noul",
        instructions: "Is the state the word ok?",
        criteria: { true: "The state is the word ok.", false: "The state is something else." },
      },
    },
  };
  try {
    const res = await fetchFn(ENDPOINT[via], {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    const parsed = await res.json().catch(() => null);
    const state = gyroStateOf(res.status, parsed, via);
    if (state === "ok" || state === "invalid" || state === "no_credit") return state;
    return "unchecked";
  } catch {
    return "unchecked";
  }
}

export type GyroChoice = GyroCheck | "kept" | "off";

type GyroOutcome =
  | { problem: Problem }
  | { value: GyroChoice; entries: Record<string, string>; said?: { ok: boolean; text: string } };

/**
 * The Gyro step of a run. A `--gyro-key` is checked (never during a dry run) and saved unless the provider rejects it,
 * in which case nothing is written. No flag, or the key .env already holds, leaves .env untouched.
 */
export async function gyroStep(p: {
  flag?: string;
  content: string | null;
  dryRun: boolean;
  check: (key: string) => Promise<GyroCheck>;
}): Promise<GyroOutcome> {
  const saved = envValue(p.content, "GYRO_API_KEY");
  if (!p.flag || p.flag === saved) return { value: saved ? "kept" : "off", entries: {} };
  if (p.dryRun) return { value: "unchecked", entries: {} };

  const key = p.flag;
  const state = await p.check(key);
  const openRouter = viaOf(key) === "openrouter";
  // With an OpenRouter key, OpenRouter decides whether the key is good and holds its credit.
  const provider = openRouter ? "OpenRouter" : "Gyro";
  if (state === "invalid") {
    const where = openRouter ? OPENROUTER_KEYS : TYPESAFE_KEYS;
    return {
      problem: {
        check: "gyro",
        error: `${provider} didn't accept --gyro-key.`,
        fix: `Copy the key again from ${where}, or leave the option out and add it later in Settings › AI accounts.`,
      },
    };
  }
  let said: { ok: boolean; text: string };
  if (state === "ok") {
    said = { ok: true, text: "Gyro: key checked" };
  } else if (state === "no_credit") {
    const topUp = openRouter ? OPENROUTER_CREDITS : TYPESAFE_CONSOLE;
    said = {
      ok: false,
      text: `Gyro: the key works but has no credit. Add credit at ${topUp} and Gyro starts by itself.`,
    };
  } else {
    said = {
      ok: false,
      text: `Gyro: ${provider} didn't answer, so the key wasn't checked. Orbit checks it when it uses it.`,
    };
  }
  return { value: state, entries: { GYRO_API_KEY: key }, said };
}
