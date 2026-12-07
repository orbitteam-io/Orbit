import { withoutWrappers } from "./deny";
import { SHELL_NAMES } from "./pushes";
import { programName, windowsText } from "./words";

/** One command found anywhere in a text, read loosely: no quoting rule makes it disappear. */
export interface Loose {
  /** Its words as written, assignments and wrappers included. */
  raw: string[];
  /** The command itself: assignments, wrappers and shell keywords left out. */
  argv: string[];
  /** Files written with `>`, `>>`, `&>`. */
  writes: string[];
  /** Files read with `<`. */
  reads: string[];
  /** PowerShell's text a command runs, read whole for its cmdlets (`powershellProblem`); the entry has no words. */
  powershell?: string;
}

/** Programs whose quoted words are commands or code of their own (`bash -c '…'`, `python3 -c '…'`, `eval '…'`). */
const RUNS_ITS_WORDS =
  /^(sh|bash|zsh|dash|ksh|fish|busybox|eval|exec|xargs|watch|timeout|nohup|env|su|sudo|doas|runuser|flock|parallel|script|setsid|start|call|tmux|screen|systemd-run|python[\d.]*|node|nodejs|bun|deno|ruby|perl|php|g?awk|mawk|nawk|iex|invoke-expression)$/;
/** Programs whose text is code in another language, where any string may be a command. */
const CODE_RUNNERS = /^(python[\d.]*|node|nodejs|bun|deno|ruby|perl|php|g?awk|mawk|nawk)$/;
export const WINDOWS_SHELLS = /^(cmd|powershell|pwsh)$/;
/**
 * Programs that run the rest of their words as a command, after options of their own (`taskset -c 0 cmd`, `flock
 * file cmd`, `busybox cmd`, cmd's `start /b cmd` and `call cmd`, Git Bash's `start cmd` and `winpty cmd`). The
 * wrappers `looseArgv` drops are here too, for an option whose value it can't tell (`nice --adjustment 5 cmd`).
 */
const LAUNCHERS =
  /^(setsid|nice|nohup|env|time|timeout|xargs|ionice|stdbuf|taskset|chrt|unbuffer|caffeinate|systemd-run|xvfb-run|dbus-run-session|parallel|screen|tmux|runuser|cgexec|numactl|prlimit|strace|ltrace|setpriv|chpst|flock|watch|script|eval|busybox|start|call|winpty)$/;
/**
 * Launchers' short options whose value is the next word unless it is glued on (`timeout -s KILL`, `stdbuf -o L`,
 * `screen -dmS dev`, `tmux new -s dev`). A value that is a number or an assignment needs no entry, unless the
 * launcher's own word could be taken for it (`flock -w 5 file`).
 */
const LAUNCHER_VALUES = new Map<string, string>([
  ["timeout", "s"],
  ["flock", "wE"],
  ["script", "BcEFImOoTt"],
  ["tmux", "cefFLnsStTxy"],
  ["screen", "cehpsStTX"],
  ["stdbuf", "ioe"],
  ["env", "uCSP"],
  ["time", "fo"],
  ["xargs", "IdEaJ"],
  ["ionice", "c"],
  ["strace", "beEoPSuUX"],
  ["systemd-run", "uHMpE"],
  ["xvfb-run", "efp"],
]);
/**
 * Launchers that read a word of their own before the command: `timeout`'s duration, `taskset`'s mask, `flock`'s and
 * `script`'s file, `tmux`'s subcommand.
 */
const LAUNCHER_OPERAND = /^(timeout|taskset|flock|script|tmux)$/;
/** What runs the text piped into it as commands (`echo '…' | bash`, `… | crontab -`, `… | powershell -Command -`). */
const FED_COMMANDS = /^(sh|bash|zsh|dash|ksh|fish|at|batch|crontab|cmd|powershell|pwsh)$/;
/**
 * A cron line's schedule (`@reboot`, or five fields) and the spaces and blank lines before it, taken out; else those
 * spaces and blank lines alone, kept as they are and read once: every line start among them reaches the same first
 * word.
 */
