/** What a terminal can show: how many colors, and whether its font has the frame's marks. */

/** Color depth in bits, as Node's and Bun's `getColorDepth` say it: none, 16, 256 or 24-bit color. */
export type Depth = 1 | 4 | 8 | 24;

/** The Windows terminals whose font draws ◆ ◇ ◒ (the old console's doesn't). */
function windowsDrawsMarks(env: Record<string, string | undefined>): boolean {
  if (env.WT_SESSION) return true;
  if (env.TERM_PROGRAM === "vscode") return true;
  if (env.TERMINAL_EMULATOR === "JetBrains-JediTerm") return true;
  return env.TERM === "xterm-256color" || env.TERM === "alacritty";
}

/**
 * Whether the terminal's font has the frame's marks. Elsewhere only the Linux console lacks them; on Windows only the
 * terminals known to have them do.
 */
export function unicodeTerminal(env: Record<string, string | undefined>, platform: string): boolean {
  return platform === "win32" ? windowsDrawsMarks(env) : env.TERM !== "linux";
}
