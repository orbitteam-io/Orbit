import { isPlanId } from "./coding";

/* How AI accounts on a computer are signed in and shared among its agents (ADR 0041, ADR 0059). */

/**
 * The account kinds that may be signed in once per agent, the same account again for each, a login thinking for one
 * agent: on a runner before protocol 29, and where every agent is its own OS user for a login made before that or with
 * `SHARED_SIGN_INS` off. A plan's key has no refresh token, so its copies never sign each other out. Every kind may
 * (ADR 0059 §2, amended 2026-10-30 and 2026-11-02), though a new sign-in or a token refresh can sign the account's
 * other logins out; such a login reads as signed out from its next turn, for its owner to sign in again. Turned back
 * to false, a kind refuses another login of an account it already has, and the logins made meanwhile keep thinking.
 */
export const LOGIN_PER_AGENT: Readonly<Record<"claude_code" | "codex" | "cursor" | "key", boolean>> = {
  claude_code: true,
  codex: true,
  cursor: true,
  key: true,
};

/**
 * Whether an account may be signed in once per agent, by its CLI's kind and its `provider`: a coding plan's id for a
 * plan key, `cursor` for a Cursor API key, `zen` for an OpenCode key.
 */
export function loginPerAgent(kind: string, provider?: string | null): boolean {
  if (isPlanId(provider) || provider === "cursor" || provider === "zen") return LOGIN_PER_AGENT.key;
  if (kind === "codex" || kind === "cursor") return LOGIN_PER_AGENT[kind];
  return LOGIN_PER_AGENT.claude_code;
}

/**
 * Where every agent is its own OS user (system mode), whether a new sign-in is made once for all of its owner's agents
 * on the computer (ADR 0059 §2, amended 2026-10-30, protocol 29), root keeping it and handing each turn what its CLI
 * needs: for Claude the token `claude setup-token` makes, kept by the runner; for ChatGPT (protocol 38) a copy of the
 * `auth.json` root signed in to, refreshed copies coming back to root; for Gemini (protocol 58) a copy of the Google
 * sign-in root's Antigravity CLI keeps; for Grok Build (protocol 67, amended 2026-11-12) a copy of the `auth.json` in
 * root's `GROK_HOME`, its whole store, refreshed copies coming back too. False sends a kind back to one login per agent
 * there. Where every agent is the runner's own user, any sign-in thinks for all of them. Accounts made for all agents
 * keep thinking after a kind is turned off, until signed in again or removed.
 */
export const SHARED_SIGN_INS: Readonly<Record<"claude_code" | "codex" | "antigravity" | "grok" | "key", boolean>> = {
  claude_code: true,
  codex: true,
  antigravity: true,
  grok: true,
  key: true,
};

/** Whether a new sign-in (by its CLI's kind, and a coding plan's `provider`) is made for all agents. */
export function sharedSignIn(kind: string, provider?: string | null): boolean {
  if (isPlanId(provider)) return SHARED_SIGN_INS.key;
  switch (kind) {
    case "claude_code":
    case "codex":
    case "antigravity":
    case "grok":
      return SHARED_SIGN_INS[kind];
    default:
      return false;
  }
}

/** Computer brains whose CLI thinks only with a connected account, never the computer's own sign-in (ADR 0142, 0143 §3, 0253 §3). */
export const ACCOUNT_ONLY_BRAINS = ["antigravity", "grok", "devin"] as const;
export const accountOnlyBrain = (kind: string) => ACCOUNT_ONLY_BRAINS.some((brain) => brain === kind);

/**
 * The kinds whose subscriptions a run may move on to at a plan's limit, each within its kind (ADR 0041 §6). Never
 * Antigravity: Google forbids automated account rotation (ADR 0143). Nor Grok, Cursor or OpenCode.
 */
export const NEXT_ACCOUNT_KINDS: readonly string[] = ["claude_code", "codex"];

/** What an account's place in the order of use is read from (`compareInOrder`). */
export interface OrderKey {
  ownerId: string | null;
  /** Its place among its computer's accounts of its kind, 0 first; null or absent: after every placed one. */
  useOrder?: number | null;
}

/**
 * The one order of use (ADR 0041 §6; the engine's `accountOrderSql` says it in SQL): `person`'s own accounts first,
 * then by place, the unplaced last. A stable sort leaves the rest as given, oldest first everywhere.
 */
export const compareInOrder = (person: string | null) => {
  const mine = (a: OrderKey) => (person !== null && a.ownerId === person ? 1 : 0);
  const place = (a: OrderKey) => a.useOrder ?? Number.MAX_SAFE_INTEGER;
  return (a: OrderKey, b: OrderKey): number => mine(b) - mine(a) || place(a) - place(b);
};

/**
 * An Antigravity account's `provider` when it signs in to Gemini Enterprise (`oauth-business`, ADR 0143); none for a
 * personal Google account (Google AI Pro or Ultra).
 */
export const GEMINI_ENTERPRISE_PROVIDER = "enterprise";

/** What signs an account in again as it was: a coding plan's key, or Gemini Enterprise. */
export const signInProviderOf = (provider: string | null | undefined): string | undefined =>
  isPlanId(provider) || provider === GEMINI_ENTERPRISE_PROVIDER ? provider : undefined;

/**
 * Whether an account's `provider` is the plan chosen: the coding plan's own key, else a sign-in (none, or a Gemini
 * Enterprise seat, an account of the same plan as a personal Google one).
 */
export function providerFitsChoice(provider: string | null | undefined, choice: string, coding: boolean): boolean {
  if (coding) return provider === choice;
  return !provider || provider === GEMINI_ENTERPRISE_PROVIDER;
}
