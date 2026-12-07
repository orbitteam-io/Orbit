import { BRAIN_LIMITS } from "@cyryx-orbit/adapters";
import { linesOf } from "./changes";
import type { CliToolMeta } from "./kinds";

/** How many places a search found, as the tool counted them; a list it cut is never counted. */
export function foundOf(key: string, output: string): number | undefined {
  const text = output.trim();
  if (/^No (?:files|matches) found\b/i.test(text)) return 0;
  const said =
    /^Found (\d+) (?:files?|lines?|matches?)\b/i.exec(text) ?? /\bFound (\d+) total occurrences?\b/i.exec(text);
  if (said) return Number(said[1]);
  // Glob answers with its files, one a line.
  const wholeList = text !== "" && !/truncated/i.test(text) && output.length < BRAIN_LIMITS.toolText;
  return key === "glob" && wholeList ? linesOf(text).length : undefined;
}

/** A command that runs tests, whose runner's summary says how many passed and failed. */
const RUNS_TESTS = /\b(?:test|tests|spec|jest|vitest|pytest|mocha|rspec|phpunit|ctest)\b/i;
const PASSED = /(\d+)\s+(?:tests?\s+)?pass(?:ed|es|ing)?\b/gi;
const FAILED = /(\d+)\s+(?:tests?\s+)?fail(?:ed|s|ing|ures?)?\b/gi;

/** The number in the last match, since a test runner's summary comes at the end of what it prints. */
function lastNumber(text: string, pattern: RegExp): number | undefined {
  let last: number | undefined;
  for (const match of text.matchAll(pattern)) last = Number(match[1]);
  return last;
}

/** What a command came to: its tests' counts, else a failed command's exit code. */
export function runMeta(command: string, output: string, ok: boolean): CliToolMeta | undefined {
  if (RUNS_TESTS.test(command)) {
    const passed = lastNumber(output, PASSED);
    const failed = lastNumber(output, FAILED);
    if (passed !== undefined || failed !== undefined) {
      return { ...(passed !== undefined ? { passed } : {}), ...(failed !== undefined ? { failed } : {}) };
    }
  }
  if (ok) return undefined;
  // Claude Code's failed command begins "Exit code 1"; other CLIs say "exit status 1".
  const exit = /^Exit code (\d+)/i.exec(output.trim()) ?? /\bexit status (\d+)\b/i.exec(output);
  return exit ? { exit: Number(exit[1]) } : undefined;
}
