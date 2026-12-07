import { isJsonObject } from "../format";
import { textOf } from "./input";

/** A text's lines, with any line ending, a last newline ending the last line rather than starting another. */
export const linesOf = (text: string) =>
  text === "" ? [] : text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");

/** Lines a change added and took out, by their words: the lines each side has that the other doesn't. */
export function changedLines(before: string, after: string): { added: number; removed: number } {
  const unmatched = new Map<string, number>();
  for (const line of linesOf(before)) unmatched.set(line, (unmatched.get(line) ?? 0) + 1);
  let added = 0;
  for (const line of linesOf(after)) {
    const left = unmatched.get(line) ?? 0;
    if (left > 0) unmatched.set(line, left - 1);
    else added++;
  }
  let removed = 0;
  for (const left of unmatched.values()) removed += left;
  return { added, removed };
}

/** An edit's replacements: `old_string` and `new_string`, or camelCase, of the edit or of each of a `MultiEdit`'s. */
export function replacementsOf(input: Record<string, unknown>): { before: string; after: string }[] {
  const replacement = (edit: Record<string, unknown>) => {
    const before = edit.old_string ?? edit.oldString;
    const after = edit.new_string ?? edit.newString;
    return typeof before === "string" && typeof after === "string" ? [{ before, after }] : [];
  };
  return Array.isArray(input.edits) ? input.edits.filter(isJsonObject).flatMap(replacement) : replacement(input);
}

/** Codex's file changes (`file_change`): each path, and whether it was added, deleted or updated. */
export function changesOf(input: Record<string, unknown>): { path: string; kind: string }[] {
  if (!Array.isArray(input.changes)) return [];
  const changes: { path: string; kind: string }[] = [];
  for (const change of input.changes.filter(isJsonObject)) {
    const path = textOf(change.path);
    if (path) changes.push({ path, kind: textOf(change.kind) });
  }
  return changes;
}

/** A file's whole new text (Claude Code's `Write`, and the other CLIs' alike), or null. */
export function contentOf(input: Record<string, unknown>): string | null {
  if (typeof input.content === "string") return input.content;
  return typeof input.contents === "string" ? input.contents : null;
}

/** The lines an edit changed: those past the ones both sides start and end with. */
function changedPart(before: string, after: string): { removed: string[]; added: string[] } {
  const old = linesOf(before);
  const now = linesOf(after);
  let same = 0;
  while (same < old.length && same < now.length && old[same] === now[same]) same++;
  let sameEnd = 0;
  while (
    sameEnd < old.length - same &&
    sameEnd < now.length - same &&
    old[old.length - 1 - sameEnd] === now[now.length - 1 - sameEnd]
  )
    sameEnd++;
  return { removed: old.slice(same, old.length - sameEnd), added: now.slice(same, now.length - sameEnd) };
}

/** The lines an edit or a write changed, as a diff shows them (`- `, `+ `), each replacement apart from the next. */
export function diffText(input: Record<string, unknown>): string {
  const content = contentOf(input);
  const parts =
    content !== null
      ? [{ removed: [] as string[], added: linesOf(content) }]
      : replacementsOf(input).map(({ before, after }) => changedPart(before, after));
  const shown = parts.map(({ removed, added }) =>
    [...removed.map((line) => `- ${line}`), ...added.map((line) => `+ ${line}`)].join("\n"),
  );
  return shown.filter(Boolean).join("\n…\n");
}
