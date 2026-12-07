import { deniedMessage, inlineCode, WRAPPERS } from "./deny";
import { CHANGES_SYSTEM, FILE_CHANGERS, OTHER_HOSTS, RUNS_OTHERS } from "./judge-limits";
import { outboundCallProblem } from "./local-verdict";
import { SECRET_MESSAGE } from "./messages";
import { gitPushes, PASS_THROUGH, SHELL_NAMES } from "./pushes";
import { onlyReads, secretRead } from "./read-only";
import { type Simple, simpleCommands } from "./shell";
import { ghArgs } from "./words";

/** Interpreters whose first plain word is a script: alone, their kind would cover any code. */
const SCRIPT_RUNNERS = /^(python[\d.]*|node|nodejs|bun|deno|ruby|perl|php|npx|bunx|pnpx|uvx|pipx)$/;
/** Kinds that run whatever script or package their next word names (`bun run ./x.ts`, `npm exec pkg`). */
const RUNS_ANY = /^(npm|pnpm|yarn|bun|deno|uv|poetry|pdm|go) (run|x|exec|dlx)$/;
/** Words of a kind that delete, publish, deploy, sign in or change settings and secrets: never approved for good. */
const NEVER_FOR_GOOD_WORD =
  /^(delete|del|destroy|remove|rm|drop|uninstall|purge|prune|clean|reset|restore|revert|rollback|merge|deploy|release|publish|unpublish|push|secret|secrets|variable|variables|ruleset|rerun|archive|unarchive|transfer|rename|apply|login|logout|auth|token|kill|approve|revoke|rotate|sudo|config|alias|ssh-key|gpg-key|deploy-key)$/;
/** Kinds that start workflows, change a repository's settings or approve pull requests (`gh pr review --approve`). */
const NEVER_FOR_GOOD_KIND = /^gh (workflow (run|enable|disable)|repo edit|pr review)(\s|$)/;
/** A subcommand word: lower case, no path, no value. */
const KIND_WORD = /^[a-z][a-z0-9_-]*$/;
/** The program and at most this many subcommands (`gh issue create`). */
const MAX_SUBCOMMANDS = 3;
/** Where a kind is read as a bare command: no folder is known. */
const NO_FOLDERS = { cwd: "/nonexistent", folders: [] };

/** The one plain command of a text: no list, pipe or redirection. */
function loneCommand(command: string): Simple | null {
  const commands = simpleCommands(command);
  if (commands?.length !== 1) return null;
  const only = commands[0] as Simple;
  return only.writes.length === 0 && only.reads.length === 0 ? only : null;
}

/** Programs whose kind would cover too much: wrappers, shells, the system's, other hosts, file changers. */
function neverAKind(program: string): boolean {
  if (!KIND_WORD.test(program)) return true;
  if (WRAPPERS.has(program) || SHELL_NAMES.test(program) || PASS_THROUGH.has(program)) return true;
  return (
    CHANGES_SYSTEM.has(program) || OTHER_HOSTS.has(program) || RUNS_OTHERS.has(program) || FILE_CHANGERS.has(program)
  );
}

/** The program and its leading subcommand words (`gh issue create`). */
function kindWords(program: string, args: readonly string[]): string[] {
  const words = [program];
  for (const word of args) {
    if (!KIND_WORD.test(word) || words.length > MAX_SUBCOMMANDS) break;
    words.push(word);
  }
  return words;
}

/**
 * The kind "Aprovar sempre" keeps for one command on the agent's computer (ADR 0015, amended 2026-11-03): the program
 * and its subcommands, without arguments or values (`gh issue create --title x` → `gh issue create`, `npm test`), or
 * null when it has none: not exactly one plain command (a pipeline, a list, a redirection, a wrapper, a path to
 * the program, options before its subcommand), a secret, inline code, a script run by an interpreter, and, unless
 * `held`, the deny list, a push and anything that deletes, deploys, publishes, signs in or changes settings. gh's
 * `-R`/`--repo` only pick a repository and stay out of it. `held`: the kind of a command the computer holds for a
 * person (`gh pr merge`, `vercel deploy`), which a rule of the agent's own may still cover.
 */
export function commandKind(command: string, held = false): string | null {
  const only = loneCommand(command);
  if (only === null) return null;
  const [program = "", ...rest] = only.argv;
  if (neverAKind(program)) return null;
  const input = { command };
  if (secretRead("Bash", input) || inlineCode(only.argv) || outboundCallProblem("Bash", input)) return null;
  const denied = deniedMessage("Bash", input);
  if (denied === SECRET_MESSAGE) return null;
  if (!held && (denied || gitPushes(command)?.length !== 0)) return null;
  // curl and wget only ask when they send or save: their kind would cover every upload.
  if (program === "curl" || program === "wget") return null;
  const args = program === "gh" ? ghArgs(rest) : rest;
  if (args[0]?.startsWith("-")) return null;
  const words = kindWords(program, args);
  if (words.length === 1 && SCRIPT_RUNNERS.test(program)) return null;
  const kind = words.join(" ");
  if (RUNS_ANY.test(kind)) return null;
  if (held) return kind;
  if (NEVER_FOR_GOOD_KIND.test(kind)) return null;
  // Every plain word, not just the kind's: options in between still pick the subcommand (`make X=1 deploy`,
  // `cargo +nightly publish`), and a word that only names something loses the button, never a card.
  if (args.some((word) => NEVER_FOR_GOOD_WORD.test(word))) return null;
  // Its kind alone only reads (`git branch`, `find`, `gh pr view`): what asked was an option (`-D`, `-delete`,
  // `--web`), which the kind would cover with any arguments.
  if (onlyReads({ argv: words, writes: [], reads: [] }, NO_FOLDERS, true)) return null;
  return kind;
}
