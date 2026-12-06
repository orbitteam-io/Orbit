/**
 * How the command policy reads a shell line (ADR 0029): words, operators and simple commands, the way a POSIX shell
 * splits them. Anything that would need the shell itself to expand (substitutions, variables, groups, heredocs,
 * background jobs) makes the reader give up, and the policy then treats the line as something it can't follow.
 */

/** A word of a line, or one of the operators between words. */
export type Word = { text: string; op?: undefined } | { text: string; op: "pipe" | "list" | "redirect" | "input" };

/** One command of a line, between pipes and list operators. */
export interface Simple {
  argv: string[];
  /** Files written by `>`/`>>` (not `/dev/null`, not `2>&1`). */
  writes: string[];
  /** Files read by `<`. */
  reads: string[];
  /** Its input is the output of the command before it (`… | sh`). */
  piped?: true;
}

/** Characters that start an expansion or a group, which the reader never follows. */
const EXPANDS = new Set(["$", "`", "(", ")", "{", "}"]);

const isDigit = (c: string | undefined) => c !== undefined && c.length === 1 && c >= "0" && c <= "9";

/** The inside of a double-quoted string from `from` to its closing quote, or null when it expands or never closes. */
function doubleQuoted(line: string, from: number): { text: string; close: number } | null {
  let text = "";
  let at = from;
  while (at < line.length && line[at] !== '"') {
    const ch = line[at] as string;
    if (ch === "$" || ch === "`") return null;
    if (ch === "\\" && at + 1 < line.length) {
      at += 1;
      // A line continuation inside the quotes disappears, like outside them.
      if (line[at] !== "\n") text += line[at];
    } else text += ch;
    at += 1;
  }
  return at < line.length ? { text, close: at } : null;
}

/**
 * Shell words with quotes removed and operators split out, as the shell reads
 * them: a line continuation (a backslash before a newline) is dropped, and a
 * comment (a word opening with `#`) is left out to its line's end (`seen.comment`
 * says one was). `null` when the line uses anything we don't follow: command
 * substitution, process substitution, variables, globs into hidden expansions,
 * heredocs, `&` jobs.
 */
export function shellWords(line: string, seen?: { comment?: boolean }): Word[] | null {
  const words: Word[] = [];
  let text = "";
  // A word can be empty and still be a word (`''`), so whether one is open is kept apart from its text.
  let open = false;
  const close = () => {
    if (open) words.push({ text });
    text = "";
    open = false;
  };
  const operator = (sign: string, op: NonNullable<Word["op"]>) => words.push({ text: sign, op });

  let at = 0;
  while (at < line.length) {
    const ch = line[at] as string;
    const next = line[at + 1];
    if (ch === "'") {
      const end = line.indexOf("'", at + 1);
      if (end < 0) return null;
      text += line.slice(at + 1, end);
      open = true;
      at = end + 1;
    } else if (ch === '"') {
      const quoted = doubleQuoted(line, at + 1);
      if (!quoted) return null;
      text += quoted.text;
      open = true;
      at = quoted.close + 1;
    } else if (ch === "\\") {
      if (next === undefined) return null;
      // Before a newline it joins two lines and the word (or the gap between two) goes on, so a `#` right after it
      // still opens a comment.
      if (next !== "\n") {
        text += next;
        open = true;
      }
      at += 2;
    } else if (EXPANDS.has(ch)) {
      return null;
    } else if (ch === " " || ch === "\t") {
      close();
      at += 1;
    } else if (ch === "\n" || ch === ";") {
      close();
      operator(";", "list");
      at += 1;
    } else if (ch === "|") {
      close();
      if (next === "&") return null;
      if (next === "|") operator("||", "list");
      else operator("|", "pipe");
      at += next === "|" ? 2 : 1;
    } else if (ch === "&") {
      if (next === "&") {
        close();
        operator("&&", "list");
        at += 2;
      } else if (next === ">") {
        close();
        const sign = line[at + 2] === ">" ? "&>>" : "&>";
        operator(sign, "redirect");
        at += sign.length;
      } else if (text === "" && words.at(-1)?.op === "redirect" && isDigit(next)) {
        // `2>&1`: one output joined to another, which writes nothing new.
        words.push({ text: `&${next}` });
        at += 2;
      } else return null; // a background job
    } else if (ch === ">" || ch === "<") {
      if (ch === "<" && next === "<") return null; // a heredoc or a herestring
      // A lone digit right before it is the descriptor it redirects (`2>`), not a word of the command.
      const fd = isDigit(text) ? text : "";
      if (fd) {
        text = "";
        open = false;
      } else close();
      if (ch === "<") {
        operator("<", "input");
        at += 1;
      } else {
        const twice = next === ">";
        operator(`${fd}${twice ? ">>" : ">"}`, "redirect");
        at += twice ? 2 : 1;
      }
    } else if (ch === "#" && !open) {
      // A comment runs to its line's end, quotes and all (read as words, `ls #'` would open a quote that hid the next
      // lines, which the shell runs). The newline after it still ends the command.
      if (seen) seen.comment = true;
      const eol = line.indexOf("\n", at);
      if (eol < 0) break;
      at = eol;
    } else {
      text += ch;
      open = true;
      at += 1;
    }
  }
  close();
  return words;
}