const CRON_SCHEDULE = /^\s*(@\w+\s+|(\S+\s+){5})|^\s+/gm;
const SHELL_KEYWORDS: ReadonlySet<string> = new Set([
  "if",
  "then",
  "else",
  "elif",
  "do",
  "while",
  "until",
  "!",
  "exec",
  "time",
]);
export const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const HEREDOC = /(?<!<)<<-?\s*(['"]?)([A-Za-z_][\w.-]*)\1/g;
/** What ends a command on a line, for `heredocs`. */
const COMMAND_END = /[;&|(]/g;
/** The command piped on, after its `|`, for `heredocs`. */
const PIPED_ON = /[^;&|]*/y;
/** PowerShell's options that take the next word (`-ExecutionPolicy Bypass`, `-WindowStyle Hidden`, `-Version 5`). */
const POWERSHELL_VALUE = /^(ep|ex\w*|w\w*|v\w*|if|inp\w*|of|o|out\w*|psc\w*|con\w*|settings\w*|cus\w*)$/;
/** How deep scripts inside scripts are read. */
const MAX_DEPTH = 4;

/** Cron's lines without their schedules: the commands they run. */
function cronCommands(text: string): string {
  return text.replace(CRON_SCHEDULE, (whole: string, schedule: string | undefined) => (schedule ? "" : whole));
}

/** The command words, past assignments, shell keywords, `timeout`'s and `xargs`'s options and the wrappers. */
function looseArgv(words: string[]): string[] {
  let rest = words;
  for (let round = 0; round < 20 && rest.length > 0; round++) {
    const first = rest[0] as string;
    const head = programName(first);
    if (ASSIGNMENT.test(first) || SHELL_KEYWORDS.has(head)) {
      rest = rest.slice(1);
      continue;
    }
    if (head === "timeout" || head === "xargs") {
      rest = rest.slice(1);
      while (rest[0]?.startsWith("-")) rest = rest.slice(/^-[IdEsLnPak]$/.test(rest[0]) ? 2 : 1);
      // timeout's duration
      if (head === "timeout") rest = rest.slice(1);
      continue;
    }
    const unwrapped = withoutWrappers(rest);
    if (unwrapped.length === rest.length) return rest;
    rest = unwrapped;
  }
  return rest;
}

/**
 * Where the one command a launcher runs starts in its words, or -1: past the launcher's options with their values
 * (`LAUNCHER_VALUES`, a number, an assignment), its own word (`LAUNCHER_OPERAND`), cmd's switches and title
 * (`start /b "My App"`, `start /d dir ""`). The words after it are that command's arguments, never commands
 * (`xargs grep -n sudo`).
 */
function commandStart(words: readonly string[]): number {
  const launcher = programName(words[0] ?? "");
  const takesValue = LAUNCHER_VALUES.get(launcher) ?? "";
  let wantsOperand = LAUNCHER_OPERAND.test(launcher);
  // cmd's title is quoted; Git Bash quotes a word for cmd only when it has a space.
  let mayHaveTitle = launcher === "start";
  let readingOptions = true;
  for (let at = 1; at < words.length; at++) {
    const word = words[at] as string;
    if (readingOptions && word === "--") {
      readingOptions = false;
    } else if (readingOptions && word.startsWith("-")) {
      // As getopt reads a cluster (`-dmS dev`, `-oL`): its first letter that takes a value takes the rest of the
      // word, or the next word when it is the last.
      const letter = [...word.slice(1)].findIndex((c) => takesValue.includes(c));
      if (letter >= 0 && letter === word.length - 2 && !word.startsWith("--")) at++;
    } else if (launcher === "start" && /^\/\/?[a-z]+$/i.test(word)) {
      if (/^\/\/?d$/i.test(word)) at++;
    } else if (wantsOperand) {
      wantsOperand = false;
    } else if (mayHaveTitle && (word === "" || /\s/.test(word))) {
      mayHaveTitle = false;
    } else if (word !== "" && !/^\d[\w.,:-]*$/.test(word) && !ASSIGNMENT.test(word)) {
      return at;
    }
  }
  return -1;
}

/** Where the command inside these words starts: after a launcher's own words, or `find -exec`'s; 0 or less: none. */
function innerStart(words: readonly string[]): number {
  const head = programName(words[0] ?? "");
  if (LAUNCHERS.test(head)) return commandStart(words);
  if (head !== "find") return 0;
  return words.findIndex((word) => /^-(exec|execdir|ok|okdir)$/.test(word)) + 1;
}

/**
 * The commands a command runs after words of its own, each read as at the head: a launcher's (`taskset -c 0 bash
 * -c …`), the launcher that one is in turn (`nice -n 5 taskset -c 0 cmd`), and `find -exec`'s.
 */
function launched(words: readonly string[], argv: readonly string[]): Loose[] {
  const firstWord = words.findIndex((word) => !ASSIGNMENT.test(word));
  // `looseArgv` has taken the wrappers off whose options it can tell (`env -u X taskset …`); else the words as written.
  let from: readonly string[];
  if (innerStart(argv) > 0) from = argv;
  else from = firstWord < 0 ? [] : words.slice(firstWord);
  const found: Loose[] = [];
  for (let round = 0; round < 20; round++) {
    const at = innerStart(from);
    if (at <= 0) break;
    const raw = from.slice(at);
    const inner = looseArgv(raw);
    found.push({ raw, argv: inner, writes: [], reads: [] });
    from = innerStart(raw) > 0 ? raw : inner;
  }
  return found;
}

/**
 * The program that reads a command's quoted script, piped text or heredoc: the shell, interpreter or cron a launcher
 * runs (`stdbuf -oL bash -c '…'`), else the command itself.
 */
function readerOf(argv: readonly string[], inner: readonly Loose[]): string {
  for (const words of [...inner.map((one) => one.argv), argv]) {
    const program = programName(words[0] ?? "");
    if (FED_COMMANDS.test(program) || RUNS_ITS_WORDS.test(program)) return program;
  }
  return programName(argv[0] ?? "");
}

/** `readerOf` a command's words as written (`stdbuf -oL bash`, before a heredoc or after a pipe). */
function readerOfText(text: string): string {
  const words = text.split(/\s+/).filter((word) => word !== "");
  const argv = looseArgv(words);
  return readerOf(argv, launched(words, argv));
}

/**
 * The command line a scheduled task will run, as it is given (schtasks's `/tr`; `New-ScheduledTaskAction`'s
 * `-Execute` and `-Argument`, by name or by place: `[-Execute] <String> [[-Argument] <String>]`), or null: judged
 * now, as cron's lines piped to crontab are.
 */
function taskAction(argv: readonly string[]): string | null {
  const at = argv.findIndex((word) => /^(schtasks|new-scheduledtaskaction)$/.test(programName(word)));
  if (at < 0) return null;
  const words = argv.slice(at + 1);
  if (programName(argv[at] as string) === "schtasks") {
    const tr = words.findIndex((word) => /^(\/\/?|-)tr$/i.test(word));
    const action = tr < 0 ? "" : (words[tr + 1] ?? "");
    return action.trim() || null;
  }
  let execute: string | undefined;
  let argument: string | undefined;
  const byPlace: string[] = [];
  for (let k = 0; k < words.length; k++) {
    // A parameter by any prefix of its name (`-Ex`, `-Argument:x`); a quoted argument with a space isn't one.
    const parameter = /^-([a-z]+)(?::(.*))?$/i.exec(words[k] as string);
    if (!parameter) {
      byPlace.push(words[k] as string);
      continue;
    }
    const name = parameter[1] as string;
    // Every parameter but the switches (`-AsJob`, `-Verbose`, `-Debug`) takes a value.
    if (/^(as|v|d)/i.test(name)) continue;
    const value = parameter[2] || words[++k] || "";
    if (/^ex/i.test(name)) execute = value;
    else if (/^ar/i.test(name)) argument = value;
  }
  const program = execute ?? byPlace.shift() ?? "";
  const rest = argument ?? byPlace.shift() ?? "";
  return `${program} ${rest}`.trim() || null;
}

/** A program that runs a heredoc's body as commands or code. */
const runsBodies = (program: string) =>
  SHELL_NAMES.test(program) || WINDOWS_SHELLS.test(program) || CODE_RUNNERS.test(program);

interface Heredocs {
  shell: string;
  bodies: Array<{ runner: string; body: string }>;
}

/**
 * A shell text's lines with each heredoc's body taken out, and those bodies with the program that runs them (the
 * one it feeds, or the one that is piped on): a body fed to `cat` or `tee` is a file's text, not commands. The
 * command a heredoc feeds is read whole, as the shell reads it: its words between `;`, `&`, `|` and `(`, its
 * heredocs taken out (`timeout <<A 5 bash <<B` runs `timeout 5 bash`). Each command and each pipe is read once,
 * however many heredocs a line has.
 */
function heredocs(text: string): Heredocs {
  if (!text.includes("<<")) return { shell: text, bodies: [] };
  const lines = text.split("\n");
  const kept: string[] = [];
  const bodies: Heredocs["bodies"] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    kept.push(line.replace(HEREDOC, " "));
    // The command around the last heredoc read ([start, end)), the first `|` at or after its end, and the pipe
    // `pipedReader` was read after.
    let start = 0;
    let end = -1;
    let pipe = line.indexOf("|");
    let pipeRead = -1;
    let pipedReader = "";
    let runner = "";
    for (const found of line.matchAll(HEREDOC)) {
      const at = found.index ?? 0;
      if (at > end) {
        COMMAND_END.lastIndex = Math.max(end, 0);
        for (;;) {
          const stop = COMMAND_END.exec(line);
          end = stop ? stop.index : line.length;
          if (end > at) break;
          start = end + 1;
        }
        if (pipe >= 0 && pipe < end) pipe = line.indexOf("|", end);
        if (pipe >= 0 && pipe !== pipeRead) {
          pipeRead = pipe;
          PIPED_ON.lastIndex = pipe + 1;
          pipedReader = readerOfText(PIPED_ON.exec(line)?.[0] ?? "");
        } else if (pipe < 0) {
          pipedReader = "";
        }
        const fed = readerOfText(line.slice(start, end).replace(HEREDOC, " "));
        runner = runsBodies(pipedReader) ? pipedReader : fed;
      }
      let close = i + 1;
      while (close < lines.length && (lines[close] as string).replace(/^\t+/, "").trimEnd() !== found[2]) close++;
      bodies.push({ runner, body: lines.slice(i + 1, close).join("\n") });
      i = close;
    }
  }
  return { shell: kept.join("\n"), bodies };
}

/**
 * What a Windows shell runs: `cmd`'s words after `/c`, `/k` or `/r`; PowerShell's `-EncodedCommand` (`-enc`, `-e`:
 * base64 of UTF-16LE text) decoded, its words after `-Command` (`-c`), or from its first word that isn't an option on
 * (the command, to Windows PowerShell). Null for a script file (`-File`) or nothing to run. Git Bash keeps a switch
 * from being read as a path when it is doubled (`cmd //c`).
 */
export function windowsScript(shell: string, args: readonly string[]): string | null {
  for (let i = 0; i < args.length; i++) {
    const word = args[i] as string;
    const switchName = /^(\/\/?|--?)/.test(word) ? word.replace(/^(\/\/?|--?)/, "").toLowerCase() : null;
    if (shell === "cmd") {
      if (switchName === "c" || switchName === "k" || switchName === "r") return args.slice(i + 1).join(" ");
      continue;
    }
    if (switchName === null) return args.slice(i).join(" ");
    if (switchName === "ec" || (switchName !== "" && "encodedcommand".startsWith(switchName))) {
      return Buffer.from(args[i + 1] ?? "", "base64").toString("utf16le");
    }
    if (
      switchName === "c" ||
      switchName === "cwa" ||
      (switchName.length > 2 && "commandwithargs".startsWith(switchName))
    ) {
      return args.slice(i + 1).join(" ");
    }
    if (switchName === "f" || (switchName.length > 1 && "file".startsWith(switchName))) return null;
    if (POWERSHELL_VALUE.test(switchName)) i++;
  }
  return null;
}

/** One command's words being gathered by `LooseReader`. */
type Target = "write" | "read" | null;

/**
 * Reads a text loosely into `out`, character by character: words, quotes, redirections and the commands they make.
 * What a command runs in turn (a shell's quoted script, piped text, a heredoc, a launcher's command) is read by
 * another `looseScan` one level deeper.
 */
class LooseReader {
  private words: string[] = [];
  private quoted: string[] = [];
  private writes: string[] = [];
  private reads: string[] = [];
  private word = "";
  private started = false;
  private target: Target = null;
  /** The text an `echo` or `printf` pipes into the next command. */
  private fed: string[] = [];

  constructor(
    private readonly code: boolean,
    private readonly depth: number,
    private readonly out: Loose[],
  ) {}

  /** A Windows shell's script (`-Command`'s words, a heredoc, piped text, PowerShell's tool's text). */
  windows(program: string, script: string): void {
    windowsScan(program, script, this.depth, this.out);
  }

  private endWord(): void {
    if (this.started) {
      if (this.target === "write") this.writes.push(this.word);
      else if (this.target === "read") this.reads.push(this.word);
      else this.words.push(this.word);
      this.target = null;
    }
    this.word = "";
    this.started = false;
  }

  /** What a command runs when it is a Windows shell (`cmd /c …`, `powershell -c …`), behind a launcher too. */
  private windowsRun(argv: readonly string[]): void {
    const program = programName(argv[0] ?? "");
    if (!WINDOWS_SHELLS.test(program)) return;
    const script = windowsScript(program, argv.slice(1));
    if (script !== null) this.windows(program, script);
  }

  /** The text piped in, read as the reader of it reads it. */
  private readFed(reader: string): void {
    for (const text of this.fed) {
      if (reader === "crontab") looseScan(cronCommands(text), false, this.depth + 1, this.out);
      else if (WINDOWS_SHELLS.test(reader)) this.windows(reader, text);
      else if (FED_COMMANDS.test(reader)) looseScan(text, false, this.depth + 1, this.out);
      else if (CODE_RUNNERS.test(reader)) looseScan(text, true, this.depth + 1, this.out);
    }
  }

  endCommand(separator?: string): void {
    this.endWord();
    const { words, quoted, writes, reads } = this;
    // An empty command (a blank line, `;;`) runs nothing and reads nothing piped to it: read as one, it ends there.
    // Every check below would come to the same, and ten thousand blank lines made them the scan's whole time.
    if (words.length === 0 && writes.length === 0 && reads.length === 0 && quoted.length === 0) {
      this.fed = [];
      this.target = null;
      return;
    }
    const argv = looseArgv(words);
    if (words.length > 0 || writes.length > 0 || reads.length > 0) this.out.push({ raw: words, argv, writes, reads });
    const head = programName(argv[0] ?? "");
    const rawHead = programName(words.find((word) => !ASSIGNMENT.test(word)) ?? "");
    const inner = launched(words, argv);
    this.out.push(...inner);
    this.windowsRun(argv);
    for (const one of inner) this.windowsRun(one.argv);
    // As the Task Scheduler starts it: `"` quotes, `'` is a plain character, as in cmd's text.
    const action = taskAction(argv);
    if (action !== null) this.windows("cmd", action);
    const reader = readerOf(argv, inner);
    // Text piped from `echo` or `printf` into a shell, a code runner or cron: commands too. Only cron's lines open
    // with a schedule (`@reboot`, or five fields) to leave out.
    this.readFed(reader);
    this.fed = separator === "|" && /^(echo|printf)$/.test(head) ? [...quoted, argv.slice(1).join(" ")] : [];
    if (this.code || RUNS_ITS_WORDS.test(reader) || RUNS_ITS_WORDS.test(rawHead)) {
      const asCode = !this.code && CODE_RUNNERS.test(reader);
      for (const script of quoted) looseScan(script, asCode, this.depth + 1, this.out);
    }
    this.words = [];
    this.quoted = [];
    this.writes = [];
    this.reads = [];
    this.target = null;
  }

  /** Reads the shell text, its heredocs already taken out. */
  read(shell: string): void {
    const code = this.code;
    for (let i = 0; i < shell.length; i++) {
      const c = shell[i] as string;
      const next = shell[i + 1];
      if (c === "'" || c === '"') {
        let close = i + 1;
        while (close < shell.length && shell[close] !== c) close += c === '"' && shell[close] === "\\" ? 2 : 1;
        // In double quotes `\\` is one backslash and `\"` a quote, as the shell, Python and JavaScript read them
        // (`cmd //c "rd /s /q \\Users"` runs `rd` on `\Users`, not on a share).
        const between = shell.slice(i + 1, close);
        const inner = c === '"' ? between.replace(/\\([\\"])/g, "$1") : between;
        this.word += inner;
        this.started = true;
        // What `$(…)` and backticks run inside double quotes runs whoever gets the word.
        if (!code && c === '"' && /\$\(|`/.test(inner)) looseScan(inner, false, this.depth + 1, this.out);
        else if (!code || /[\s;&|]/.test(inner)) this.quoted.push(inner);
        i = close;
      } else if (c === "\\") {
        if (i + 1 < shell.length) this.word += next;
        this.started = true;
        i++;
      } else if (c === "$" && next === "{") {
        const brace = shell.indexOf("}", i);
        const stop = brace < 0 ? shell.length : brace;
        this.word += shell.slice(i, stop + 1);
        this.started = true;
        i = stop;
      } else if ((c === "$" || c === "<" || c === ">") && next === "(") {
        this.endCommand();
        i++;
      } else if (c === "&" && next === ">") {
        this.endWord();
        i += shell[i + 2] === ">" ? 2 : 1;
        this.target = "write";
      } else if (c === ">") {
        // A descriptor's number before it (`2>`) is no word.
        if (/^\d+$/.test(this.word)) {
          this.word = "";
          this.started = false;
        } else this.endWord();
        while (shell[i + 1] === ">" || shell[i + 1] === "|") i++;
        // `2>&1`, `>&2`: a descriptor, not a file.
        if (shell[i + 1] === "&" && /[\d-]/.test(shell[i + 2] ?? "")) i += 2;
        else this.target = "write";
      } else if (c === "<") {
        this.endWord();
        if (shell.startsWith("<<<", i)) i += 2;
        else this.target = "read";
      } else if (";&|\n(){}`".includes(c)) {
        this.endCommand(c);
      } else if (c === " " || c === "\t" || c === "\r" || (code && (c === "," || c === "[" || c === "]"))) {
        this.endWord();
      } else {
        this.word += c;
        this.started = true;
      }
    }
    this.endCommand();
  }
}

/**
 * A Windows shell's script (`-Command`'s words, a heredoc, piped text, Claude Code's PowerShell tool's), read into
 * `out`: its commands, and PowerShell's whole text.
 */
export function windowsScan(program: string, script: string, depth: number, out: Loose[]): void {
  const text = windowsText(program, script);
  if (program !== "cmd") out.push({ raw: [], argv: [], writes: [], reads: [], powershell: text });
  looseScan(text, false, depth + 1, out);
}

/**
 * Every command a text may run, read loosely into `out`: lists, pipes, `$(…)`, backticks, a shell's or an
 * interpreter's quoted script, a heredoc fed to one (`code`: the text is Python or JavaScript, where every string may
 * be a command: `os.system("…")`, `subprocess.run(["…"])`). A quoted word given to anything else (a commit message, a
 * remote command for ssh) is a word.
 */
export function looseScan(text: string, code: boolean, depth: number, out: Loose[]): void {
  if (depth > MAX_DEPTH) return;
  const reader = new LooseReader(code, depth, out);
  const { shell, bodies } = code ? { shell: text, bodies: [] } : heredocs(text);
  for (const { runner, body } of bodies) {
    if (SHELL_NAMES.test(runner)) looseScan(body, false, depth + 1, out);
    else if (WINDOWS_SHELLS.test(runner)) reader.windows(runner, body);
    else if (CODE_RUNNERS.test(runner)) looseScan(body, true, depth + 1, out);
  }
  reader.read(shell);
}
