import path from "node:path";
import { commandParts } from "../machine-protocol";
import { type CommandProfile, type CommandScope, insideFolders, resolvePath } from "./paths";
import { bareWord, namesSecret, SECRET_VARIABLE, secretPath } from "./secrets";
import { type Simple, simpleCommands } from "./shell";
import { ghArgs, programName, windowsText } from "./words";

/**
 * The command a call runs, or null: Bash's (empty without one, which reads as nothing plain), Claude Code's
 * PowerShell tool's (`powershell`: PowerShell's text, read as a `powershell -Command` body is) and the command any
 * other of Claude Code's own tools carries (its Monitor, a tool a later version adds), so a new way to run commands
 * meets the same rules. An MCP server's tool is the person's own: what its command runs, and where, is that server's.
 */
export function commandCall(
  toolName: string,
  input: Record<string, unknown> | null | undefined,
): { command: string; powershell: boolean } | null {
  const command = input?.command;
  if (toolName === "Bash") return { command: typeof command === "string" ? command : "", powershell: false };
  if (typeof command !== "string" || toolName.startsWith("mcp__")) return null;
  return { command, powershell: toolName === "PowerShell" };
}

/** Claude Code's own tools that read files, and the arguments that say where (Grep's `pattern` is a search, not a path). */
const FILE_READ_TOOLS = new Map<string, readonly string[]>([
  ["Read", ["file_path"]],
  ["Glob", ["pattern", "path"]],
  ["Grep", ["path", "glob"]],
  ["LS", ["path"]],
  ["NotebookRead", ["notebook_path"]],
]);

/** ssh, scp and sftp read the key they are given (`-i`, `-o IdentityFile=`) to sign in; it never leaves the computer. */
const SSH_CLIENTS = new Set(["ssh", "scp", "sftp"]);

/** The word at `at` is the key an ssh client signs in with. */
export function signInKey(argv: readonly string[], at: number): boolean {
  if (!SSH_CLIENTS.has(programName(argv[0] ?? ""))) return false;
  const word = argv[at] ?? "";
  const before = argv[at - 1] ?? "";
  return (
    before === "-i" ||
    /^-i\S/.test(word) ||
    /^-oIdentityFile=/i.test(word) ||
    (before === "-o" && /^IdentityFile=/i.test(word))
  );
}

/** Some argument after the program names a secret, other than an ssh client's own sign-in key. */
const namesSecretArgument = (argv: readonly string[], scope: CommandScope | undefined, loose: boolean) =>
  argv.slice(1).some((word, n) => !signInKey(argv, n + 1) && namesSecret(loose ? bareWord(word) : word, scope));

/**
 * A call that reads a secret (keys, tokens, env files, the runner's own home),
 * with any tool that reads: Read, Glob, Grep (by path, glob or pattern) and
 * shell commands (any word naming one, or a file read with `<`). Refused at
 * once on every path (ADR 0053 §3); a person never sees it as a card.
 */
export function secretRead(
  toolName: string,
  input: Record<string, unknown> | null | undefined,
  scope?: CommandScope,
): boolean {
  const fields = input ?? {};
  const pathKeys = FILE_READ_TOOLS.get(toolName);
  if (pathKeys) {
    return pathKeys.some((key) => {
      const value = fields[key];
      return typeof value === "string" && namesSecret(value, scope);
    });
  }
  const call = commandCall(toolName, fields);
  if (call === null) return false;
  // PowerShell's text as `badActorReason` reads it: a backslash there separates a path (`.\.env`) and escapes nothing.
  const text = call.powershell ? windowsText("powershell", call.command) : call.command;
  if (SECRET_VARIABLE.test(text)) return true;
  const commands = simpleCommands(text);
  if (commands) {
    return commands.some(
      (command) =>
        namesSecretArgument(command.argv, scope, false) || command.reads.some((file) => namesSecret(file, scope)),
    );
  }
  // Not plainly readable: any word of any part that names a secret, quotes and substitution marks aside.
  return commandParts(text).some((part) => namesSecretArgument(part.split(" "), scope, true));
}

