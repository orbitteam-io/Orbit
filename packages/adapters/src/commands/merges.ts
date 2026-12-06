import path from "node:path";
import { shellWords, simpleCommands } from "./shell";

/** A merge the computer may run without a person (`loneMerge`). `dir`: where it runs, from the command's folder. */
export interface LoneMerge {
  dir: string;
  /** `owner/name` as the command names it; null: the folder's remotes say. */
  repo: string | null;
  /** `gh pr merge`'s pull request. */
  pr: number | null;
  /** `git merge`'s branch. */
  ref: string | null;
}

/** What a merge the agent may do on its own touched, for its receipt: `pr` for a pull request, else `ref`. */
export type MergeDone = Pick<LoneMerge, "pr" | "ref"> & { repo: string };

/** A GitHub `owner/name`. */
const OWNER_AND_NAME = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
/** Our git proxy's address ends in the repository it serves, after the organization's and the connection's ids. */
const PROXIED_REPO = /\/api\/git\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/(.+)$/i;

/**
 * `owner/name` of a GitHub repository as a command or a remote writes it (`owner/name`, a github.com URL or its ssh
 * form, our git proxy's URL), or null for anything else, another host included.
 */
export function githubRepo(value: string): string | null {
  const trimmed = value.trim();
  const named = PROXIED_REPO.exec(trimmed)?.[1] ?? trimmed;
  const repo = named
    .replace(/^(https:\/\/|ssh:\/\/git@|git@)?github\.com[/:]/i, "")
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "");
  return OWNER_AND_NAME.test(repo) ? repo : null;
}

/** What `loneMerge` lets through of gh's options (with a value, and without one), and of git's. */
const GH_MERGE_WITH_VALUE = new Set(["--subject", "-t", "--body", "-b", "--match-head-commit"]);
const GH_MERGE_FLAGS = new Set(["--squash", "-s", "--merge", "-m", "--rebase", "-r"]);
const GIT_MERGE_WITH_VALUE = new Set(["-m", "--message"]);
const GIT_MERGE_FLAGS = new Set(["--no-ff", "--ff", "--ff-only", "--squash", "--no-edit"]);

const REPO_GLUED = /^--repo=(.*)$|^-R(.+)$/;

/**
 * The plain words among these options, read as the program does (an option's value is its value, whatever it looks
 * like), or null at any other option. `repos`: where gh's `-R` values go; without it `-R` is one of those others.
 */
function plainWords(
  args: readonly string[],
  flags: ReadonlySet<string>,
  withValue: ReadonlySet<string>,
  repos?: string[],
): string[] | null {
  const plain: string[] = [];
  for (let at = 0; at < args.length; at++) {
    const word = args[at] as string;
    if (repos && (word === "-R" || word === "--repo")) {
      at += 1;
      repos.push(args[at] ?? "");
      continue;
    }
    const glued = repos ? REPO_GLUED.exec(word) : null;
    if (repos && glued) repos.push(glued[1] ?? glued[2] ?? "");
    else if (withValue.has(word)) at += 1;
    else if (!word.startsWith("-")) plain.push(word);
    else if (!flags.has(word) && !withValue.has(word.split("=")[0] as string)) return null;
  }
  return plain;
}

/** `to` from the folder `dir`. */
const from = (dir: string, to: string) => (path.isAbsolute(to) ? to : path.join(dir, to));

const PULL_REQUEST_URL = /^(https:\/\/github\.com\/[^/]+\/[^/]+)\/pull\/(\d+)\/?$/;

