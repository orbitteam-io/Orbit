import path from "node:path";
import { GIT_GLOBAL_FLAG, GIT_GLOBAL_GLUED, GIT_GLOBAL_VALUE, withoutWrappers } from "./deny";
import { readingProgram } from "./read-only";
import { shellLines, simpleCommands } from "./shell";
import { programName } from "./words";

/** One ref a push updates: a branch, `HEAD` (the branch checked out), or null (a bare push: the branch's push target). */
export interface PushRef {
  branch: string | null;
  force: boolean;
  delete: boolean;
}

/** One `git push` of a command, as written. A dry run is none: it changes nothing. */
export interface GitPush {
  /** Where it runs, from the `cd` and `git -C` before it: relative to the command's folder, or absolute. Null: git can't tell (`--git-dir`, `cd ~`). */
  dir: string | null;
  /** The remote or URL it names; null: the branch's own push remote. */
  remote: string | null;
  refs: PushRef[];
  /** `--all`, `--branches` or a wildcard refspec: every branch, the default one too. */
  every: boolean;
  /** `--mirror`: it also overwrites and deletes branches. */
  mirror: boolean;
  /** `--prune`: it deletes the remote branches that aren't here. */
  prune: boolean;
}

/**
 * A line that runs git push somehow, read or not. What follows a `git` stops at the next `git`, which then reads on:
 * the same lines match, and a line of many `git` and no `push` is read once, not once from each.
 */
export const PUSH_MENTION = /\bgit\b(?:(?!\bgit\b).)*\bpush\b/;

/** `PUSH_MENTION` across a quoted newline or a line continuation too: a script's line (`shellLines`) may hold either. */
export const mentionsPush = (text: string) => PUSH_MENTION.test(text.replace(/\\?\n/g, " "));

/** The folder a `cd` (or `git -C`) moves to from `dir`; null when git can't tell where that is from here. */
function cdTo(dir: string | null, to: string | undefined): string | null {
  if (to === undefined || to === "-" || to.startsWith("~")) return null;
  if (path.isAbsolute(to)) return to;
  return dir === null ? null : path.join(dir, to);
}

/** A push refspec's destination: a branch, `HEAD`, null (git can't tell), or `skip` (a tag or another kind of ref). */
function pushDestination(dst: string): string | null | "skip" {
  if (dst === "HEAD" || dst === "@") return "HEAD";
  if (dst === "") return null;
  // `heads/<branch>` is git's short form of `refs/heads/<branch>`.
  const head = /^(refs\/)?heads\//.exec(dst)?.[0];
  if (head) return dst.slice(head.length) || null;
  return dst.startsWith("refs/") ? "skip" : dst;
}

/** A push written in a way git may read differently from this: where it goes is unknown. */
const UNREADABLE = "unreadable";
/** A git command that changes the branch checked out: a later bare push or `HEAD` can't be read from git before it runs. */
const MOVES_HEAD = "moves-head";

function movesHead(sub: string, args: readonly string[]): boolean {
  if (sub === "switch") return true;
  // `git checkout -- <file>` only restores files.
  if (sub === "checkout") return !args.includes("--");
  if (sub === "branch") return args.some((word) => /^(-m|-M|--move)$/.test(word));
  if (sub === "symbolic-ref") return args.filter((word) => !word.startsWith("-")).length >= 2;
  return false;
}

type PushFlag = "force" | "lease" | "delete" | "dry" | "every" | "mirror" | "prune" | "tags";
type PushOption = PushFlag | "repo" | "value" | "none";

/** `git push`'s options that change nothing about where it goes. */
const NEUTRAL_LONG = [
  "force-if-includes",
  "set-upstream",
  "follow-tags",
  "atomic",
  "porcelain",
  "progress",
  "thin",
  "verbose",
  "quiet",
  "verify",
  "no-verify",
  "signed",
  "ipv4",
  "ipv6",
];

/**
 * `git push`'s options (git 2.50) and what each sets here: `repo`, `value` (takes one, the next word unless
 * glued with `=`), `none` (nothing that changes where it goes). Any other spelling, an abbreviation
 * included, is one git may read as anything.
 */