/** Commands that only read, whatever their arguments (minus the options that write or run). */
const ONLY_READ = new Set([
  // files and folders
  "ls",
  "cat",
  "head",
  "tail",
  "stat",
  "wc",
  "du",
  "df",
  "pwd",
  "basename",
  "dirname",
  "realpath",
  "readlink",
  "mdls",
  "otool",
  "lipo",
  // searching and shaping text
  "grep",
  "egrep",
  "fgrep",
  "uniq",
  "cut",
  "nl",
  "column",
  "echo",
  "printf",
  "true",
  // checksums
  "md5",
  "md5sum",
  "shasum",
  "sha256sum",
  // the system and the user
  "which",
  "whereis",
  "type",
  "sw_vers",
  "uname",
  "system_profiler",
  "fc-list",
  "whoami",
  "id",
  "date",
]);

/** Commands that read unless given an option that writes or runs something, with those options. */
const WRITING_OPTIONS = new Map<string, RegExp>([
  ["sort", /^(-o|--output)/],
  ["tree", /^-o$/],
  ["rg", /^(--pre|--pre-glob)/],
  ["file", /^-C$|^--compile/],
  ["identify", /^[-+]write$/],
]);

const FIND_ACTIONS = /^-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/;
const SIPS_READ_OPTIONS = new Set(["-g", "--getProperty", "-1", "--oneLine"]);
/** exiftool options that write (and any `-TAG=value` assignment). */
const EXIFTOOL_WRITES =
  /^-(o|out|w|W|tagsFromFile|geotag|geosync|overwrite_original|overwrite_original_in_place|delete_original!?|restore_original|srcfile|@|k|P|config)$|^-.*=/;

/** git subcommands that only read. */
const GIT_READS = new Set(["status", "log", "diff", "show", "rev-parse", "ls-files", "shortlog", "describe", "blame"]);

/** `git branch` options that only list. */
const GIT_BRANCH_LISTING = new Set([
  "--list",
  "-l",
  "-a",
  "--all",
  "-r",
  "--remotes",
  "-v",
  "-vv",
  "--verbose",
  "--show-current",
  "--contains",
  "--merged",
  "--no-merged",
  "--no-color",
  "--color",
]);

/** Options that make even a reading git command run or write something. */
const GIT_RUNS = (word: string) => /^--(output|ext-diff|textconv|exec)/.test(word) || word === "-c";

/** Read-only git anywhere: status, log, diff, show, branch (listing), remote -v, rev-parse, ls-files. */
function gitOnlyReads(argv: string[]): boolean {
  // `git -C <path>` and `--no-pager` may come first; `-c` (config) could run anything, so it ends the prefix.
  let at = 1;
  while (at < argv.length) {
    if (argv[at] === "-C") at += 2;
    else if (argv[at] === "--no-pager") at += 1;
    else break;
  }
  const sub = argv[at];
  const rest = argv.slice(at + 1);
  if (rest.some(GIT_RUNS)) return false;
  if (sub !== undefined && GIT_READS.has(sub)) return true;
  if (sub === "branch") {
    if (rest.length === 0) return true;
    // Listing only: a bare name would create a branch, except after `--list`, where names are patterns.
    if (rest[0] === "--list" || rest[0] === "-l")
      return rest.slice(1).every((word) => GIT_BRANCH_LISTING.has(word) || !word.startsWith("-"));
    return rest.every((word) => GIT_BRANCH_LISTING.has(word));
  }
  if (sub === "remote") {
    if (rest.length === 0) return true;
    if (rest.length === 1 && (rest[0] === "-v" || rest[0] === "--verbose")) return true;
    return rest[0] === "get-url" && rest.length <= 3;
  }
  return false;
}

const WEB_ADDRESS = /^https?:\/\/[^\s]+$/i;

/** A long option split at its first `=`: its name, and the value glued to it (`--output=x`), if any. */
const longOption = (word: string) => word.slice(2).split(/=(.*)/s, 2) as [string, string | undefined];

