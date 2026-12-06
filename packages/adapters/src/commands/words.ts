/** Small readings of a command's words that several of the policy's rules share. */

/**
 * A program as the system finds it: the last part of its path (either separator), in lower case (Windows' and macOS's
 * file systems ignore case), without Windows' `.exe`, `.com`, `.cmd` or `.bat` (`C:\Windows\System32\REG.exe` → `reg`).
 */
export function programName(word: string): string {
  const last = word.split(/[\\/]/).pop() ?? word;
  return last.toLowerCase().replace(/\.(exe|com|cmd|bat)$/, "");
}

/** gh options that point it at another repository or host, wherever they sit in the command. */
const GH_TARGET_OPTIONS = new Set(["-R", "--repo", "--hostname"]);
const GH_TARGET_GLUED = /^--(repo|hostname)=|^-R./;

/**
 * gh's words without those options, in each form gh takes (`-R a/b`, `--repo=a/b`, `-Ra/b`), so that
 * `gh pr -Ra/b merge 1` reads as the merge it is.
 */
export function ghArgs(args: readonly string[]): string[] {
  const kept: string[] = [];
  for (let at = 0; at < args.length; at++) {
    const word = args[at] as string;
    if (GH_TARGET_OPTIONS.has(word)) at += 1;
    else if (!GH_TARGET_GLUED.test(word)) kept.push(word);
  }
  return kept;
}

/**
 * A Windows shell's text as the loose scan reads it: a backslash is part of a path, not an escape; cmd's `^` escapes
 * the next character and its `'` is a plain one; PowerShell's backtick escapes (`r^eg` and `re`g` both run `reg`).
 * Either escape at a line's end continues the line, which then reads as one.
 */
export function windowsText(program: string, text: string): string {
  const cmd = program === "cmd";
  return text
    .replaceAll("\\", "/")
    .replace(cmd ? /\^\r?\n/g : /`\r?\n/g, " ")
    .replace(cmd ? /[\^']/g : /`/g, "");
}