const PUSH_LONG = new Map<string, PushOption>([
  ["force", "force"],
  ["force-with-lease", "lease"],
  ["delete", "delete"],
  ["dry-run", "dry"],
  // Prints its usage: pushes nothing.
  ["help", "dry"],
  ["all", "every"],
  ["branches", "every"],
  ["mirror", "mirror"],
  ["prune", "prune"],
  ["tags", "tags"],
  ["repo", "repo"],
  ["push-option", "value"],
  ["receive-pack", "value"],
  ["exec", "value"],
  ["recurse-submodules", "value"],
  ...NEUTRAL_LONG.map((option): [string, PushOption] => [option, "none"]),
]);
const PUSH_SHORT = new Map<string, Exclude<PushOption, "repo">>([
  ["f", "force"],
  ["d", "delete"],
  ["n", "dry"],
  ["h", "dry"],
  ["o", "value"],
  ["u", "none"],
  ["v", "none"],
  ["q", "none"],
  ["4", "none"],
  ["6", "none"],
]);

/** Inline config that changes where a push goes (`push.default`, `remote.<name>.push`, `url.<base>.pushInsteadOf`). */
const PUSH_CONFIG = /^(push|remote|branch|url)\./;
/** git subcommands that run other commands (`git submodule foreach 'git push …'`, `rebase --exec`, `bisect run`). */
const GIT_RUNS_COMMANDS = new Set(["submodule", "rebase", "bisect"]);

/** What git's global options before the subcommand say: where it runs, config that redirects pushes, aliases. */
interface GitPrefix {
  sub: number;
  where: string | null;
  redirected: boolean;
  aliases: string[];
}

/** Reads git's global options from `argv[1]`; a string when what follows can't be read, or null when no push is near. */
function gitPrefix(argv: readonly string[], dir: string | null): GitPrefix | typeof UNREADABLE | null {
  const prefix: GitPrefix = { sub: 1, where: dir, redirected: false, aliases: [] };
  while (prefix.sub < argv.length) {
    const word = argv[prefix.sub] as string;
    if (word === "-C") {
      prefix.sub += 1;
      prefix.where = cdTo(prefix.where, argv[prefix.sub]);
    } else if (word === "--git-dir" || word === "--work-tree") {
      prefix.sub += 1;
      prefix.where = null;
    } else if (/^--(git-dir|work-tree)=/.test(word)) prefix.where = null;
    else if (word === "-c" || word === "--config-env" || word.startsWith("--config-env=")) {
      let setting: string;
      if (word.startsWith("--config-env=")) setting = word.slice("--config-env=".length);
      else {
        prefix.sub += 1;
        setting = argv[prefix.sub] ?? "";
      }
      const key = (setting.split("=")[0] ?? "").toLowerCase();
      // An include can set anything, an alias too.
      if (/^include(if)?\./.test(key)) return UNREADABLE;
      if (key.startsWith("alias.")) prefix.aliases.push(key.slice("alias.".length));
      else if (PUSH_CONFIG.test(key)) prefix.redirected = true;
    } else if (GIT_GLOBAL_VALUE.has(word)) prefix.sub += 1;
    else if (GIT_GLOBAL_GLUED.test(word) || GIT_GLOBAL_FLAG.test(word)) {
      // a global option without consequence here
    } else if (word.startsWith("-")) {
      // A global option this doesn't know may take the next word: what follows can't be read.
      return argv.includes("push") ? UNREADABLE : null;
    } else break;
    prefix.sub += 1;
  }
  return prefix;
}

