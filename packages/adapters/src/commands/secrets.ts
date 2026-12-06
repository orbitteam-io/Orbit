import path from "node:path";
import { absolutePath, type CommandScope, fullPath, resolvePath, within } from "./paths";

/**
 * System mode: where each agent's worker keeps its own secrets, git credentials and task journal
 * (`<this>/<the agent's user>`). The agent's commands run as that user too, so only these rules keep its
 * model from reading them.
 */
export const AGENT_WORKER_HOMES = "/var/lib/orbit-runner-agents";

/**
 * System mode: Grok Build's account folders (`<this>/<account id>`, 0700, the agent's user's only while lent to it).
 * They sit apart from the other kinds' account folders because Grok's sandbox binds every folder above `GROK_HOME`,
 * and a closed (0711) parent can't be bound: each folder above must be open to the agent's user (0755), so the
 * account ids in it can be listed.
 */
export const GROK_ACCOUNT_HOMES = "/var/lib/orbit-runner-grok";

/**
 * System mode's runner home (`install.sh --system`), and the state of the server's own computer
 * (`orbit-runner host`): every organization's machine token is in it.
 */
export const SYSTEM_RUNNER_HOME = "/var/lib/orbit-runner";

/**
 * The agent browser's profile, in the agent's folder: its Chrome keeps the agent's logins there (cookies that
 * Chrome on Linux encrypts with a key anyone can read, so a copy is a working login elsewhere). Only the runner
 * and that Chrome use it.
 */
export const AGENT_BROWSER_PROFILE = ".orbit/browser";

/** Whether a path (either separator) is an agent browser's profile or inside one, whoever's folder it is in. */
export const inBrowserProfile = (p: string) => /(^|[\\/])\.orbit[\\/]browser([\\/]|$)/i.test(p);

/**
 * Folders secret only in the person's home: the native install (the app, its `.env`, its database). An agent's own
 * folder has a `.orbit` too, with its mission's files, which it reads, and its browser's profile, which it never does.
 */
export const HOME_ONLY_FOLDERS = [".orbit"] as const;

/**
 * Folders that hold keys and tokens wherever they are (the runner's own home and its agents' workers' too): nothing
 * under them is read. The server's checks (`SECRET_PATH`) and Claude Code's own deny rules are built from this one
 * list.
 */
export const KEY_FOLDERS = [
  AGENT_BROWSER_PROFILE,
  ".ssh",
  ".aws",
  ".gnupg",
  ".kube",
  ".docker",
  ".azure",
  ".gcloud",
  ".password-store",
  "Keychains",
  ".orbit-runner",
  path.basename(AGENT_WORKER_HOMES),
  path.basename(GROK_ACCOUNT_HOMES),
  SYSTEM_RUNNER_HOME.slice(1),
  ".config/gh",
  ".config/gcloud",
] as const;

/**
 * Files that hold tokens wherever they are (a project's `.npmrc` or service account too, Claude Code's own sign-in,
 * and next to the server's `.env` the token of the server's own computer).
 */
export const TOKEN_FILES = [
  ".netrc",
  ".npmrc",
  ".pypirc",
  ".git-credentials",
  ".pgpass",
  "credentials",
  "credentials.json",
  ".credentials.json",
  "mcp-token",
  "host-computer-token",
] as const;

/**
 * Sign-ins whose names are too common to refuse everywhere, so they count only where they live: Codex's own, and what
 * an account folder (`accounts/<kind>/<id>`) holds (Codex's sign-in, a coding plan's key, a Claude token root keeps).
 */
export const SIGN_IN_FILES = [
  ".codex/auth.json",
  "accounts/*/*/auth.json",
  "accounts/*/*/provider.json",
  "accounts/*/*/token.json",
] as const;

/** Env files with values in them. Templates such as `.env.example` hold none (`SECRET_PATH` refuses the other `.env.*`). */
export const ENV_FILES_WITH_VALUES = [
  ".env",
  ".env.local",
  ".env.*.local",
  ".env.production",
  ".env.prod",
  ".env.prd",
  ".env.development",
  ".env.dev",
  ".env.staging",
  ".env.stage",
  ".env.preview",
  ".env.test",
  ".env.ci",
  ".env.qa",
  ".env.uat",
  ".env.backup",
  ".env.bak",
  ".env.old",
] as const;

/** Keys and certificates, by name. */
export const KEY_FILES = ["*.pem", "*.key", "id_rsa", "id_ed25519", "id_ecdsa", "id_dsa"] as const;

/** `s` as a regular expression that matches only itself. */
export const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** The system's own secrets by absolute path: password hashes, sudo rules, ssh host keys, a process's environment. */
export const SYSTEM_SECRET_PATTERNS = [
  "^/etc/(shadow|gshadow|sudoers|master\\.passwd)$",
  "^/etc/sudoers\\.d(/|$)",
  "^/etc/ssh/ssh_host_",
  "^/proc/[^/]+/environ$",
  "^/(var/)?run/secrets(/|$)",
] as const;

/** A sign-in file's pattern, where each `*` stands for one path segment. */
export const signInPattern = (file: string) => escapeRegExp(file).replaceAll("\\*", "[^/]+");

const alternatives = (patterns: readonly string[]) => patterns.join("|");

/**
 * Secrets a read never gets: keys, tokens, env files (not `.env.example` and the like, which hold none), the runner's
 * own home. A key file is matched by its last segment (`[^/]*\.pem`), because `.*` would scan from every `/` of a long
 * word to its end.
 */
