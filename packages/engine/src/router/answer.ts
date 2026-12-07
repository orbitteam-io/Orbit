import { asksAddressee, withAddressee } from "./select";
import { socialChoice } from "./social";
import { RouterOutputError, type RoutingInput, type RoutingResult } from "./types";

/** A router answer once read. */
export interface RouterAnswer {
  /** A handle, or "none". */
  addressee?: string;
  needs_agent: number;
  for_everyone: number;
  already_answered: number;
  scores: { handle: string; score: number }[];
  social?: { react: boolean; emoji: string };
  reason: string;
}

const unit = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
const numberOr0 = (value: unknown) => (typeof value === "number" ? value : 0);

/**
 * A step's `social`, taken only as one of `SOCIAL_REACTIONS`. Any other emoji (one the person's own message pushed it
 * toward, or one with words around it) is no choice, and `socialReaction` decides.
 */
function socialOf(social: { react?: unknown; emoji?: unknown } | null | undefined): Pick<RouterAnswer, "social"> {
  if (typeof social?.react !== "boolean") return {};
  if (!social.react) return { social: { react: false, emoji: "" } };
  const emoji = typeof social.emoji === "string" ? socialChoice(social.emoji) : null;
  return emoji ? { social: { react: true, emoji } } : {};
}

/** An answer as text, fenced or not. Malformed entries are dropped; anything but a JSON object is `RouterOutputError`. */
export function parseRouterOutput(text: string): RouterAnswer {
  let raw: unknown;
  try {
    raw = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    throw new RouterOutputError();
  }
  return parseRouterJson(raw);
}

/** An answer already parsed (a plan's JSON). Anything but an object is `RouterOutputError`. */
export function parseRouterJson(raw: unknown): RouterAnswer {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new RouterOutputError();
  const answer = raw as Record<string, unknown>;
  const scores: RouterAnswer["scores"] = [];
  if (Array.isArray(answer.scores)) {
    for (const entry of answer.scores) {
      const item = entry as { handle?: unknown; score?: unknown } | null;
      if (typeof item?.handle === "string" && typeof item.score === "number") {
        scores.push({ handle: item.handle, score: item.score });
      }
    }
  }
  return {
    ...(typeof answer.addressee === "string" ? { addressee: answer.addressee } : {}),
    needs_agent: numberOr0(answer.needs_agent),
    for_everyone: numberOr0(answer.for_everyone),
    already_answered: numberOr0(answer.already_answered),
    scores,
    ...socialOf(answer.social as { react?: unknown; emoji?: unknown } | null | undefined),
    reason: typeof answer.reason === "string" ? answer.reason : "",
  };
}

/** An answer's scores by agent (unknown handles dropped), each from 0 to 1, and whom it speaks to (`withAddressee`). */
export function scoresOf(
  input: Pick<RoutingInput, "candidates" | "authorUserId">,
  parsed: RouterAnswer,
): Pick<RoutingResult, "agents" | "needsAgent" | "forEveryone" | "alreadyAnswered" | "addressee" | "social"> {
  const ids = new Map(input.candidates.map((c) => [c.handle, c.agentId]));
  const idOf = (handle: string) => ids.get(handle.replace(/^@/, "").toLowerCase());
  const spokenTo = parsed.addressee && asksAddressee(input) ? idOf(parsed.addressee) : undefined;
  const agents = parsed.scores.flatMap(({ handle, score }) => {
    const agentId = idOf(handle);
    return agentId ? [{ agentId, score: unit(score) }] : [];
  });
  const scored = withAddressee(
    {
      agents,
      needsAgent: unit(parsed.needs_agent),
      forEveryone: unit(parsed.for_everyone),
      alreadyAnswered: unit(parsed.already_answered),
    },
    new Map(spokenTo ? [[spokenTo, 1]] : []),
  );
  return parsed.social ? { ...scored, social: parsed.social } : scored;
}