/** The options and plain words of `git push`, read as git does; a string when git may read one otherwise. */
function pushOptions(
  args: readonly string[],
): { set: Record<PushFlag, boolean>; repo: string | null; words: string[] } | typeof UNREADABLE {
  const set: Record<PushFlag, boolean> = {
    force: false,
    lease: false,
    delete: false,
    dry: false,
    every: false,
    mirror: false,
    prune: false,
    tags: false,
  };
  let repo: string | null = null;
  const words: string[] = [];
  // Every option is read, the last one winning as in git (`--dry-run --no-dry-run` pushes).
  for (let at = 0; at < args.length; at++) {
    const word = args[at] as string;
    if (word === "--" || word === "--end-of-options") {
      words.push(...args.slice(at + 1));
      break;
    }
    if (word.startsWith("--")) {
      const eq = word.indexOf("=");
      const name = eq < 0 ? word.slice(2) : word.slice(2, eq);
      // `--no-<option>` undoes it (`--no-verify` is an option of its own).
      const negated = !PUSH_LONG.has(name) && name.startsWith("no-");
      const option = PUSH_LONG.get(negated ? name.slice(3) : name);
      if (option === undefined) return UNREADABLE;
      if (option === "repo" || option === "value") {
        let value: string | null = null;
        if (!negated && eq >= 0) value = word.slice(eq + 1);
        else if (!negated) {
          at += 1;
          value = args[at] ?? null;
        }
        if (option === "repo") repo = value;
      } else if (option !== "none") set[option] = !negated;
    } else if (word.startsWith("-") && word.length > 1) {
      for (let k = 1; k < word.length; k++) {
        const option = PUSH_SHORT.get(word[k] as string);
        if (option === undefined) return UNREADABLE;
        if (option === "value") {
          // The value is the rest of the word, or the next word when the letter ends it.
          if (k === word.length - 1) at += 1;
          break;
        }
        if (option !== "none") set[option] = true;
      }
    } else words.push(word);
  }
  return { set, repo, words };
}

/**
 * `git … push …` from its `git` word: where it goes as written; null when it isn't a push or is a dry run;
 * `UNREADABLE` when git may read it otherwise (an option this doesn't know, inline config or an alias);
 * `MOVES_HEAD` for a command that changes the branch checked out.
 */
function parsePush(
  argv: readonly string[],
  dir: string | null,
): GitPush | null | typeof UNREADABLE | typeof MOVES_HEAD {
  const prefix = gitPrefix(argv, dir);
  if (prefix === null || prefix === UNREADABLE) return prefix;
  const sub = argv[prefix.sub];
  if (sub === undefined) return null;
  const rest = argv.slice(prefix.sub + 1);
  if (prefix.aliases.includes(sub.toLowerCase())) return UNREADABLE;
  if (GIT_RUNS_COMMANDS.has(sub)) return mentionsPush(rest.join(" ")) ? UNREADABLE : null;
  if (movesHead(sub, rest)) return MOVES_HEAD;
  if (sub !== "push") return null;
  if (prefix.redirected) return UNREADABLE;
  const options = pushOptions(rest);
  if (options === UNREADABLE) return UNREADABLE;
  const { set, repo, words } = options;
  if (set.dry) return null;
  const [remote = repo, ...specs] = words;
  const force = set.force || set.lease || set.mirror;
  const push: GitPush = {
    dir: prefix.where,
    remote,
    refs: [],
    every: set.every || set.mirror,
    mirror: set.mirror,
    prune: set.prune,
  };
  for (let at = 0; at < specs.length; at++) {
    const spec = specs[at] as string;
    // `tag <name>` pushes a tag.
    if (spec === "tag") {
      at += 1;
      continue;
    }
    const plus = spec.startsWith("+");
    const unforced = plus ? spec.slice(1) : spec;
    const colon = unforced.indexOf(":");
    const dst = colon < 0 ? unforced : unforced.slice(colon + 1);
    // A wildcard, or `:` alone: every branch (both sides have), the default one too.
    if (dst.includes("*") || unforced === ":") {
      push.every = true;
      continue;
    }
    const branch = pushDestination(dst);
    if (branch === "skip") continue;
    push.refs.push({ branch, force: force || plus, delete: set.delete || (colon === 0 && dst !== "") });
  }
  // No refspec: the branch's own push target (`--tags` alone pushes tags only).
  if (specs.length === 0 && !push.every && !set.tags) push.refs.push({ branch: null, force, delete: set.delete });
  return push;
}

