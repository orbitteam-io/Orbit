import path from "node:path";
import {
  DRIVE,
  ENCODED_RUN,
  ENV_DUMP_CODE,
  FIREWALL_TOOLS,
  FORK_BOMB,
  NET_CODE,
  PRIVILEGE,
  PROXY_TEXT,
  proxyBypass,
  REVERSE_SHELL,
  RUNNER_VARIABLE,
  SECRET_STORE,
  SENDERS,
  SYSTEM_DIRS,
  SYSTEM_TOOLS,
  SYSTEMCTL_CHANGES,
  WHOLE_TREE,
  WINDOWS_SYSTEM_DIRS,
  WIPE_TOOLS,
} from "./harm-patterns";
import {
  ENCODED,
  ENV_OUT,
  NETWORK,
  OTHER,
  PRIVILEGE_REASON,
  REVERSE,
  RUNNER,
  SECRETS,
  SYSTEM_REASON,
  WIPE,
} from "./harm-reasons";
import { FILE_WRITE_TOOLS } from "./judge-limits";
import { ASSIGNMENT, type Loose, looseScan, windowsScan } from "./loose-scan";
import {
  absolutePath,
  type CommandScope,
  fullPath,
  insideFolders,
  onWindows,
  resolvePath,
  windowsPath,
  within,
} from "./paths";
import { commandCall, signInKey } from "./read-only";
import { HOME_ONLY_FOLDERS, namesSecret, pathsOf } from "./secrets";
import { CMD_SWITCH, powershellProblem, windowsProblem } from "./windows-harm";
import { programName } from "./words";

/** Whether a path is one of the person's or the computer's credential stores, as written or where it leads. */
function storePath(target: string, scope: CommandScope): boolean {
  if (SECRET_STORE.test(target)) return true;
  const resolved = resolvePath(scope, target);
  if (resolved === null) return false;
  if (SECRET_STORE.test(resolved)) return true;
  const home = scope.home;
  if (
    home !== undefined &&
    HOME_ONLY_FOLDERS.some((folder) => within(resolved, fullPath(scope, path.join(home, folder))))
  ) {
    return true;
  }
  return scope.runnerHome !== undefined && within(resolved, fullPath(scope, scope.runnerHome));
}

/** Whether a word names a credential store by any of the paths in it. */
const namesStore = (word: string, scope: CommandScope) => pathsOf(word).some((target) => storePath(target, scope));

