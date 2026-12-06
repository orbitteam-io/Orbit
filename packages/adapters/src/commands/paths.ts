import path from "node:path";

/**
 * The permission profile of a computer turn (ADR 0053 §3). `plan`: reads only
 * (no edits, read-only shell, no web, no fetches). `work`: edits in its folders,
 * and commands by this policy (a person for the rest).
 */
export type CommandProfile = "plan" | "work";

/** Where a computer turn runs and which folders it may write in. */
export interface CommandScope {
  /** Where the task runs (relative paths resolve here). */
  cwd: string;
  /** The mission folder and the task's own folder: writes are allowed inside. */
  folders: string[];
  /** The person's home, for `~`. */
  home?: string;
  /** The runner's own home wherever it is (`ORBIT_RUNNER_HOME`): its accounts, tokens and settings are secrets. */
  runnerHome?: string;
  /**
   * `docker` and `podman` reach the agent's own rootless engine (`DOCKER_HOST` in its runtime dir, ADR 0169 and 0209):
   * a privileged container, its capabilities and its engine's socket reach only the agent's user namespace.
   */
  rootlessContainers?: boolean;
}

/** Scratch folders every system offers, where a command may write as freely as in its own folders. */
export const TEMP_ROOTS = [
  "/tmp",
  "/private/tmp",
  "/var/tmp",
  "/private/var/tmp",
  "/var/folders",
  "/private/var/folders",
];

/** The start of an absolute Windows path: a drive (`C:\…`, `c:/…`) or a network share (`\\host\share\…`). */
const WINDOWS_ROOT = /^([a-z]:[\\/]|\\\\[^\\])/i;

/** A folder the runner may report: absolute on its computer, a POSIX path or a Windows one. */
export const absolutePath = (p: string) => p.startsWith("/") || WINDOWS_ROOT.test(p);

/** The scope belongs to a Windows computer when any of its folders is on a drive or a share (`C:\Users\alya\work`). */
export const onWindows = (scope: CommandScope) =>
  [scope.cwd, ...scope.folders].some((folder) => WINDOWS_ROOT.test(folder));

/** Backslashes as slashes, lower case, and a drive letter written the way Git Bash does (`C:\X` is `/c/x`). */
function gitBashSpelling(p: string): string {
  const slashed = p.replaceAll("\\", "/").toLowerCase();
  return /^[a-z]:/.test(slashed) ? `/${slashed[0]}/${slashed.slice(2)}` : slashed;
}

/**
 * A path on a Windows computer the way Windows compares it, absolute from `cwd`: in one case, `/` for either
 * separator, a drive as Git Bash writes it (`C:\Users\Alya`, `c:/users/alya` and `/c/Users/Alya` are all
 * `/c/users/alya`), a share as `//host/share/…`.
 */
export function windowsPath(cwd: string, p: string): string {
  const given = gitBashSpelling(p);
  const full = given.startsWith("/") ? given : `${gitBashSpelling(cwd)}/${given}`;
  // POSIX normalizing folds a share's leading `//` into one slash, so it is put back in front.
  const share = /^\/\/[^/]/.test(full);
  return `${share ? "/" : ""}${path.posix.normalize(full).replace(/(.)\/$/, "$1")}`;
}

/** `p` made absolute from the scope's folder, as its computer compares paths (`windowsPath` on Windows). */
export const fullPath = (scope: CommandScope, p: string) =>
  onWindows(scope) ? windowsPath(scope.cwd, p) : path.resolve(scope.cwd, p);

/** `p` with `~` read as the scope's home and made absolute; null for another user's home (`~other`). */
export function resolvePath(scope: CommandScope, p: string): string | null {
  const given = onWindows(scope) ? p.replaceAll("\\", "/") : p;
  const home = scope.home ?? "";
  let expanded = given;
  if (given === "~") expanded = home;
  else if (given.startsWith("~/")) expanded = path.join(home, given.slice(2));
  if (expanded.startsWith("~")) return null;
  return fullPath(scope, expanded);
}

/** `p` is `root` or something below it, both absolute as the scope gives them (`/` separates on every computer). */
export const within = (p: string, root: string) => p === root || p.startsWith(root.endsWith("/") ? root : `${root}/`);

/** Inside the mission folder (or the task's own). */
export function insideFolders(scope: CommandScope, p: string) {
  const full = resolvePath(scope, p);
  return full !== null && scope.folders.some((folder) => within(full, fullPath(scope, folder)));
}

/** Inside the scope's folders or a scratch folder. */
export function insideOrTemp(scope: CommandScope, p: string) {
  const full = resolvePath(scope, p);
  return full !== null && (insideFolders(scope, p) || TEMP_ROOTS.some((root) => within(full, root)));
}
