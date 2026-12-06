import path from "node:path";
import { bashPattern, commandOf, commandParts, partTest } from "../machine-protocol";
import { ASK_IN_CHAT, approvalMessage, SECRET_MESSAGE } from "./messages";
import { commandCall } from "./read-only";
import {
  AGENT_BROWSER_PROFILE,
  AGENT_WORKER_HOMES,
  bareWord,
  ENV_FILES_WITH_VALUES,
  GROK_ACCOUNT_HOMES,
  HOME_ONLY_FOLDERS,
  KEY_FILES,
  KEY_FOLDERS,
  SIGN_IN_FILES,
  SYSTEM_RUNNER_HOME,
  TOKEN_FILES,
} from "./secrets";
import { simpleCommands } from "./shell";
import { ghArgs, programName } from "./words";

/**
 * What a person approves first, by kind, with the words a refusal names it by (ADR 0053 §3, amended
 * 2026-10-30). Never judged and never run alone: Claude Code checks deny before asking, and the runner's
 * prompt tool, its commands and background tasks, and the server refuse a match at once. Pushes aren't
 * here: where one goes depends on the repository, so the computer reads it with git (`gitPushes`).
 */
const DENIED_KINDS: ReadonlyArray<{ what: string; rules: readonly string[] }> = [
  {
    what: "This is a merge",
    rules: ["Bash(git merge)", "Bash(git merge *)", "Bash(git -C * merge *)", "Bash(gh pr merge *)"],
  },
  {
    what: "This is a deploy",
    rules: [
      "Bash(vercel deploy *)",
      "Bash(vercel --prod*)",
      "Bash(vercel * --prod*)",
      "Bash(npx vercel *)",
      "Bash(railway up*)",
      "Bash(railway deploy*)",
      "Bash(npx railway *)",
      "Bash(fly deploy*)",
      "Bash(flyctl deploy*)",
      "Bash(netlify deploy *)",
      "Bash(npx netlify *)",
      "Bash(eas submit *)",
      "Bash(eas update *)",
      "Bash(npx eas *)",
      "Bash(npx eas-cli *)",
      "Bash(kubectl apply *)",
      "Bash(helm install *)",
      "Bash(helm upgrade *)",
      "Bash(terraform apply *)",
    ],
  },
  {
    what: "This is a rollout or a rollback",
    rules: ["Bash(kubectl rollout *)", "Bash(helm rollback *)", "Bash(vercel rollback*)"],
  },
  {
    what: "This removes infrastructure",
    rules: ["Bash(kubectl delete *)", "Bash(helm uninstall *)", "Bash(terraform destroy *)"],
  },
  {
    what: "This publishes a package, an image or a release",
    rules: [
      "Bash(docker push*)",
      "Bash(gh release create*)",
      // Each package manager's own publish; `yarn npm publish` is Yarn 2 and later.
      "Bash(npm publish*)",
      "Bash(pnpm publish*)",
      "Bash(yarn publish*)",
      "Bash(yarn npm publish*)",
      "Bash(bun publish*)",
      "Bash(cargo publish*)",
      "Bash(gem push*)",
      "Bash(twine upload*)",
    ],
  },
  {
    what: "This calls the GitHub API directly, which can merge, delete or change settings",
    rules: ["Bash(gh api *)"],
  },
];

/** The person's GitHub token, printed: refused like any secret, never asked. */
const TOKEN_PRINT_RULES: readonly string[] = [
  "Bash(gh auth token*)",
  "Bash(gh auth status *--show-token*)",
  "Bash(gh auth status *-t*)",
];

/** The deny list as Claude Code reads it (`--settings`): every kind above and the token rules. */
export const MISSION_DENY_RULES: readonly string[] = [
  ...DENIED_KINDS.flatMap((kind) => kind.rules),
  ...TOKEN_PRINT_RULES,
];

/**
 * Every push, for Claude Code's `ask` rules, which outrank allow rules (the owner's own and a project's too): a
 * push reaches our prompt tool, where the computer reads where it goes, also with global options, a path to git,
 * a wrapper or a shell around it (`git --no-pager push`, `/usr/bin/git push`, `env git push`, `sh -c 'git push'`).
 * A command that only mentions one (`grep 'git push'`) asks too, and the prompt tool allows it if it only reads.
 */
export const PUSH_ASK_RULES: readonly string[] = [
  "Bash(git push)",
  "Bash(git push *)",
  "Bash(*git push*)",
  "Bash(*git -* push*)",
];

/** The two rules for a program run with an option: the option first, or after other words. */
const optionRules = (program: string, option: string) => [
  `Bash(${program} ${option}*)`,
  `Bash(${program} * ${option} *)`,
];

/**
 * Code given inline to an interpreter (`node -e`, `python3 -c`, `perl -ne`…):
 * never allowed by a settings rule such as `Bash(node *)`, whatever else a
 * profile allows (Claude Code checks deny rules first). Our own check is
 * `inlineCode`, which also catches the spellings these patterns can't.
 */
