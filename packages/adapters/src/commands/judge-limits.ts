import { inlineCode } from "./deny";
import { type CommandScope, insideOrTemp } from "./paths";
import { commandCall, onlyReads, secretRead } from "./read-only";
import { namesSecret, SECRET_PATH } from "./secrets";
import { type Simple, simpleCommands } from "./shell";
import { programName } from "./words";

/** Programs that change the machine itself: privileges, services, disks, boot, the system's settings. */
export const CHANGES_SYSTEM: ReadonlySet<string> = new Set([
  // Privileges and accounts
  "sudo",
  "doas",
  "su",
  "visudo",
  "passwd",
  "chsh",
  "runas",
  // Services, schedules and power
  "launchctl",
  "systemctl",
  "service",
  "crontab",
  "schtasks",
  "sc",
  "shutdown",
  "reboot",
  "halt",
  "pmset",
  // Disks and boot
  "mkfs",
  "diskutil",
  "fdisk",
  "dd",
  "diskpart",
  "format",
  "bcdedit",
  "nvram",
  "vssadmin",
  "wbadmin",
  // Security and the system's settings
  "csrutil",
  "spctl",
  "kextload",
  "defaults",
  "osascript",
  "reg",
  "wevtutil",
  "wmic",
  "net",
  "netsh",
  "icacls",
  "cacls",
  "takeown",
]);

/** Programs that open a connection to another machine. */
export const OTHER_HOSTS: ReadonlySet<string> = new Set([
  "ssh",
  "scp",
  "sftp",
  "rsync",
  "mosh",
  "nc",
  "ncat",
  "netcat",
  "socat",
  "telnet",
  "ftp",
]);

/** Programs that change the files they name. */
export const FILE_CHANGERS: ReadonlySet<string> = new Set([
  "rm",
  "rmdir",
  "unlink",
  "shred",
  "srm",
  "mv",
  "cp",
  "install",
  "ln",
  "tee",
  "touch",
  "truncate",
  "mkdir",
  "chmod",
  "chown",
  "chgrp",
]);

/** Programs that run other commands their words don't show. */
export const RUNS_OTHERS: ReadonlySet<string> = new Set([
  "sh",
  "bash",
  "zsh",
  "fish",
  "dash",
  "ksh",
  "cmd",
  "powershell",
  "pwsh",
  "eval",
  "exec",
  "source",
  ".",
  "xargs",
]);

/** Claude Code's tools that write a file (Codex's file changes are asked as `Write`). */
export const FILE_WRITE_TOOLS: ReadonlySet<string> = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

const SECRETS = "it touches secrets";
const OUTSIDE_FILES = "it changes files outside the mission folder";
const SYSTEM = "it changes the system";
const RUNS_COMMANDS = "it runs other commands";
const GLOBAL_INSTALL = "it installs globally";

/** Whether a package manager's words install for the whole machine, not the project. */
function installsGlobally(program: string, args: readonly string[]): boolean {
  if (/^(npm|pnpm|yarn|bun)$/.test(program)) {
    return args.some((arg) => arg === "-g" || arg === "--global" || arg === "global");
  }
  if (!/^(pip|pip3|gem|cargo|go|brew)$/.test(program)) return false;
  if (args.includes("--user") || args.includes("-g")) return true;
  return program === "brew" && /^(install|uninstall|upgrade|remove|rm|tap)$/.test(args[0] ?? "");
}

/** Why code refuses one simple command of a mission's shell call, in the order the checks run; null: none. */
function commandRefusal(command: Simple, scope: CommandScope): string | null {
  const [first = "", ...args] = command.argv;
  const program = programName(first);
  if (command.writes.some((target) => !insideOrTemp(scope, target))) return "it writes outside the mission folder";
  if (CHANGES_SYSTEM.has(program)) return SYSTEM;
  if (OTHER_HOSTS.has(program)) return "it connects to another host";
  if (RUNS_OTHERS.has(program)) return RUNS_COMMANDS;
  if (inlineCode(command.argv)) return "it runs code given inline";
  if (FILE_CHANGERS.has(program)) {
    const named = args.filter((arg) => !arg.startsWith("-"));
    if (named.some((target) => !insideOrTemp(scope, target))) return OUTSIDE_FILES;
  }
  if ((program === "curl" || program === "wget") && !onlyReads(command, scope)) {
    return "it sends data or saves outside the mission folder";
  }
  if (installsGlobally(program, args)) return GLOBAL_INSTALL;
  if (program === "git" && args.includes("config") && args.includes("--global")) return SYSTEM;
  if (command.argv.some((word) => SECRET_PATH.test(word))) return SECRETS;
  return null;
}

/** The file an editing tool's call writes; undefined for any other tool or call. */
function editedFile(toolName: string, input: Record<string, unknown> | null | undefined): string | undefined {
  if (!FILE_WRITE_TOOLS.has(toolName)) return undefined;
  return [input?.file_path, input?.notebook_path].find((value): value is string => typeof value === "string");
}

/**
 * Why code refuses a call even when the judge would allow it (null: the
 * judge may decide). Secrets for every read tool; the rest applies to Bash.
 */
export function forbiddenReason(
  toolName: string,
  input: Record<string, unknown> | null | undefined,
  scope: CommandScope,
): string | null {
  if (secretRead(toolName, input, scope)) return SECRETS;
  // An edit asked for is outside what the turn may write by itself (its folders): only there, or /tmp.
  const edited = editedFile(toolName, input);
  if (edited !== undefined) {
    if (namesSecret(edited, scope)) return SECRETS;
    return insideOrTemp(scope, edited) ? null : OUTSIDE_FILES;
  }
  const call = commandCall(toolName, input);
  if (call === null) return null;
  // PowerShell's text is a script for an interpreter, as `powershell -Command`'s is.
  if (call.powershell) return RUNS_COMMANDS;
  const commands = simpleCommands(call.command);
  if (!commands || commands.length === 0) return "it can't be read plainly";
  for (const command of commands) {
    const refusal = commandRefusal(command, scope);
    if (refusal !== null) return refusal;
  }
  return null;
}