/** Shells whose `-c` script is read like lines of its own (`bash -lc 'cd app && git push origin fix'`). */
export const SHELL_NAMES = /^(sh|bash|zsh|dash|ksh)$/;
/** Shell keywords and programs that run the rest of their words as a command, as written: a `git` word among them starts it. */
export const PASS_THROUGH = new Set([
  "if",
  "then",
  "else",
  "elif",
  "do",
  "while",
  "until",
  "!",
  "exec",
  "timeout",
  "sudo",
  "doas",
]);
/** Programs that only read or print: words naming git push there run nothing. */
const printsOnly = (program: string) => readingProgram(program) || program === "gh";
/** Interpreters a script piped into runs as code. */
const INTERPRETERS = /^(sh|bash|zsh|dash|ksh|fish|python[\d.]*|node|bun|deno|ruby|perl|php)$/;
/** A command that runs text its words don't show: piped into an interpreter (`… | sh`), or built by `xargs`. */
function runsText(program: string, words: readonly string[], piped: boolean): boolean {
  if (program === "xargs") return true;
  return piped && INTERPRETERS.test(program) && words.slice(1).every((word) => word.startsWith("-"));
}

/** The pushes read so far, and whether a command before them moved the branch checked out. */
interface PushReading {
  pushes: GitPush[];
  moved: boolean;
}

/**
 * The pushes a command or a shell script makes, line by line (`cd` and `git -C` followed, wrappers skipped, a
 * shell's `-c` script read too); null when a push can't be read plainly (`$(…)`, variables, heredocs, an
 * option git may read otherwise, another program that runs it: `xargs`, `eval`, `sudo sh -c`, `… | sh`; a
 * bare push or `HEAD` after a checkout in the same command): where it goes is unknown.
 */
export function gitPushes(script: string): GitPush[] | null {
  const reading: PushReading = { pushes: [], moved: false };
  return readPushes(script, "", reading) ? reading.pushes : null;
}

/** One command's part in `readPushes`: false when it makes the script unreadable. */
function readCommand(words: string[], piped: boolean, mentioned: boolean, dir: string | null, reading: PushReading) {
  const program = programName(words[0] ?? "");
  const gitAt =
    program === "git" ? 0 : PASS_THROUGH.has(program) ? words.findIndex((word) => programName(word) === "git") : -1;
  if (gitAt >= 0) {
    const push = parsePush(words.slice(gitAt), dir);
    if (push === UNREADABLE) return false;
    if (push === MOVES_HEAD) reading.moved = true;
    else if (push && (push.refs.length > 0 || push.every || push.prune)) {
      if (reading.moved && push.refs.some((ref) => ref.branch === null || ref.branch === "HEAD")) return false;
      reading.pushes.push(push);
    }
    return true;
  }
  if (!mentioned) return true;
  return !(runsText(program, words, piped) || (!printsOnly(program) && mentionsPush(words.join(" "))));
}

/** `gitPushes` for a script that starts in `from`, into `reading` (a shell's `-c` script shares it); false: unreadable. */
function readPushes(script: string, from: string | null, reading: PushReading): boolean {
  let dir = from;
  // The lines its shell runs: a comment line is none, and a line continuation or a newline in quotes isn't an end.
  for (const line of shellLines(script)) {
    const commands = simpleCommands(line);
    // Once a line, not once for each of its commands.
    const mentioned = mentionsPush(line);
    if (!commands) {
      if (mentioned) return false;
      continue;
    }
    for (const { argv, piped } of commands) {
      const words = withoutWrappers(argv);
      const program = programName(words[0] ?? "");
      if (program === "cd") dir = cdTo(dir, words[1]);
      else if (SHELL_NAMES.test(program) && /^-[a-z]*c[a-z]*$/.test(words[1] ?? "") && words[2] !== undefined) {
        if (!readPushes(words[2], dir, reading)) return false;
      } else if (!readCommand(words, piped === true, mentioned, dir, reading)) return false;
    }
  }
  return true;
}
