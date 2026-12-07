import { plainLines } from "@cyryx-orbit/ui/markdown";
import { oneLine } from "../mail/text";
import { stripSentinel } from "../reply-policy";
import { redactCredentials } from "../tool-detail";

/** A step line says at most this much of what the agent wrote, cut with "…". */
const STEP_WORDS_MAX = 120;
/** How much of what it wrote is kept for that line; only its first sentence is read. */
export const STEP_HELD_MAX = 600;

/**
 * By run, what a run working in this process wrote since its last call, kept out of the chat (`createTurnText`): the
 * words of the step line of its next call (`takeStepWords`). Never posted.
 */
const heldByRun = new Map<string, string>();

export function holdStepWords(runId: string, text: string) {
  const held = text.slice(0, STEP_HELD_MAX);
  if (held.trim() === "") heldByRun.delete(runId);
  else heldByRun.set(runId, held);
}

const CONTROL = /\p{Cc}/gu;
const FIRST_SENTENCE = /^.+?[.!?…:](?=\s|$)/u;

/**
 * The step's words, taken once: the first sentence of what the run wrote before its call, as plain text on one short
 * line, with any credential (a key, a token in an address) masked and without the silence word.
 */
export function takeStepWords(runId: string): string | undefined {
  const held = heldByRun.get(runId);
  heldByRun.delete(runId);
  if (!held) return undefined;
  const plain = redactCredentials(stripSentinel(held)).replace(CONTROL, " ");
  const line = plainLines(plain)[0] ?? "";
  const sentence = FIRST_SENTENCE.exec(line)?.[0] ?? line;
  const words = oneLine(sentence.replace(/[.:]$/, ""), STEP_WORDS_MAX);
  return words === "" ? undefined : words;
}
