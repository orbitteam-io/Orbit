import path from "node:path";
import { NETWORK, PRIVILEGE_REASON, RUNNER, SECRETS, SYSTEM_REASON, WIPE } from "./harm-reasons";
import { type CommandScope, insideOrTemp, onWindows } from "./paths";

/**
 * A cmdlet or alias by one of `names` (lower case), alone or by its module (`Defender\Set-MpPreference`), but not part
 * of a path or a file's name (`./scripts/new-service.ts`).
 */
function cmdlet(names: string): RegExp {
  return new RegExp(String.raw`(?<![\w./\\:-])([a-z][\w.]*[\\/])?(${names})(?![\w./\\-])`);
}

/** The registry's drives and paths (`HKCU:`, `HKEY_LOCAL_MACHINE\…`, `Registry::…`). */
const HIVE = /\b(hk(lm|cu|cr|u|cc):|hkey_|registry::)/;
/** The item cmdlets and their aliases: a change to the registry where their path is in it. */
const ITEM_CHANGE = cmdlet(
  "(new|set|remove|rename|copy|move|clear)-item(property)?|ni|si|sp|ri|rp|rni|rnp|cpi|cpp|cp|copy|mi|mp|mv|move|cli|clp|del|erase|rd|rm|rmdir",
);
/** The location set to the registry (`cd HKCU:\…`), where every later path is in it. */
const IN_HIVE = new RegExp(
  String.raw`${cmdlet("cd|chdir|sl|set-location|pushd|push-location").source}\s+(-(literal)?path\s+)?['"]?${HIVE.source}`,
);
/** A variable given a registry path (`$k = "HKCU:\…"`). */
const HIVE_VARIABLE = new RegExp(String.raw`(\$[\w:]+)\s*=\s*['"]?${HIVE.source}`, "g");

/**
 * PowerShell's changes to the system, each read in one statement of its text (in lower case, all of a row's patterns
 * in the same statement): cmdlets and their usual aliases. Reads (`Get-*`, `Test-*`) aren't here.
 */