/** `gh pr merge <number or URL> [-R owner/name]`: its repository (null when the folder says) and pull request. */
function ghMerge(args: readonly string[]): Pick<LoneMerge, "repo" | "pr"> | null {
  const repos: string[] = [];
  const words = plainWords(args, GH_MERGE_FLAGS, GH_MERGE_WITH_VALUE, repos);
  if (words?.length !== 3 || words[0] !== "pr" || words[1] !== "merge" || repos.length > 1) return null;
  const target = words[2] as string;
  const url = PULL_REQUEST_URL.exec(target);
  const number = url?.[2] ?? /^\d+$/.exec(target)?.[0];
  if (!number) return null;
  const named = [...repos, ...(url?.[1] ? [url[1]] : [])].map(githubRepo);
  if (named.includes(null)) return null;
  // gh follows the URL; a `-R` that names another repository leaves which one unknown.
  const [first, second] = named;
  if (second && first?.toLowerCase() !== second.toLowerCase()) return null;
  return { repo: first ?? null, pr: Number(number) };
}

/** `git [-C dir] merge <branch>`: where it runs and the branch. */
function gitMerge(args: readonly string[]): { dir: string; ref: string } | null {
  const dir = args[0] === "-C" ? (args[1] ?? "") : null;
  const words = plainWords(dir === null ? args : args.slice(2), GIT_MERGE_FLAGS, GIT_MERGE_WITH_VALUE);
  if (words?.length !== 2 || words[0] !== "merge" || dir === "") return null;
  return { dir: dir ?? ".", ref: words[1] as string };
}

/** A backslash before a newline that no other backslash escapes: a line continuation. */
const CONTINUES_LINE = /(?:^|[^\\])(?:\\\\)*\\\n/;
/** The `set` lines a merge script may start with. */
const SET_LINE = /^set( -[eux]+| -[eux]*o pipefail)+$/;

/**
 * A command or shell script that is one merge and nothing else, the shape the computer may run on its own for a
 * repository the agent was allowed (`mergeRepos`): `gh pr merge <number or URL> [-R owner/name]` or `git merge
 * <branch>` with only the options above, after at most `set -e` lines and a `cd` joined by `&&` (a `cd` that fails
 * must stop the merge). Anything else, or anything this can't follow, is null and waits for a person: `--admin`,
 * `--delete-branch` (agents don't delete branches), `--auto` (nothing merged yet to report), a path to the program,
 * a wrapper, a pipe, a redirection, two merges (one exit code can't say which ran), a word over several lines or
 * opening with `#`, a comment after a command, a line continuation (the words here are the shell's only without
 * those: dropping a comment line can move a closing quote or end a line a continuation goes on, and the shell drops
 * `#5 -R a/b`, so that `gh pr merge --squash #5 -R a/b` merges the folder's own branch).
 */
export function loneMerge(text: string): LoneMerge | null {
  if (CONTINUES_LINE.test(text)) return null;
  const script = text
    .split("\n")
    .filter((line) => line.trim() && !line.trim().startsWith("#"))
    .join("\n");
  const seen: { comment?: boolean } = {};
  const words = shellWords(script, seen);
  const commands = simpleCommands(script);
  const merge = commands?.at(-1);
  if (!words || seen.comment || !commands || !merge) return null;
  if (commands.some((each) => each.piped || each.writes.length > 0 || each.reads.length > 0)) return null;
  if (commands.some((each) => each.argv.some((word) => word.includes("\n") || word.startsWith("#")))) return null;
  const lists = words.filter((word) => word.op === "list").map((word) => word.text);
  if (lists.includes("||")) return null;
  let dir = ".";
  for (const { argv } of commands.slice(0, -1)) {
    const cdTo = argv[0] === "cd" && argv.length === 2 ? (argv[1] as string) : null;
    if (cdTo !== null && !/^[~-]/.test(cdTo)) dir = from(dir, cdTo);
    else if (!SET_LINE.test(argv.join(" "))) return null;
  }
  // After a `cd`, only `&&` may join the lines: with `;` a failed `cd` would merge in the folder it started in.
  if (dir !== "." && lists.some((list) => list !== "&&")) return null;
  const [program, ...args] = merge.argv;
  if (program === "gh") {
    const pr = ghMerge(args);
    return pr && { dir, ref: null, ...pr };
  }
  const branch = program === "git" ? gitMerge(args) : null;
  return branch && { repo: null, pr: null, ref: branch.ref, dir: from(dir, branch.dir) };
}