export const INLINE_CODE_DENY_RULES: readonly string[] = [
  ...["node", "nodejs", "bun"].flatMap((program) =>
    ["-e", "--eval", "-p", "--print"].flatMap((option) => optionRules(program, option)),
  ),
  ...["python", "python2", "python3"].flatMap((program) => optionRules(program, "-c")),
  ...["ruby", "perl"].flatMap((program) => [...optionRules(program, "-e"), `Bash(${program} -*e *)`]),
  "Bash(perl -E*)",
  "Bash(deno eval*)",
  "Bash(php -r*)",
];

/** Credential stores a shell command may name, for the rules below. */
const SHELL_SECRET_PLACES = [
  ".ssh",
  ".aws",
  ".gnupg",
  ".kube",
  ".azure",
  ".password-store",
  ".config/gh",
  ".config/gcloud",
  ".orbit-runner",
  path.basename(AGENT_WORKER_HOMES),
  path.basename(GROK_ACCOUNT_HOMES),
  SYSTEM_RUNNER_HOME.slice(1),
  ".git-credentials",
  ".netrc",
  ".pgpass",
  "Library/Keychains",
];

/**
 * Credential stores in the person's home (and the system-mode workers' own), named
 * in a shell command: refused by Claude Code itself even where a settings rule
 * allows the command (`Bash(cat *)` in a mission). Our own check is `secretRead`,
 * which covers more.
 */
export const SECRET_BASH_DENY_RULES: readonly string[] = [
  ...SHELL_SECRET_PLACES.flatMap((place) => [`Bash(*~/${place}*)`, `Bash(*/${place}/*)`]),
  ...HOME_ONLY_FOLDERS.map((place) => `Bash(*~/${place}*)`),
  // Named from the agent's own folder too, where its commands run.
  `Bash(*${AGENT_BROWSER_PROFILE}*)`,
];

/**
 * The same secrets for Claude Code's own read tools (Read, and best effort Glob and Grep), from the
 * lists `SECRET_PATH` is built from: in the home folder and anywhere under the turn's folder. Its rules
 * can't say "every `.env.*` but the example", so the env files are the usual names.
 */
export const SECRET_READ_DENY_RULES: readonly string[] = [
  ...KEY_FOLDERS.flatMap((folder) => [`Read(~/${folder}/**)`, `Read(**/${folder}/**)`]),
  ...HOME_ONLY_FOLDERS.map((folder) => `Read(~/${folder}/**)`),
  "Read(~/Library/Keychains/**)",
  ...[...TOKEN_FILES, ...ENV_FILES_WITH_VALUES, ...KEY_FILES, ...SIGN_IN_FILES].flatMap((file) => [
    `Read(~/${file})`,
    `Read(**/${file})`,
  ]),
];

/** Global options of git before its subcommand that take a value (`git -C <dir> push`, `git -c k=v push`). */
export const GIT_GLOBAL_VALUE = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--exec-path",
  "--config-env",
  "--attr-source",
]);
/** The same options glued to their value (`--git-dir=<path>`). */
export const GIT_GLOBAL_GLUED = /^--(git-dir|work-tree|namespace|exec-path|config-env|attr-source)=/;
/** Global options of git that take no value. */
export const GIT_GLOBAL_FLAG =
  /^(--no-pager|-p|--paginate|-P|--bare|--no-replace-objects|--literal-pathspecs|--glob-pathspecs|--noglob-pathspecs|--icase-pathspecs|--no-optional-locks|--no-advice|--no-lazy-fetch)$/;

/** Wrappers that run the next word as the command (`nice -n 5 git push …`, `env -u X git push …`). */
export const WRAPPERS = new Set(["command", "builtin", "nice", "nohup", "time", "env", "caffeinate"]);
/** Wrapper options that take the next word. */
const WRAPPER_VALUE = new Set(["-n", "-u", "-C", "-S", "-P", "-w", "-t"]);
/** A wrapper's option or an environment assignment before the command it runs. */
const WRAPPER_PREFIX = /^-|^[A-Za-z_][A-Za-z0-9_]*=/;

/**
 * The words with their wrappers (and the wrappers' options and env assignments) left out. Read with an index and cut
 * once at the end: cutting after each wrapper made a long run of them (`nice nice …`) quadratic.
 */
export function withoutWrappers(words: string[]): string[] {
  const argv = words.filter(Boolean);
  let start = 0;
  const left = () => argv.length - start;
  while (left() > 1 && WRAPPERS.has(programName(argv[start] as string))) {
    start += 1;
    while (left() > 1 && WRAPPER_PREFIX.test(argv[start] as string))
      start += WRAPPER_VALUE.has(argv[start] as string) && left() > 2 ? 2 : 1;
  }
  return argv.slice(start);
}

