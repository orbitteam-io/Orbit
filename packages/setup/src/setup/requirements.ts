/** What the agents need installed on this machine, and the installer run that adds what is missing (ADR 0153 §6). */
import { isOneOf } from "./basics";

export const REQUIREMENTS = ["browser", "desktop", "claude", "codex"] as const;
export type Requirement = (typeof REQUIREMENTS)[number];

/** Reads `--requirements`: `all`, `none`, or a comma-separated subset (returned in canonical order); null otherwise. */
export function parseRequirements(text: string): Requirement[] | null {
  const value = text.trim().toLowerCase();
  if (value === "all") return [...REQUIREMENTS];
  if (value === "none") return [];
  const named = value.split(",").map((item) => item.trim());
  for (const item of named) if (!isOneOf(item, REQUIREMENTS)) return null;
  return REQUIREMENTS.filter((id) => named.includes(id));
}

export interface RequirementCheck {
  id: Requirement;
  /** The name people know it by. */
  label: string;
  present: boolean;
  /** Installed anyway by the computer's own installer in system mode (`--system --desktop`), so never asked about. */
  withComputer: boolean;
}

const CLAUDE_LABEL = "Claude Code (for agents that think with a Claude plan)";
const CODEX_LABEL = "Codex (for agents that think with a ChatGPT plan)";

/**
 * Looks for each requirement where the runner will look for it. On Linux: the browser (Google Chrome, or Chromium on
 * ARM, where Google ships no Chrome), the screen packages, and Claude Code and Codex on an agent's PATH. On a Mac only
 * Claude Code and Codex matter, in ~/.local/bin (where their installers put them) or Homebrew's folders: agents there
 * work as the person and use the person's browser.
 */
export function checkRequirements(m: {
  mac: boolean;
  simple: boolean;
  arch: string;
  exists: (path: string) => boolean;
  home?: string;
}): RequirementCheck[] {
  const found = (paths: string[]) => paths.some((path) => m.exists(path));
  const cli = (id: "claude" | "codex", paths: string[]): RequirementCheck => ({
    id,
    label: id === "claude" ? CLAUDE_LABEL : CODEX_LABEL,
    present: found(paths),
    withComputer: false,
  });

  if (m.mac) {
    const macPaths = (name: string) => {
      const paths = m.home ? [`${m.home}/.local/bin/${name}`] : [];
      paths.push(`/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`);
      return paths;
    };
    return [cli("claude", macPaths("claude")), cli("codex", macPaths("codex"))];
  }

  const arm = m.arch === "arm64";
  const browserPaths = ["/opt/google/chrome/chrome"];
  if (arm) browserPaths.push("/usr/bin/chromium", "/snap/bin/chromium");
  return [
    {
      id: "browser",
      label: arm
        ? "Chromium (the agents' browser; Google makes no Chrome for Linux on ARM)"
        : "Google Chrome (the agents' browser)",
      present: found(browserPaths),
      withComputer: !m.simple,
    },
    {
      id: "desktop",
      label: "A screen for each agent (Xtigervnc and XFCE, about 300 MB)",
      present: found(["/usr/bin/Xtigervnc"]) && found(["/usr/bin/xfce4-session"]),
      withComputer: !m.simple,
    },
    cli("claude", ["/usr/local/bin/claude", "/usr/bin/claude"]),
    cli("codex", ["/usr/local/bin/codex", "/usr/bin/codex"]),
  ];
}

/** The ones worth asking about: missing, and not brought along by the computer's installer. */
export function askableRequirements(checks: RequirementCheck[]): RequirementCheck[] {
  return checks.filter((check) => !check.present && !check.withComputer);
}