export const SECRET_PATH = new RegExp(
  alternatives([
    `(^|/)(${alternatives(KEY_FOLDERS.map(escapeRegExp))})(/|$)`,
    `^~/(${alternatives(HOME_ONLY_FOLDERS.map(escapeRegExp))})(/|$)`,
    `(^|/)(${alternatives(TOKEN_FILES.map(escapeRegExp))}|\\.env(\\.(?!(example|sample|template|dist|defaults)$)[\\w.-]+)?|id_[a-z0-9]+(\\.pub)?|[^/]*\\.pem|[^/]*\\.key)$`,
    `(^|/)(${alternatives(SIGN_IN_FILES.map(signInPattern))})$`,
    ...SYSTEM_SECRET_PATTERNS,
  ]),
  "i",
);

/** Whether a path, as written or relative to a folder, is one of those. */
export const isSecretRead = (p: string) => SECRET_PATH.test(p);

/**
 * Whether `p`, read in the scope, is a secret: as written, once resolved, inside the person's own `.orbit`, inside the
 * runner's home, or somewhere it can't be resolved at all (another user's `~`).
 */
export function secretPath(scope: CommandScope, p: string): boolean {
  const full = resolvePath(scope, p);
  if (full === null || SECRET_PATH.test(full) || SECRET_PATH.test(p)) return true;
  const home = scope.home;
  if (home !== undefined && HOME_ONLY_FOLDERS.some((folder) => within(full, fullPath(scope, path.join(home, folder)))))
    return true;
  return scope.runnerHome !== undefined && within(full, fullPath(scope, scope.runnerHome));
}

/**
 * A command that names the variables pointing at an account's sign-in, or holding a plan's key or a Claude token
 * (PowerShell's `$env:…` and cmd's `%…%` too, in any case as Windows reads them).
 */
export const SECRET_VARIABLE =
  /(\$\{?|\$env:|%)(CLAUDE_CONFIG_DIR|CODEX_HOME|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_API_KEY|CLAUDE_CODE_OAUTH_TOKEN)\b/i;

/** Marks that close a quote or a substitution, trimmed from a word's end. */
const CLOSING_MARKS = ")'\"`};";

/**
 * A word of a line that can't be parsed plainly, without the quotes and substitution marks around it (`$(cat`, `x)`).
 * The closing marks are trimmed in a loop: a `+$` pattern over a long run of quotes backtracks quadratically.
 */
export function bareWord(word: string): string {
  let end = word.length;
  while (end > 0 && CLOSING_MARKS.includes(word.charAt(end - 1))) end -= 1;
  return word.slice(0, end).replace(/^[$('"`{]+/, "");
}

/** Names a wildcard may stand for in a secret's path (`~/.s?h`, `id_*`, `.env*`): the secret folders' and files' own. */
const SECRET_NAMES = [
  ...new Set([
    ...KEY_FOLDERS.map((folder) => folder.split("/").pop() as string),
    ...TOKEN_FILES,
    ...KEY_FILES.map((file) => file.replaceAll("*", "x")),
    ".env",
    "auth.json",
  ]),
];

/** A pattern that matches nothing. */
const NOTHING = /(?!)/;

/**
 * One path segment's wildcards as a pattern; like the shell's, `*` and `?` don't match a leading dot. A set with a
 * reversed range (`[n-1]`, common in inline scripts) is no valid pattern, and like the shell's it matches nothing.
 */
function wildcardPattern(segment: string): RegExp {
  const body = segment.replace(
    /\[(!?)([^\][]*)\]|[*?]|[^*?[]+|\[/g,
    (piece: string, not: string | undefined, set: string | undefined) => {
      if (piece === "*") return "[^/]*";
      if (piece === "?") return "[^/]";
      if (set !== undefined) return `[${not ? "^" : ""}${set.replace(/[\\\]^]/g, "\\$&")}]`;
      return escapeRegExp(piece);
    },
  );
  try {
    return new RegExp(`^${segment.startsWith(".") ? "" : "(?!\\.)"}${body}$`);
  } catch {
    return NOTHING;
  }
}

const WILDCARD = /[*?[]/;

/**
 * The paths a word may name, for the secret checks: as written, with Windows' backslashes as slashes, and with each
 * wildcard segment replaced by the secret names it matches with at least half of their letters its own (`.s?h`,
 * `id_*`, `.env*`; `*`, `.*` and `*.json` stay ordinary globs).
 */
export function pathsOf(word: string): string[] {
  const spellings = word.includes("\\") ? [word, word.replaceAll("\\", "/")] : [word];
  return spellings.flatMap((spelling) => {
    if (!WILDCARD.test(spelling)) return [spelling];
    let expansions = [""];
    spelling.split("/").forEach((segment, index) => {
      const ownLetters = WILDCARD.test(segment) ? segment.replace(/\[[^\][]*\]|[*?]/g, "").length : 0;
      const names =
        ownLetters >= 2
          ? SECRET_NAMES.filter((name) => ownLetters * 2 >= name.length && wildcardPattern(segment).test(name))
          : [];
      const choices = names.length > 0 ? names : [segment];
      // Capped: a word with many wildcard segments would otherwise multiply its spellings.
      expansions = expansions
        .flatMap((prefix) => choices.map((choice) => (index === 0 ? choice : `${prefix}/${choice}`)))
        .slice(0, 64);
    });
    return [spelling, ...expansions];
  });
}

/**
 * A path or pattern names a secret: tested as written, and, when a scope is given and the path can leave the folder it
 * runs in (absolute, from `~`, or with `..`), resolved in it.
 */
export const namesSecret = (p: string, scope?: CommandScope) =>
  pathsOf(p).some(
    (spelling) =>
      SECRET_PATH.test(spelling) ||
      (scope !== undefined &&
        (absolutePath(spelling) || spelling.startsWith("~") || spelling.includes("..")) &&
        secretPath(scope, spelling)),
  );