/** What may follow a character for it to still be inside a word, for telling where a comment can start. */
const BREAKS_WORD = /[\s;&|<>()]/;

/**
 * A script's command lines as its shell reads them, quotes kept: a line continuation (a backslash before a newline)
 * joins two lines, a comment (a word opening with `#`) is left out to its line's end, and a newline inside quotes
 * stays in its line. A quote left open takes the rest of the script, which then reads as nothing plain (`shellWords`).
 * Blank lines are left out.
 */
export function shellLines(script: string): string[] {
  const lines: string[] = [];
  let line = "";
  let inWord = false;
  let at = 0;
  while (at < script.length) {
    const ch = script[at] as string;
    if (ch === "\\") {
      if (script[at + 1] !== "\n") {
        line += script.slice(at, at + 2);
        inWord = true;
      }
      at += 2;
    } else if (ch === "'" || ch === '"') {
      let end = at + 1;
      while (end < script.length && script[end] !== ch) end += ch === '"' && script[end] === "\\" ? 2 : 1;
      line += script.slice(at, end + 1);
      inWord = true;
      at = end + 1;
    } else if (ch === "#" && !inWord) {
      const eol = script.indexOf("\n", at);
      if (eol < 0) break;
      at = eol;
    } else if (ch === "\n") {
      lines.push(line);
      line = "";
      inWord = false;
      at += 1;
    } else {
      line += ch;
      inWord = !BREAKS_WORD.test(ch);
      at += 1;
    }
  }
  lines.push(line);
  return lines.filter((each) => each.trim());
}

/** `FOO=1 cmd`: an environment assignment in front of a command, which the policy doesn't follow. */
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

const freshCommand = (piped: boolean): Simple =>
  piped ? { argv: [], writes: [], reads: [], piped: true } : { argv: [], writes: [], reads: [] };

/** The simple commands of a line (pipelines and lists split), or null when it can't be followed. */
export function simpleCommands(line: string): Simple[] | null {
  const words = shellWords(line);
  if (!words) return null;
  const commands: Simple[] = [];
  let current = freshCommand(false);
  for (let at = 0; at < words.length; at++) {
    const word = words[at] as Word;
    if (word.op === "pipe" || word.op === "list") {
      // An operator with no command before it (`| ls`, `ls ;; ls`) isn't a line we follow.
      if (current.argv.length === 0) return null;
      commands.push(current);
      current = freshCommand(word.op === "pipe");
    } else if (word.op === "redirect" || word.op === "input") {
      at += 1;
      const target = words[at];
      if (!target || target.op) return null;
      if (word.op === "input") current.reads.push(target.text);
      else if (!/^&\d$/.test(target.text) && target.text !== "/dev/null") current.writes.push(target.text);
    } else current.argv.push(word.text);
  }
  if (current.argv.length === 0) return commands.length ? null : [];
  commands.push(current);
  return commands.some((command) => ASSIGNMENT.test(command.argv[0] ?? "")) ? null : commands;
}
