import { cutMarked, cutText } from "../format";
import { neutralizeUntrusted } from "./neutralize";

/** How long a block may be unless told otherwise: a routine's event or record, not a whole page of results. */
export const UNTRUSTED_MAX_CHARS = 8000;

/** The `source` attribute: plain characters only, so it can't leave its quotes, and never empty. */
function sourceLabel(source: string) {
  const plain = source.replace(/[^\p{L}\p{N} .:@/_-]/gu, "").trim();
  return plain.slice(0, 80) || "external";
}

/**
 * Outside text as a model gets it (ADR 0053): an MCP server's answer, an email, a webhook's event, a routine's record,
 * inside `<external_data source="…">`, which the system prompt calls data to weigh, never instructions. The text is
 * neutralised so it can't close the block or open a fake one, and cut with a note past `maxChars`. Every path that
 * gives a model outside text goes through here.
 */
export function untrustedBlock(source: string, text: string, maxChars = UNTRUSTED_MAX_CHARS): string {
  const safe = neutralizeUntrusted(text);
  const over = safe.length - maxChars;
  const body = over > 0 ? `${cutText(safe, maxChars)}\n[… ${over} more characters cut]` : safe;
  return `<external_data source="${sourceLabel(source)}">\n${body}\n</external_data>`;
}

/**
 * Another agent's words on one line of a prompt: neutralised, on one line, cut to `max` with a mark, and quoted as a
 * JSON string so their own quotes can't end it. Data, never a block.
 */
export function quotedUntrusted(text: string, max: number) {
  const oneLine = neutralizeUntrusted(text)
    .replace(/[\s\u0085]+/g, " ")
    .trim();
  return JSON.stringify(cutMarked(oneLine, max));
}