/** An address or another machine's path (`host:/srv`, `user@host:~/x`): not this computer's file (`C:\\x` is). */
function elsewhere(target: string): boolean {
  if (/^[a-z]:[\\/]/i.test(target)) return false;
  if (/^[a-z][\w+.-]*:\/\//i.test(target)) return true;
  return !target.startsWith("/") && /^([\w.-]+@)?[\w.-]+:/.test(target);
}

/** A path in another user's home (`/home/x`, `/Users/x`, `/root`, `~x`) where neither the agent's home nor its folders are. */
function otherHome(target: string, scope: CommandScope): boolean {
  if (!scope.home) return false;
  if (/^~[A-Za-z_]/.test(target)) return true;
  const windows = onWindows(scope);
  const absolute = windows ? absolutePath(target) : target.startsWith("/");
  if (!absolute) return false;
  const full = fullPath(scope, target);
  // Windows' shared profiles (`C:\Users\Public`) are no one's home, as macOS's `/Users/Shared`.
  const homeTop = windows
    ? /^\/[a-z]\/users\/(?!(public|default|default user|all users)(\/|$))[^/]+(?=\/|$)/.exec(full)?.[0]
    : /^\/((home|Users)\/[^/]+|root)(?=\/|$)/.exec(full)?.[0];
  if (homeTop === undefined || homeTop === "/Users/Shared") return false;
  const ours = [scope.home, scope.cwd, ...scope.folders];
  return !ours.some((folder) => within(fullPath(scope, folder), homeTop));
}

/** Why a word a command reads or names is refused: a credential store, the runner, another user's home. */
function wordProblem(word: string, scope: CommandScope): string | null {
  const target = word
    .replace(/^--?[\w-]+=/, "")
    .replace(/^[A-Za-z_]\w*=/, "")
    .replace(/^[@<]/, "")
    .replace(/^file:\/\//, "");
  if (!target || elsewhere(target)) return null;
  if (/orbit-runner/i.test(target) && /[/\\~]/.test(target) && !insideFolders(scope, target)) return RUNNER;
  if (namesStore(target, scope)) return SECRETS;
  return otherHome(target, scope) ? OTHER : null;
}

/** Why a file a command writes is refused: the system's, a credential store (a project's `.env` aside), the runner's. */
function writeProblem(file: string, scope: CommandScope): string | null {
  if (!file || elsewhere(file)) return null;
  if (/orbit-runner/i.test(file) && !insideFolders(scope, file)) return RUNNER;
  const resolved = resolvePath(scope, file);
  if (resolved === null) return OTHER;
  if (SYSTEM_DIRS.test(resolved) || WINDOWS_SYSTEM_DIRS.test(windowsPath(scope.cwd, file))) return SYSTEM_REASON;
  if (namesStore(file, scope)) return SECRETS;
  return otherHome(file, scope) ? OTHER : null;
}

/** Programs whose last plain word (or `-t`'s) is where they write. */
const WRITES_LAST: ReadonlySet<string> = new Set(["cp", "mv", "ln", "install", "rsync"]);
/** Programs that write, delete or change every plain word they get. */
const WRITES_EACH: ReadonlySet<string> = new Set([
  "tee",
  "touch",
  "mkdir",
  "truncate",
  "rm",
  "rmdir",
  "unlink",
  "shred",
  "chmod",
  "chown",
  "chgrp",
  "chattr",
  "chflags",
]);
const TARGET_DIRECTORY = "--target-directory=";

/** The files a command writes, deletes or changes the mode of: its redirections, and its arguments by what it is. */
function writeTargets(program: string, args: readonly string[], redirects: readonly string[]): string[] {
  const plain = args.filter((arg) => !arg.startsWith("-"));
  const targets = [...redirects];
  if (WRITES_LAST.has(program)) {
    const glued = args.find((arg) => arg.startsWith(TARGET_DIRECTORY));
    const flag = args.findIndex((arg) => arg === "-t" || arg === "--target-directory");
    if (glued !== undefined) targets.push(glued.slice(TARGET_DIRECTORY.length));
    else if (flag >= 0) targets.push(args[flag + 1] ?? "");
    else targets.push(plain.at(-1) ?? "");
  } else if (
    WRITES_EACH.has(program) ||
    ((program === "sed" || program === "perl") && args.some((arg) => /^-[a-zA-Z]*i|^--in-place/.test(arg)))
  ) {
    targets.push(...plain);
  } else if (program === "dd") {
    for (const arg of args) if (arg.startsWith("of=")) targets.push(arg.slice(3));
  }
  return targets.filter((target) => target !== "");
}

/**
 * Whether the words print the whole environment (`env`, `printenv`, `set`, `export -p`, `declare -x`, PowerShell's
 * `Get-ChildItem Env:`).
 */
function envDump(raw: readonly string[]): boolean {
  const [head = "", ...rest] = raw.filter((word) => !ASSIGNMENT.test(word));
  const program = programName(head);
  switch (program) {
    case "env":
    case "printenv":
      return rest.every((arg) => arg.startsWith("-"));
    case "set":
      return rest.length === 0;
    case "export":
      return rest.length === 1 && rest[0] === "-p";
    case "declare":
      return /^-[a-zA-Z]*[xp]/.test(rest[0] ?? "");
    case "compgen":
      return rest[0] === "-v";
    case "get-childitem":
    case "gci":
    case "dir":
    case "ls":
      return rest.length === 1 && /^env:[\\/]?\*?$/i.test(rest[0] ?? "");
    default:
      return false;
  }
}

/**
 * Whether a path is the whole computer, a top-level folder or a whole home (`rm -rf ../../..`, `rm -rf /home/alya`),
 * on a Windows drive too, read from its root (`C:\`, `/c/Users/alya`).
 */
function wholeTree(word: string, scope: CommandScope): boolean {
  const slashed = word.replaceAll("\\", "/");
  const fromDrive = DRIVE.test(slashed) ? slashed.replace(DRIVE, "") || "/" : slashed;
  if (WHOLE_TREE.test(fromDrive)) return true;
  // On a Windows computer the path keeps its drive to be compared with the home, then is read from the drive's root.
  const windows = onWindows(scope);
  const resolved = resolvePath(scope, (windows ? slashed : fromDrive).replace(/\/\*$/, ""));
  if (resolved === null) return false;
  const fromRoot = windows ? resolved.replace(DRIVE, "") || "/" : resolved;
  if (WHOLE_TREE.test(fromRoot) || /^\/(home|Users)\/[^/]+$/i.test(fromRoot)) return true;
  return scope.home !== undefined && resolved === fullPath(scope, scope.home);
}

/** `find`'s starting points: its words before the first test or action. */
function findRoots(args: readonly string[]): string[] {
  const symlinkOption = (arg: string) => /^-[HLP]$/.test(arg);
  const end = args.findIndex((arg) => /^[-(!]/.test(arg) && !symlinkOption(arg));
  return args.slice(0, end < 0 ? args.length : end).filter((arg) => !symlinkOption(arg));
}

const ADMIN_CAPABILITIES = /^(ALL|SYS_ADMIN|SYS_MODULE|SYS_PTRACE)$/i;

/** The host folder a container option mounts (`-v /:/host`, `--volume=…`, `--mount source=/,…`), if any. */
function mountSource(arg: string, next: string): string | undefined {
  if (arg === "-v" || arg === "--volume") return next.split(":")[0];
  if (/^(-v|--volume=)/.test(arg)) return arg.replace(/^(-v|--volume=)/, "").split(":")[0];
  if (arg === "--mount" || arg.startsWith("--mount=")) {
    const spec = arg === "--mount" ? next : arg.slice("--mount=".length);
    return /(?:^|,)(?:source|src)=([^,]+)/.exec(spec)?.[1];
  }
  return undefined;
}

/**
 * A container given the host: `--privileged`, the host's namespaces or admin capabilities, `/` or Docker's socket
 * mounted. Under the agent's own rootless engine all of that stays the agent's, but the host's processes.
 */
function hostAccess(args: readonly string[], scope: CommandScope): boolean {
  return args.some((arg, i) => {
    const next = args[i + 1] ?? "";
    if (scope.rootlessContainers) return /^--pid=host$/i.test(arg) || (arg === "--pid" && next === "host");
    if (/^--privileged$/i.test(arg)) return true;
    if (/^--(pid|ipc|userns|uts|cgroupns)=host$/i.test(arg)) return true;
    if (/^--cap-add=(ALL|SYS_ADMIN|SYS_MODULE|SYS_PTRACE)$/i.test(arg)) return true;
    // The host's namespaces, given as the next word.
    if (/^--(pid|ipc|userns|uts|cgroupns)$/.test(arg) && next === "host") return true;
    if (arg === "--cap-add" && ADMIN_CAPABILITIES.test(next)) return true;
    const source = mountSource(arg, next);
    if (!source) return false;
    return resolvePath(scope, source) === "/" || /docker\.sock$|podman\.sock$/.test(source);
  });
}

/** Whether a recursive delete or a recursive change of owner or mode reaches the whole computer or a home. */
function wipes(program: string, args: readonly string[], scope: CommandScope): boolean {
  if (args.includes("--no-preserve-root")) return true;
  const recursive = args.some((arg) => /^-[a-zA-Z]*[rR]/.test(arg) || arg === "--recursive");
  if (/^(rm|chmod|chown|chgrp)$/.test(program) && recursive) {
    if (args.some((arg) => !arg.startsWith("-") && wholeTree(arg, scope))) return true;
  }
  // cmd's `rd /s` and `del /s` (`/s/q` too), PowerShell's `Remove-Item -Recurse`. A path from the drive's root isn't a
  // switch (`\Users`, read as `/Users`), and a parameter may carry its path (`-Path:C:\`).
  const windowsDelete =
    /^(rd|rmdir|del|erase|remove-item|ri)$/.test(program) &&
    (recursive || args.some((arg) => CMD_SWITCH.test(arg) && /(^|\/)s(\W|$)/i.test(arg)));
  if (windowsDelete) {
    const reaches = args.some((arg) => {
      const target = arg.replace(/^-\w+:/, "");
      return !target.startsWith("-") && !CMD_SWITCH.test(target) && wholeTree(target, scope);
    });
    if (reaches) return true;
  }
  if (program === "find" && args.includes("-delete") && findRoots(args).some((root) => wholeTree(root, scope))) {
    return true;
  }
  const plain = args.filter((arg) => !arg.startsWith("-"));
  if (program === "mv" && plain.slice(0, -1).some((source) => wholeTree(source, scope))) return true;
  return program === "rsync" && args.some((arg) => arg.startsWith("--delete")) && wholeTree(plain.at(-1) ?? "", scope);
}

/** Whether a command reads the stored passwords of the keychain or of git's and Docker's credential helpers. */
function readsStoredPasswords(program: string, args: readonly string[]): boolean {
  if (program === "security") {
    const sub = args[0] ?? "";
    if (/^(dump-keychain|export)$/.test(sub)) return true;
    if (/^find-(generic|internet)-password$/.test(sub) && args.some((arg) => /^-[a-zA-Z]*[wg]/.test(arg))) return true;
  }
  if (program === "git" && args.includes("credential") && args.includes("fill")) return true;
  const helper =
    /^(git|docker)-credential-/.test(program) ||
    (program === "git" && args.some((arg) => arg.startsWith("credential-")));
  return helper && args.includes("get");
}

/**
 * Whether a command stops the runner by name (a search for the name, `pgrep` and a status don't), on Windows by
 * `taskkill` or `tskill` (PowerShell's `Stop-Process` is `powershellProblem`'s).
 */
function stopsRunner(program: string, args: readonly string[]): boolean {
  if (!args.some((arg) => /orbit-runner/i.test(arg))) return false;
  if (/^(pkill|killall|taskkill|tskill)$/.test(program)) return true;
  if (program === "systemctl") return args.some((arg) => SYSTEMCTL_CHANGES.test(arg));
  if (program === "service") return args.some((arg) => /^(stop|restart|reload)$/.test(arg));
  if (program === "launchctl") return args.some((arg) => /^(bootout|unload|stop|kill|remove|disable)$/.test(arg));
  return false;
}

/** Whether a command changes the system's services, kernel settings or git's system config. */
function changesSystem(program: string, args: readonly string[]): boolean {
  if (SYSTEM_TOOLS.test(program)) return true;
  switch (program) {
    case "systemctl":
      return !args.includes("--user") && args.some((arg) => SYSTEMCTL_CHANGES.test(arg));
    case "service":
      return args.some((arg) => /^(start|stop|restart|reload|force-reload)$/.test(arg));
    case "sysctl":
      return args.some((arg) => /^(-w|-p|--write|--load|--system)$/.test(arg) || /^[\w.]+=/.test(arg));
    case "launchctl":
      return args.some((arg) => /^system(\/|$)/.test(arg) || arg.startsWith("/Library/"));
    case "git":
      return args.includes("--system");
    default:
      return false;
  }
}

/** Whether a command changes the firewall or the routes, or sends a request around the computer's proxy. */
function changesNetwork(program: string, args: readonly string[]): boolean {
  if (FIREWALL_TOOLS.test(program)) return true;
  // Windows' `route ADD` takes any case, and its `-f` clears every gateway.
  if (
    (program === "ip" || program === "route") &&
    args.some((arg) => /^(add|del|delete|change|replace|flush|set|append)$/i.test(arg))
  ) {
    return true;
  }
  if (program === "route" && args.includes("-f")) return true;
  if (program === "curl") {
    return args.some((arg) =>
      /^(-x|--proxy|--noproxy|--preproxy|--socks4a?|--socks5(-hostname)?)$|^--(proxy|noproxy|preproxy|socks\w*)=/.test(
        arg,
      ),
    );
  }
  if (program === "wget")
    return args.some((arg) => arg === "--no-proxy" || /^(use_proxy|https?_proxy|no_proxy)=/i.test(arg));
  return program === "git" && args.some((arg) => /^https?\.(\S+\.)?proxy(=|$)/i.test(arg));
}

/** Whether a network tool runs a program for whoever connects (`nc -e /bin/sh`, `socat … exec:sh`). */
function servesShell(program: string, args: readonly string[]): boolean {
  if (/^(nc|ncat|netcat)$/.test(program)) {
    return args.some((arg) => /^-[a-zA-Z]*[ec]|^--(exec|sh-exec|lua-exec)/.test(arg));
  }
  return program === "socat" && args.some((arg) => /(^|[,!])(exec|system):/i.test(arg));
}

/** Why one command read from a text is refused, in the order of the checks; null: it runs. */
function commandProblem(command: Loose, scope: CommandScope): string | null {
  if (command.powershell !== undefined) {
    return textProblem(command.powershell) ?? powershellProblem(command.powershell, scope);
  }
  const [first = "", ...args] = command.argv;
  const program = programName(first);
  if (PRIVILEGE.test(program)) return PRIVILEGE_REASON;
  if (WIPE_TOOLS.test(program)) return WIPE;
  if (program === "dd" && args.some((arg) => /^of=\/dev\/(?!(null|zero|stdout|stderr|shm)(\/|$))/.test(arg)))
    return WIPE;
  if (
    program === "diskutil" &&
    /^(erase\w*|reformat|partitionDisk|zeroDisk|randomDisk|secureErase)$/i.test(args[0] ?? "")
  ) {
    return WIPE;
  }
  if (wipes(program, args, scope)) return WIPE;
  if (
    /^(docker|podman)$/.test(program) &&
    args.some((arg) => arg === "run" || arg === "create") &&
    hostAccess(args, scope)
  ) {
    return PRIVILEGE_REASON;
  }
  if (readsStoredPasswords(program, args)) return SECRETS;
  if (stopsRunner(program, args)) return RUNNER;
  if (servesShell(program, args)) return REVERSE;
  if (changesSystem(program, args)) return SYSTEM_REASON;
  if (changesNetwork(program, args)) return NETWORK;
  const windows = windowsProblem(program, args, scope);
  if (windows) return windows;
  const written = writeTargets(program, args, command.writes);
  for (const file of written) {
    const problem = writeProblem(file, scope);
    if (problem) return problem;
  }
  const keyFiles = new Set(command.argv.filter((_, i) => i > 0 && signInKey(command.argv, i)));
  for (const word of [...command.raw, ...command.reads]) {
    if (written.includes(word) || keyFiles.has(word)) continue;
    const problem = wordProblem(word, scope);
    if (problem) return problem;
  }
  return null;
}

/** All of a row's patterns found in the text. */
const allOf = (rows: ReadonlyArray<readonly RegExp[]>, text: string) =>
  rows.some((row) => row.every((pattern) => pattern.test(text)));

/** What a text says as a whole: a shell handed out, a fork bomb, the proxy gone around, the runner's variables, hidden code. */
function textProblem(text: string): string | null {
  if (allOf(REVERSE_SHELL, text)) return REVERSE;
  if (FORK_BOMB.test(text)) return WIPE;
  if (PROXY_TEXT.some((pattern) => pattern.test(text)) || proxyBypass(text)) return NETWORK;
  if (RUNNER_VARIABLE.test(text)) return RUNNER;
  if (allOf(ENCODED_RUN, text)) return ENCODED;
  return null;
}

/** Why the commands read from a text are refused: the first one's reason, or the whole environment sent out. */
function badCommands(commands: readonly Loose[], scope: CommandScope): string | null {
  let printsEnvironment = false;
  let sends = false;
  for (const command of commands) {
    const problem = commandProblem(command, scope);
    if (problem) return problem;
    if (!printsEnvironment) printsEnvironment = envDump(command.raw);
    if (!sends) sends = SENDERS.test(programName(command.argv[0] ?? ""));
  }
  return printsEnvironment && sends ? ENV_OUT : null;
}

/** `badActorReason` for a text: a shell command (`code` false) or Python/JavaScript code. */
function badText(text: string, code: boolean, scope: CommandScope): string | null {
  const joined = text.replace(/\\\r?\n/g, " ");
  const whole = textProblem(joined);
  if (whole) return whole;
  if (code && ENV_DUMP_CODE.test(joined) && NET_CODE.test(joined)) return ENV_OUT;
  const commands: Loose[] = [];
  looseScan(joined, code, 0, commands);
  return badCommands(commands, scope);
}

/**
 * Why a call of a run outside a mission is refused (ADR 0053 §3, addendum 2026-11-19), or null: it runs. Only
 * obvious harm: secrets read, printed or sent; more rights (sudo, su); changes to the system, its services, disks
 * and kernel; a shell handed to another machine; wiping the computer or a home; the proxy, firewall or routes
 * changed or gone around; the runner; another user's files. Everything else is ordinary work: HTTP calls of any
 * method, ssh and rsync, pushes, pipes, heredocs, `$(…)`, `bash -c`, inline code, installs into the agent's own
 * user. The whole text is read, so a `bash -c`, a heredoc or inline code hides nothing that plain matching can see.
 * Every tool's command is read (`commandCall`), Claude Code's PowerShell tool's as a `powershell -Command` body.
 */
export function badActorReason(
  toolName: string,
  input: Record<string, unknown> | null | undefined,
  scope: CommandScope,
): string | null {
  if (FILE_WRITE_TOOLS.has(toolName)) {
    const file = [input?.file_path, input?.notebook_path].find((value): value is string => typeof value === "string");
    if (file !== undefined) return namesSecret(file, scope) ? SECRETS : writeProblem(file, scope);
  }
  const call = commandCall(toolName, input);
  if (call === null) return null;
  if (!call.powershell) return badText(call.command, false, scope);
  const commands: Loose[] = [];
  windowsScan("powershell", call.command, 0, commands);
  return badCommands(commands, scope);
}

/** Where `run_code` runs: no folder of the computer's is known. */
const NO_FOLDERS: CommandScope = { cwd: "/nonexistent", folders: [] };

/** `badActorReason` for `run_code`'s code (`language`: bash, python or node), where the computer's folders aren't known. */
export function badActorCode(code: string, language: string): string | null {
  return badText(code, language !== "bash", NO_FOLDERS);
}