/** Where git's subcommand starts, after its global options. */
function gitSubcommandAt(args: readonly string[]): number {
  let at = 0;
  while (at < args.length) {
    const word = args[at] as string;
    if (GIT_GLOBAL_VALUE.has(word)) at += 2;
    else if (GIT_GLOBAL_GLUED.test(word) || GIT_GLOBAL_FLAG.test(word)) at += 1;
    else break;
  }
  return at;
}

/** `refs/heads/<branch>` read as the branch, alone, after a `+` or after a refspec's `:`. */
const asBranch = (word: string) => word.replace(/^(\+?)refs\/heads\//, "$1").replace(/:refs\/heads\//, ":");

/**
 * One command as the deny list reads it: its program by name (not path),
 * wrappers dropped, git's global options and gh's repository options left
 * out, and `refs/heads/<branch>` read as the branch, so `git -c x=y -C /w push
 * origin refs/heads/main` reads `git push origin main` and `gh -R a/b pr merge 1`
 * reads `gh pr merge 1`.
 */
export function normalizedCommand(words: string[]): string {
  const [first = "", ...rest] = withoutWrappers(words);
  const program = programName(first);
  let args = rest;
  if (program === "git") args = rest.slice(gitSubcommandAt(rest)).map(asBranch);
  else if (program === "gh") args = ghArgs(rest);
  return [program, ...args].join(" ");
}

/** The words of each part of a command (quotes dropped), for matching and showing only: never to run anything. */
export function commandWords(command: string): string[][] {
  const commands = simpleCommands(command);
  if (commands) return commands.map((each) => each.argv);
  return commandParts(command).map((part) => part.split(" ").map(bareWord));
}

/** Rules as tests of one part of a command each, built once (all of the deny list's are `Bash(...)` rules). */
const ruleTests = (rules: readonly string[]) => rules.map((rule) => partTest(bashPattern(rule) ?? ""));
const TOKEN_TESTS = ruleTests(TOKEN_PRINT_RULES);
const KIND_TESTS = DENIED_KINDS.map((kind) => ({ what: kind.what, tests: ruleTests(kind.rules) }));

/**
 * Why a call is on the deny list, as the refusal tells the agent (`how`: what it can do to ask a person);
 * null when it isn't. The rules match the command as written and each part normalized
 * (`normalizedCommand`), so options in front can't slip past them. Each is cut into its parts once, not once for each
 * rule: code (`approvalNeeded`) asks here for every program its lines name.
 */
export function deniedMessage(
  toolName: string,
  input: Record<string, unknown> | null | undefined,
  how: string = ASK_IN_CHAT,
): string | null {
  const command = commandCall(toolName, input)?.command;
  if (command === undefined) return null;
  const readings = [command, ...commandWords(command).map(normalizedCommand)];
  const parts = readings.flatMap((reading) => commandParts(commandOf("Bash", { command: reading })));
  const matches = (tests: ReadonlyArray<(part: string) => boolean>) =>
    parts.some((part) => tests.some((test) => test(part)));
  if (matches(TOKEN_TESTS)) return SECRET_MESSAGE;
  const kind = KIND_TESTS.find((each) => matches(each.tests));
  return kind ? approvalMessage(kind.what, how) : null;
}

/** On the deny list: refused at once, never shown to anyone, never judged. */
export const deniedInMissions = (toolName: string, input: Record<string, unknown> | null | undefined) =>
  deniedMessage(toolName, input) !== null;

/** Interpreters, and the option that makes each run code given on its command line. */
const INLINE_CODE: ReadonlyArray<readonly [program: RegExp, codeOption: RegExp]> = [
  [/^(node|nodejs|bun)$/, /^(-e|--eval|-p|--print|-pe|-ep)$|^--(eval|print)=/],
  // `-c` ends a cluster of python's flags (`-Bc`), or carries the code glued (`-cprint(1)`).
  [/^python[\d.]*$/, /^-[a-zA-Z]*c/],
  [/^ruby$/, /^-[a-zA-Z]*e/],
  [/^perl$/, /^-[a-zA-Z0-9]*[eE]/],
  [/^php$/, /^-r/],
];

/** Code given inline to an interpreter (`node -e`, `python3 -c`, `perl -ne`, `deno eval`): never auto-allowed. */
export function inlineCode(argv: readonly string[]): boolean {
  const [first = "", ...args] = withoutWrappers([...argv]);
  const program = programName(first);
  if (program === "deno") return args.find((word) => !word.startsWith("-")) === "eval";
  const codeOption = INLINE_CODE.find(([name]) => name.test(program))?.[1];
  if (!codeOption) return false;
  // Options come before the script: the first plain word is the script, and what follows it is the script's own.
  for (const word of args) {
    if (!word.startsWith("-")) return false;
    if (codeOption.test(word)) return true;
  }
  return false;
}

/** Any part of a shell call runs inline code. */
export const inlineCodeCall = (toolName: string, input: Record<string, unknown> | null | undefined) =>
  commandWords(commandCall(toolName, input)?.command ?? "").some(inlineCode);
