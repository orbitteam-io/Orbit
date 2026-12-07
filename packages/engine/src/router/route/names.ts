import { wordCount } from "../../format";
import type { RoutingCandidate } from "../types";

/** Someone a message can name: a person by first name or handle, an agent by handle or first name. */
export interface Nameable {
  id: string;
  /** A person's name, or an agent's `@handle`. */
  label: string;
  agent: boolean;
  keys: string[];
}

/** Lower case without accents: the form in which names and a message's words are compared. */
export function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

const PLAIN_WORD = /[\p{L}\p{N}]+/gu;
const HANDLE_WORD = /[\p{L}\p{N}_-]+/gu;

export function firstWord(text: string): string {
  return fold(text).match(/[\p{L}\p{N}]+/u)?.[0] ?? "";
}

export function agentNameable(c: Pick<RoutingCandidate, "agentId" | "handle" | "name">): Nameable {
  return { id: c.agentId, label: `@${c.handle}`, agent: true, keys: [c.handle, firstWord(c.name)] };
}

/** A key names someone when it has two letters or more and stands as a word of the text. */
const keyIn = (words: { has(word: string): boolean }, key: string) => key.length > 1 && words.has(fold(key));

/**
 * Whom `body` names besides `authorId`, by @ or by name: a whole first name or handle, in any case and with or without
 * accents ("boa noite BRÚNA" names Bruna).
 */
export function namesIn(body: string, nameable: Nameable[], authorId: string | null): Nameable[] {
  const text = fold(body);
  const words = new Set<string>(text.match(PLAIN_WORD) ?? []);
  for (const w of text.match(HANDLE_WORD) ?? []) words.add(w);
  return nameable.filter((n) => n.id !== authorId && n.keys.some((k) => keyIn(words, k)));
}

/**
 * Words that join a list of names in the app's languages that space their words ("alya e tycho", "alya and tycho").
 * Never just any short word ("alya, ask tycho" names them apart), and not "o", an article in Portuguese.
 */
const LIST_JOINERS: ReadonlySet<string> = new Set(
  "and or e ou y et und oder ed en of dan atau ve veya i oraz lub и или".split(" "),
);

/**
 * The agents `body` names together as one list: two names or more in a row, with at most one joiner
 * (`LIST_JOINERS`) between two of them, and no agent named apart. Otherwise none.
 */
export function listedAgents(body: string, agentNames: Nameable[]): string[] {
  const words = fold(body).match(HANDLE_WORD) ?? [];
  const hits: { at: number; id: string }[] = [];
  words.forEach((word, at) => {
    const named = agentNames.find((n) => n.keys.some((k) => k.length > 1 && fold(k) === word));
    if (named) hits.push({ at, id: named.id });
  });
  for (let j = 1; j < hits.length; j++) {
    const at = hits[j]?.at ?? 0;
    const gap = at - (hits[j - 1]?.at ?? 0);
    if (gap === 1) continue;
    if (gap === 2 && LIST_JOINERS.has(words[at - 1] ?? "")) continue;
    return [];
  }
  const ids = [...new Set(hits.map((h) => h.id))];
  return ids.length >= 2 ? ids : [];
}

/** A short message without a mention ("and now?"), by its length alone. */
export function isShortFollowUp(body: string): boolean {
  const text = body.trim();
  return text !== "" && !text.includes("@") && text.length <= 60 && wordCount(text) <= 8;
}
