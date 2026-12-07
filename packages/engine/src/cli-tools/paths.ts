const slashes = (text: string) => text.trim().replace(/\\/g, "/");

/**
 * `path` as it reads from the folder the CLI works in (`cwd`, relative to the agent's own folder: a code session's
 * worktree). Anywhere else on the computer only its last three parts show, since a whole absolute path names people's
 * folders.
 */
export function workingPath(path: string, cwd = ""): string {
  const at = slashes(path);
  const folder = slashes(cwd)
    .replace(/^\.?\/+/, "")
    .replace(/\/+$/, "");
  if (folder) {
    const inside = at.lastIndexOf(`/${folder}/`);
    if (inside >= 0) return at.slice(inside + folder.length + 2) || ".";
    if (at === folder || at.endsWith(`/${folder}`)) return ".";
    if (at.startsWith(`${folder}/`)) return at.slice(folder.length + 1);
  }
  if (at.startsWith("./")) return at.slice(2);
  if (!/^(?:\/|~\/|[A-Za-z]:\/)/.test(at)) return at;
  const parts = at.split("/").filter(Boolean);
  return parts.length > 3 ? `…/${parts.slice(-3).join("/")}` : at;
}

/** A command on one line: its first line, with "…" when more follow. */
export function commandLine(command: string): string {
  const lines = command.split("\n").filter((line) => line.trim());
  const firstLine = (lines[0] ?? "").replace(/\s+/g, " ").trim();
  return lines.length > 1 ? `${firstLine} …` : firstLine;
}