/** curl options that take a value (the next word, or glued: `-oout.txt`, `--output=x`). */
const CURL_SHORT_VALUE = new Set([
  "A",
  "b",
  "c",
  "C",
  "D",
  "e",
  "E",
  "H",
  "m",
  "o",
  "r",
  "u",
  "U",
  "w",
  "x",
  "X",
  "y",
  "Y",
  "z",
]);
const CURL_LONG_VALUE = new Set([
  "user-agent",
  "cookie",
  "cookie-jar",
  "continue-at",
  "dump-header",
  "referer",
  "cert",
  "header",
  "max-time",
  "connect-timeout",
  "output",
  "output-dir",
  "range",
  "user",
  "proxy-user",
  "write-out",
  "proxy",
  "request",
  "retry",
  "retry-delay",
  "retry-max-time",
  "speed-time",
  "speed-limit",
  "time-cond",
  "max-redirs",
  "max-filesize",
  "cacert",
  "resolve",
  "connect-to",
  "interface",
  "limit-rate",
  "trace",
  "trace-ascii",
  "stderr",
  "etag-save",
  "etag-compare",
  "hsts",
  "alt-svc",
  "url",
]);
/** Never auto-allowed: sending data, reading a file of options, FTP commands. */
const CURL_SHORT_SENDS = /^(d|F|T|K|Q|t|P)$/;
const CURL_LONG_SENDS = /^(data.*|form.*|upload-file|json|config|quote|telnet-option|ftp-port|mail-.*|upload.*)$/;
/** curl options whose value is a file it writes. */
const CURL_WRITES_TO = new Set([
  "o",
  "D",
  "c",
  "output",
  "output-dir",
  "dump-header",
  "cookie-jar",
  "trace",
  "trace-ascii",
  "stderr",
  "etag-save",
  "hsts",
  "alt-svc",
]);