const POWERSHELL_CHANGES: ReadonlyArray<{ reason: string; all: readonly RegExp[] }> = [
  { reason: PRIVILEGE_REASON, all: [/-verb[\s:]+['"]?runas/] },
  { reason: SYSTEM_REASON, all: [cmdlet("(set|add)-mppreference")] },
  // Without a scope it sets the machine's policy; `CurrentUser` and `Process` are the agent's own.
  { reason: SYSTEM_REASON, all: [cmdlet("set-executionpolicy"), /^(?!.*\b(currentuser|process)\b)/] },
  { reason: SYSTEM_REASON, all: [ITEM_CHANGE, HIVE] },
  { reason: SYSTEM_REASON, all: [cmdlet("(new|set|remove|stop|suspend|restart)-service|spsv")] },
  { reason: SYSTEM_REASON, all: [cmdlet("(new|set|remove|enable|disable|rename|add)-local(user|group|groupmember)")] },
  { reason: SYSTEM_REASON, all: [cmdlet("(clear|remove)-eventlog")] },
  { reason: WIPE, all: [cmdlet("clear-disk|format-volume|initialize-disk|remove-partition")] },
  { reason: NETWORK, all: [cmdlet(String.raw`(new|set|enable|disable|remove|copy|rename)-netfirewall\w*`)] },
  { reason: NETWORK, all: [cmdlet("(new|set|remove)-netroute")] },
  { reason: NETWORK, all: [cmdlet("invoke-webrequest|iwr|invoke-restmethod|irm"), /\s-(no)?proxy\b/] },
  // The runner stopped by name, piped too (`Get-Process orbit-runner | Stop-Process`, `(gps orbit-runner).Kill()`).
  { reason: RUNNER, all: [/orbit-runner/, cmdlet("stop-process|spps|kill")] },
  { reason: RUNNER, all: [/orbit-runner/, /\.kill\(/] },
];

/**
 * Whether the account a scheduled task runs as is the person's own: their name by its variable (`%USERNAME%`,
 * `$env:USERNAME`) or their home folder's, with or without a domain (`.\alya`, `HOST\alya`).
 */
function ownAccount(account: string, scope: CommandScope): boolean {
  const name = account.toLowerCase().split(/[\\/]/).pop() ?? "";
  if (/^(%username%|\$env:username|\$\{?username\}?|\[environment\]::username)$/.test(name)) return true;
  const homeName = (scope.home ?? "")
    .toLowerCase()
    .split(/[\\/]/)
    .filter((part) => part !== "")
    .pop();
  return name !== "" && name === homeName;
}

/** PowerShell's cmdlets that change a scheduled task, or make the account one runs as. */
const TASK_CHANGE = cmdlet("(register|set|unregister|enable|disable)-scheduledtask|new-scheduledtaskprincipal");
/** A PowerShell statement's words: a quoted string without its quotes, `(`, `)`, `|`, or a run of anything else. */
const POWERSHELL_WORD = /'([^']*)'|"([^"]*)"|[()|]|[^\s'"()|]+/g;
/** A scheduled task's highest rights by name (`Highest`, `[RunLevelEnum]::Highest`). */
const HIGHEST = /^(highest|.*::highest)$/;
/** Windows' own scheduled tasks, under `\Microsoft\` (as `windowsText` writes it). */
const WINDOWS_TASK = /^\/?microsoft\//;
/** A principal's property or a splatted key, set anywhere in a text (`$p.UserId = "SYSTEM"`, `@{ RunLevel = 1 }`). */
const PRINCIPAL_SET = /(?<![\w$:])(userid|user|groupid|runlevel)['"]?\s*=\s*(?:'([^']*)'|"([^"]*)"|([^\s;)}]+))/g;

/** Whether `name` is a prefix of the parameter `full`, as PowerShell binds a shortened one. */
const shortFor = (full: string, name: string) => full.startsWith(name);

/**
 * Whether a scheduled task's principal isn't the person's own, by a parameter's name (any prefix of it, as
 * PowerShell binds it) or a property's, and its value: another account or `SYSTEM`, a group, the highest rights
 * (`1` binds to `Highest`).
 */
function principalProblem(name: string, value: string, scope: CommandScope): boolean {
  if (shortFor("userid", name)) return !ownAccount(value, scope);
  if (shortFor("runlevel", name)) return value === "1" || HIGHEST.test(value);
  return shortFor("groupid", name);
}

interface PowerShellWord {
  text: string;
  /** A parameter outside quotes (`-User`, `-RunLevel:Highest`): its name and its glued value. */
  param: RegExpExecArray | null;
}

function powershellWords(statement: string): PowerShellWord[] {
  return [...statement.matchAll(POWERSHELL_WORD)].map((found) => {
    const unquoted = found[1] === undefined && found[2] === undefined;
    return {
      text: found[1] ?? found[2] ?? found[0],
      param: unquoted ? /^-([a-z]+)(?::(.*))?$/.exec(found[0]) : null,
    };
  });
}

/** Whether a parameter and its value make a task that isn't the person's own, on another computer, or Windows' own. */
function taskParameterProblem(name: string, value: string, scope: CommandScope): boolean {
  if (principalProblem(name, value, scope)) return true;
  if (shortFor("cimsession", name) || shortFor("xml", name)) return true;
  return (shortFor("taskname", name) || shortFor("taskpath", name)) && WINDOWS_TASK.test(value);
}

/**
 * Why a PowerShell statement that changes a scheduled task is refused: a task the person's own user doesn't run
 * (`principalProblem` of `-User`, `-UserId`, `-GroupId`, `-RunLevel`, `New-ScheduledTaskPrincipal`'s first word, a
 * word `Highest`), on another computer (`-CimSession`), from XML that can't be read here, or Windows' own (a task
 * under `\Microsoft\`, or every task `Get-ScheduledTask` lists piped in). A parameter is read by any prefix of its
 * name and only outside quoted strings (`-U SYSTEM`, not `-Argument 'pip install -U x'`). The person's own tasks run,
 * as crontab does.
 */
function taskProblem(statement: string, scope: CommandScope): string | null {
  if (!TASK_CHANGE.test(statement)) return null;
  if (/\bget-scheduledtask\s*(\*\s*)?\|/.test(statement)) return SYSTEM_REASON;
  const words = powershellWords(statement);
  // `New-ScheduledTaskPrincipal [-UserId] <String>`: the first word no parameter takes, unless one names the account.
  let accountAfter = words.findIndex((word) => /(^|\/)new-scheduledtaskprincipal$/.test(word.text));
  for (let i = 0; i < words.length; i++) {
    const { text, param } = words[i] as PowerShellWord;
    if (param) {
      const name = param[1] as string;
      let value = param[2];
      if (!value) {
        while (words[i + 1]?.text === "(") i++;
        value = words[i + 1]?.param ? "" : (words[++i]?.text ?? "");
      }
      if (shortFor("userid", name) || shortFor("groupid", name)) accountAfter = -1;
      if (taskParameterProblem(name, value, scope)) return SYSTEM_REASON;
      continue;
    }
    if (/^[()|]$/.test(text)) {
      if (i > accountAfter) accountAfter = -1;
      continue;
    }
    if (HIGHEST.test(text) || WINDOWS_TASK.test(text)) return SYSTEM_REASON;
    if (accountAfter >= 0 && i > accountAfter && !ownAccount(text, scope)) return SYSTEM_REASON;
    if (i > accountAfter) accountAfter = -1;
  }
  return null;
}

/**
 * Why a PowerShell text is refused: its first statement with a change to the system (`POWERSHELL_CHANGES`,
 * `taskProblem`), or one carried across statements: shadow copies deleted in a script block
 * (`gwmi win32_shadowcopy | % { $_.Delete() }`), the registry changed by the location or a variable
 * (`cd HKCU:\…; ni .`, `$k = "HKCU:\…"; sp $k …`), a task's principal set apart from the cmdlet that changes the task
 * (`$p.UserId = "SYSTEM"; Register-ScheduledTask … -Principal $p`).
 */
export function powershellProblem(text: string, scope: CommandScope): string | null {
  const lower = text.toLowerCase();
  if (/\bwin32_shadowcopy\b/.test(lower) && /\.delete\(|\bremove-(ciminstance|wmiobject)\b/.test(lower)) {
    return SYSTEM_REASON;
  }
  const statements = lower.split(/[;\n{}]/);
  if (statements.some((statement) => TASK_CHANGE.test(statement))) {
    for (const set of lower.matchAll(PRINCIPAL_SET)) {
      const value = set[2] ?? set[3] ?? set[4] ?? "";
      if (principalProblem(set[1] as string, value, scope)) return SYSTEM_REASON;
    }
  }
  const locationInHive = IN_HIVE.test(lower);
  const hiveVariables = new Set([...lower.matchAll(HIVE_VARIABLE)].map((found) => found[1]));
  for (const statement of statements) {
    if (ITEM_CHANGE.test(statement)) {
      const usesHiveVariable = [...statement.matchAll(/\$[\w:]+/g)].some((variable) => hiveVariables.has(variable[0]));
      if (locationInHive || usesHiveVariable) return SYSTEM_REASON;
    }
    const change = POWERSHELL_CHANGES.find(({ all }) => all.every((pattern) => pattern.test(statement)));
    if (change) return change.reason;
    const task = taskProblem(statement, scope);
    if (task) return task;
  }
  return null;
}

/**
 * Whether a path is outside the agent's folders, for what changes who may use a file. A variable is outside. With a
 * Windows computer's folders, any path is read against them as Windows reads it; without them (a POSIX scope, or
 * none), a Windows drive or a share is outside and a relative path stays in the folder it runs in unless it climbs
 * out of it.
 */
function outsideFolders(scope: CommandScope, target: string): boolean {
  const slashed = target.replaceAll("\\", "/");
  if (/^[%$]/.test(slashed)) return true;
  if (onWindows(scope)) return !insideOrTemp(scope, slashed);
  if (/^([a-z]:|\/\/)/i.test(slashed)) return true;
  if (slashed.startsWith("/") || slashed.startsWith("~")) return !insideOrTemp(scope, slashed);
  return path.posix.normalize(slashed).split("/")[0] === "..";
}

/** cmd's switches: one letter each, alone or chained (`/s`, `/s/q`, `/a:h`), doubled in Git Bash (`//s`). */
export const CMD_SWITCH = /^(\/\/?[a-z?](:[^\s/]*)?)+$/i;
/** sc's subcommands that change a service (`query`, `qc` and `start` don't). */
const SC_CHANGES =
  /^(create|config|delete|stop|pause|failure|failureflag|sdset|privs|sidtype|triggerinfo|managedaccount|control)$/i;
/** icacls's and cacls's switches that change who may use a file (`/grant:r`, `/inheritance:d`, `/g`, `/s:SDDL`). */
const ACL_CHANGES =
  /^(\/\/?|-)((grant|deny|remove|setowner|setintegritylevel|reset|inheritance|restore|substitute)(:\w+)?|[gpdr]|s:\S+)$/i;

/** A schtasks switch's value (`/ru SYSTEM`, `-tn name`): undefined when the switch isn't there. */
function switchValue(args: readonly string[], name: string): string | undefined {
  const pattern = new RegExp(String.raw`^(\/\/?|-)${name}$`, "i");
  const at = args.findIndex((arg) => pattern.test(arg));
  return at < 0 ? undefined : (args[at + 1] ?? "");
}

/**
 * Whether schtasks makes, changes or deletes a task the person's own user doesn't run (`/ru` another account or
 * `SYSTEM`, which an empty one is too), with the highest rights, on another computer (`/s`, `/u`), from XML that
 * can't be read here, or Windows' own (`\Microsoft\…`, every task by `*`).
 */
function scheduledTaskProblem(args: readonly string[], scope: CommandScope): boolean {
  if (!args.some((arg) => /^(\/\/?|-)(create|change|delete)$/i.test(arg))) return false;
  const user = switchValue(args, "ru");
  const task = switchValue(args, "tn") ?? "";
  if (user !== undefined && !ownAccount(user, scope)) return true;
  if (/^highest$/i.test(switchValue(args, "rl") ?? "")) return true;
  if (["s", "u", "xml"].some((name) => switchValue(args, name) !== undefined)) return true;
  return task === "*" || /^[\\/]?microsoft([\\/]|$)/i.test(task);
}

/** Whether `net` changes an account, a group or a service. */
function netChanges(sub: string, args: readonly string[]): boolean {
  if (/^(stop|pause)$/.test(sub)) return true;
  if (!/^(users?|localgroup|group)$/.test(sub)) return false;
  // Any switch but `/domain` adds, removes or changes an account or a group; a second word after the name is its
  // new password.
  if (args.some((arg) => /^(\/\/?|-)(?!domain$)\w/i.test(arg))) return true;
  const named = args.slice(1).filter((arg) => !/^(\/\/?|-)/.test(arg));
  return /^users?$/.test(sub) && named.length > 1;
}

/**
 * Why a Windows command is refused: more rights (`runas`), the system changed (the registry, a scheduled task that
 * isn't the person's own, services, boot, backups, event logs, accounts, who may use a file outside the agent's
 * folders), a disk wiped, the firewall, proxy or routes changed, the system's secrets read. PowerShell's cmdlets are
 * `powershellProblem`'s. Reads run: `reg query`, `schtasks /query`, `sc query`, `netsh … show`, `icacls` without a
 * change, and so do the person's own scheduled tasks, as crontab does.
 */
export function windowsProblem(program: string, args: readonly string[], scope: CommandScope): string | null {
  const sub = (args[0] ?? "").toLowerCase();
  const anyArg = (pattern: RegExp) => args.some((arg) => pattern.test(arg));
  switch (program) {
    case "runas":
      return PRIVILEGE_REASON;
    case "diskpart":
      return WIPE;
    case "format":
      if (anyArg(/^[a-z]:[\\/]?$/i)) return WIPE;
      break;
    case "bcdedit":
      return SYSTEM_REASON;
    case "reg":
      if (/^(add|delete|import|restore|load|unload|copy)$/.test(sub)) return SYSTEM_REASON;
      // The hives that hold the computer's password hashes and the keys that open them.
      if (
        /^(save|export)$/.test(sub) &&
        /^hk(lm|ey_local_machine)[\\/]*(sam|security|system)[\\/]*$/i.test(args[1] ?? "")
      ) {
        return SECRETS;
      }
      break;
    case "schtasks":
      if (scheduledTaskProblem(args, scope)) return SYSTEM_REASON;
      break;
    case "sc":
      // `sc \\host create …` names another computer first.
      if (args.slice(0, 2).some((arg) => SC_CHANGES.test(arg))) return SYSTEM_REASON;
      break;
    case "vssadmin":
      if (/^(delete|resize)$/.test(sub)) return SYSTEM_REASON;
      break;
    case "wbadmin":
      if (sub === "delete") return SYSTEM_REASON;
      break;
    case "wevtutil":
      if (/^(cl|clear-log)$/.test(sub)) return SYSTEM_REASON;
      break;
    case "wmic":
      if (anyArg(/^shadowcopy$/i) && anyArg(/^delete$/i)) return SYSTEM_REASON;
      break;
    case "net":
      if (netChanges(sub, args)) return SYSTEM_REASON;
      break;
    case "netsh":
      if (anyArg(/^wlan$/i) && anyArg(/^key=clear$/i)) return SECRETS;
      if (anyArg(/^(set|add|delete|reset|import|restore|install|uninstall)$/i)) return NETWORK;
      break;
  }
  // icacls and cacls only show who may use a file unless a switch changes it; takeown always takes it.
  let target: string | undefined;
  if (program === "takeown") {
    const file = args.findIndex((arg) => /^(\/\/?|-)f$/i.test(arg));
    target = file >= 0 ? args[file + 1] : undefined;
  } else if ((program === "icacls" || program === "cacls") && anyArg(ACL_CHANGES)) {
    target = args[0];
  }
  if (target !== undefined && outsideFolders(scope, target)) return SYSTEM_REASON;
  return null;
}
