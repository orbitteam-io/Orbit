import type { ModelMessage } from "@cyryx-orbit/providers";
import { cutText } from "../format";
import { hasToolResult, lastMatching, resultChars } from "./estimate";

/** A result shorter than this stays: its placeholder would save next to nothing. */
export const MIN_REMOVABLE_CHARS = 1000;
/** The start of each result the judge reads. */
const EXCERPT_CHARS = 600;

const REMOVED_PREFIX = "[Result removed to save space:";
/** What a removed tool result says in its place. */
export const removedPlaceholder = (chars: number) =>
  `${REMOVED_PREFIX} ${chars} chars. Call the tool again if you need it.]`;

/** A tool result that may give way; `position` is its order in the run, 0 the oldest. */
export interface ToolResultCandidate {
  toolUseId: string;
  name: string;
  input: Record<string, unknown>;
  chars: number;
  excerpt: string;
  position: number;
}

/** What removing it saves. */
export const savedChars = (candidate: ToolResultCandidate) =>
  candidate.chars - removedPlaceholder(candidate.chars).length;

/**
 * The results that may give way, oldest first: those before the last message with results (the latest turn's stay),
 * not removed already, and long enough to matter.
 */
export function removableToolResults(messages: ModelMessage[]): ToolResultCandidate[] {
  const latest = lastMatching(messages, hasToolResult);
  const calls = new Map<string, { name: string; input: Record<string, unknown> }>();
  const found: ToolResultCandidate[] = [];
  for (const [index, message] of messages.entries()) {
    if (typeof message.content === "string") continue;
    for (const block of message.content) {
      if (block.type === "tool_use") {
        calls.set(block.id, { name: block.name, input: block.input });
        continue;
      }
      if (block.type !== "tool_result" || index >= latest) continue;
      if (resultChars(block) < MIN_REMOVABLE_CHARS || block.content.startsWith(REMOVED_PREFIX)) continue;
      const call = calls.get(block.toolUseId);
      found.push({
        toolUseId: block.toolUseId,
        name: call?.name ?? "unknown",
        input: call?.input ?? {},
        chars: resultChars(block),
        excerpt: cutText(block.content, EXCERPT_CHARS),
        position: found.length,
      });
    }
  }
  return found;
}

/**
 * The results to remove to save `needChars`: the least needed first (`scores` by tool use id, an unscored one after
 * every scored one), the oldest first among equals; without scores, simply the oldest first.
 */
export function pickRemovals(
  candidates: ToolResultCandidate[],
  needChars: number,
  scores?: Record<string, number> | null,
): string[] {
  const need = (candidate: ToolResultCandidate) => (scores ? (scores[candidate.toolUseId] ?? 1) : 0);
  const order = [...candidates].sort((a, b) => need(a) - need(b) || a.position - b.position);
  const picked: string[] = [];
  let saved = 0;
  for (const candidate of order) {
    if (saved >= needChars) break;
    picked.push(candidate.toolUseId);
    saved += savedChars(candidate);
  }
  return picked;
}

/**
 * The messages with those results in placeholder form; a message with none of them is the same object. A result in
 * `keepText` (one the view shows cut, `cutResultIds`) loses only its pictures, since `expand` reopens its text whole.
 */
export function compactToolResults(
  messages: ModelMessage[],
  toolUseIds: Set<string>,
  keepText: Set<string> = new Set(),
): ModelMessage[] {
  const named = (block: { type: string; toolUseId?: string }) =>
    block.type === "tool_result" && toolUseIds.has(block.toolUseId as string);
  return messages.map((message) => {
    if (typeof message.content === "string" || !message.content.some(named)) return message;
    const content = message.content.map((block) => {
      if (block.type !== "tool_result" || !toolUseIds.has(block.toolUseId)) return block;
      const { images: _images, ...withoutImages } = block;
      if (keepText.has(block.toolUseId)) return withoutImages;
      return { ...withoutImages, content: removedPlaceholder(resultChars(block)) };
    });
    return { ...message, content };
  });
}