/** A curl that only GETs web addresses, saving nothing outside the scope's folders. */
function curlOnlyReads(argv: string[], scope: CommandScope): boolean {
  let addresses = 0;
  const fine = (option: string, value: string) => {
    if (option === "X" || option === "request") return /^(GET|HEAD)$/i.test(value);
    if (option === "w" || option === "write-out") return !/%output\{|%\{stderr/.test(value);
    if (option === "url") {
      if (!WEB_ADDRESS.test(value)) return false;
      addresses += 1;
      return true;
    }
    return !CURL_WRITES_TO.has(option) || insideFolders(scope, value);
  };
  for (let at = 1; at < argv.length; at++) {
    const word = argv[at] as string;
    if (word.startsWith("--")) {
      const [given, glued] = longOption(word);
      const option = given.replace(/^no-/, "");
      if (CURL_LONG_SENDS.test(option)) return false;
      if (CURL_LONG_VALUE.has(option)) {
        const value = glued ?? argv[++at];
        if (value === undefined || !fine(option, value)) return false;
      }
      // Saved under the address's own name, in the folder it runs in.
      if ((option === "remote-name" || option === "remote-name-all") && !insideFolders(scope, ".")) return false;
    } else if (word.startsWith("-") && word.length > 1) {
      for (let k = 1; k < word.length; k++) {
        const letter = word[k] as string;
        if (CURL_SHORT_SENDS.test(letter)) return false;
        if (letter === "O" || letter === "J") {
          if (!insideFolders(scope, ".")) return false;
        } else if (CURL_SHORT_VALUE.has(letter)) {
          const value = k + 1 < word.length ? word.slice(k + 1) : argv[++at];
          if (value === undefined || !fine(letter, value)) return false;
          break;
        }
      }
    } else if (WEB_ADDRESS.test(word)) addresses += 1;
    else return false;
  }
  return addresses > 0;
}

const WGET_LONG_VALUE = new Set([
  "output-document",
  "directory-prefix",
  "output-file",
  "append-output",
  "user-agent",
  "header",
  "timeout",
  "tries",
  "wait",
  "level",
  "user",
  "password",
  "method",
  "referer",
  "input-file",
  "accept",
  "reject",
]);
const WGET_SHORT_VALUE = new Set(["O", "P", "o", "a", "U", "t", "T", "w", "l", "i", "A", "R", "e"]);
const WGET_SENDS = /^(post-data|post-file|body-data|body-file|execute|use-askpass|config)$/;
/** wget options whose value is a file or folder it writes. */
const WGET_WRITES_TO = new Set([
  "O",
  "P",
  "o",
  "a",
  "output-document",
  "directory-prefix",
  "output-file",
  "append-output",
]);
/** The ones among them that say where the download goes, so it no longer lands in the current folder. */
const WGET_SAVES_ELSEWHERE = new Set(["O", "output-document", "P", "directory-prefix"]);

/** A wget that only GETs web addresses, saving nothing outside the scope's folders. */
function wgetOnlyReads(argv: string[], scope: CommandScope): boolean {
  let addresses = 0;
  // Without -O or -P (or with --spider) it saves into the current folder.
  let savesHere = true;
  const fine = (option: string, value: string) => {
    if (option === "method") return /^(GET|HEAD)$/i.test(value);
    if (option === "e") return false;
    if (!WGET_WRITES_TO.has(option)) return true;
    if (WGET_SAVES_ELSEWHERE.has(option)) savesHere = false;
    return value === "-" || value === "/dev/null" || insideFolders(scope, value);
  };
  for (let at = 1; at < argv.length; at++) {
    const word = argv[at] as string;
    if (word.startsWith("--")) {
      const [option, glued] = longOption(word);
      if (WGET_SENDS.test(option)) return false;
      if (WGET_LONG_VALUE.has(option)) {
        const value = glued ?? argv[++at];
        if (value === undefined || !fine(option, value)) return false;
      }
      if (option === "spider") savesHere = false;
    } else if (word.startsWith("-") && word.length > 1) {
      for (let k = 1; k < word.length; k++) {
        const letter = word[k] as string;
        if (!WGET_SHORT_VALUE.has(letter)) continue;
        const value = k + 1 < word.length ? word.slice(k + 1) : argv[++at];
        if (value === undefined || !fine(letter, value)) return false;
        break;
      }
    } else if (WEB_ADDRESS.test(word)) addresses += 1;
    else return false;
  }
  return addresses > 0 && (!savesHere || insideFolders(scope, "."));
}

/** Options of `git clone/fetch/pull` that could run a program or read another config: never without a person. */
const GIT_FETCH_UNSAFE =
  /^(-c|-u|--config|--upload-pack|--receive-pack|--template|--separate-git-dir|--exec|--reference|--server-option|-o)(=|$)/;

/** A remote that is a local path or uses a transport that runs something (`ext::`, `file:`). */
const localRemote = (word: string) => word.includes("::") || /^(file:|\/|~|\.\.?(\/|$))/.test(word);

/**
 * `git clone <https url> [dir]`, `git fetch` and `git pull` that only bring
 * code into the agent's (or mission's) folders: allowed without a person (ADR
 * 0024 addendum). In the agent's checkouts the remote is our git proxy (its
 * credential, its repositories); the deny list still stops pushes to the
 * default branch, force pushes and merges of pull requests.
 */
function fetchesIntoFolders(argv: string[], scope: CommandScope): boolean {
  let at = 1;
  let where = ".";
  while (at < argv.length) {
    if (argv[at] === "-C") {
      const dir = argv[at + 1];
      if (!dir) return false;
      where = where === "." ? dir : path.join(where, dir);
      at += 2;
    } else if (argv[at] === "--no-pager") at += 1;
    else break;
  }
  const sub = argv[at];
  const rest = argv.slice(at + 1);
  if (rest.some((word) => GIT_FETCH_UNSAFE.test(word))) return false;
  // Remotes and refspecs only.
  const plain = rest.filter((word) => !word.startsWith("-"));
  const base = resolvePath(scope, where);
  if (base === null) return false;
  if (sub === "fetch" || sub === "pull")
    return plain.every((word) => !localRemote(word)) && insideFolders(scope, where);
  if (sub !== "clone") return false;
  const [address, dir, ...extra] = plain;
  if (!address || extra.length > 0 || !/^https:\/\/[^/\s@]+\/\S+$/.test(address)) return false;
  // Without a folder git names the checkout after the repository.
  const name =
    dir ??
    address
      .replace(/\/+$/, "")
      .replace(/\.git$/, "")
      .split("/")
      .at(-1) ??
    "";
  return Boolean(name) && insideFolders({ ...scope, cwd: base }, name);
}

/**
 * gh's subcommands that only print what GitHub has, by group (`gh status` and `gh search …` alone are reads too).
 * Writes, `gh api` (its own deny rule), `gh auth` (the token), extensions and aliases are none of these.
 */
const GH_READS: Record<string, ReadonlySet<string>> = {
  pr: new Set(["view", "diff", "checks", "list", "status"]),
  issue: new Set(["view", "list", "status"]),
  run: new Set(["view", "list", "watch"]),
  workflow: new Set(["view", "list"]),
  repo: new Set(["view", "list"]),
  release: new Set(["view", "list"]),
  project: new Set(["view", "list", "item-list", "field-list"]),
  label: new Set(["list"]),
  gist: new Set(["view", "list"]),
};

/** Read-only gh (`gh pr view 12 --json title`, `gh run list -R a/b`): never `--web`, which opens a browser. */
function ghOnlyReads(argv: string[]): boolean {
  const words = ghArgs(argv.slice(1));
  // `--web=true` and `-cw` too.
  if (words.some((word) => /^--web(=|$)|^-[a-zA-Z]*w/.test(word))) return false;
  // gh's own jq reads the environment (`$ENV`, `env`), where keys live.
  if (words.some((word) => /^(-q|--jq)/.test(word)) && words.some((word) => /env/i.test(word))) return false;
  const [group = "", sub = ""] = words;
  if (group === "status" || group === "search") return true;
  return GH_READS[group]?.has(sub) === true;
}

/** One simple command only reads (or, in a work turn, fetches into its folders). */
export function onlyReads(command: Simple, scope: CommandScope, plan = false): boolean {
  const [program, ...args] = command.argv;
  if (!program) return false;
  // A plan turn writes nothing, not even into its own folder.
  if (plan && command.writes.length > 0) return false;
  if (command.writes.some((file) => !insideFolders(scope, file))) return false;
  if (command.reads.some((file) => secretPath(scope, file))) return false;
  // Nothing that reads a secret, wherever it is named.
  if (args.some((word) => !word.startsWith("-") && namesSecret(word, scope))) return false;
  if (ONLY_READ.has(program)) return true;
  const writing = WRITING_OPTIONS.get(program);
  if (writing) return !args.some((word) => writing.test(word));
  switch (program) {
    case "find":
      return !args.some((word) => FIND_ACTIONS.test(word));
    case "sips":
      return (
        args.some((word) => word === "-g" || word === "--getProperty") &&
        args.every((word) => !word.startsWith("-") || SIPS_READ_OPTIONS.has(word))
      );
    case "exiftool":
      return !args.some((word) => EXIFTOOL_WRITES.test(word));
    case "git":
      // A plan turn fetches nothing (a clone or a pull writes into the folder).
      return gitOnlyReads(command.argv) || (!plan && fetchesIntoFolders(command.argv, scope));
    case "gh":
      // Like read-only git, a plan turn may read GitHub: what a plan needs (the issue, the pull request, its checks).
      return ghOnlyReads(command.argv);
    case "curl":
      // No web in a plan turn, not even a GET.
      return !plan && curlOnlyReads(command.argv, scope);
    case "wget":
      return !plan && wgetOnlyReads(command.argv, scope);
    case "orbit-runner":
    case "/usr/local/bin/orbit-runner":
      // What the computer has and which agents use it: reads /proc, the cgroup tree and /etc only. The full path is
      // system mode's, root's (`SYSTEM_LAUNCHER`).
      return args.length === 1 && args[0] === "computer";
    default:
      return false;
  }
}

/** Claude Code's reading tools that `readOnlyCall` allows when they read no secret. */
const READING_TOOLS = new Set(["Read", "Glob", "Grep", "LS"]);

/**
 * A call that only reads (or, in a `work` turn, fetches into the mission
 * folder): allowed at once, no card. Every part of a pipeline or list must be
 * read-only, so `curl … | sh` or `ls | xargs rm` never pass. Never a secret.
 */
export function readOnlyCall(
  toolName: string,
  input: Record<string, unknown> | null | undefined,
  scope: CommandScope,
  profile: CommandProfile = "work",
): boolean {
  const fields = input ?? {};
  if (READING_TOOLS.has(toolName)) return !secretRead(toolName, fields, scope);
  if (toolName !== "Bash") return false;
  const command = typeof fields.command === "string" ? fields.command : "";
  if (!command.trim() || command.length > 2000) return false;
  const commands = simpleCommands(command);
  return Boolean(
    commands && commands.length > 0 && commands.every((each) => onlyReads(each, scope, profile === "plan")),
  );
}

/** A program that only reads or prints, at least without its writing options (`cat`, `sort`, `grep`…). */
export const readingProgram = (program: string) => ONLY_READ.has(program) || WRITING_OPTIONS.has(program);
