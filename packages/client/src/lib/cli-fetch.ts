import type { TFunction } from "i18next";
import type { CliFetch, Machine } from "../api/types";
import { CLI_PROGRAMS } from "./activity";
import type { PlanGate } from "./no-ai";

/**
 * A computer fetching a coding CLI's pinned build by itself (ADR 0228 §6), as both apps word it: "Preparando o Claude
 * Code no MacBook… 45%" while it comes, and why when it failed (with "Tentar de novo" beside it). Null once it is
 * ready, or when nothing was fetched.
 */
export interface CliFetchLine {
  text: string;
  /** How far, 0–100; null while its size isn't known (and on a failure). */
  percent: number | null;
  failed: boolean;
  /** While it comes: why it downloads, that it's once, and that what needs it waits for it. */
  why?: string;
}

export function cliFetchLine(
  t: TFunction,
  fetch: CliFetch | null | undefined,
  cli: string,
  computer: string,
): CliFetchLine | null {
  if (!fetch || fetch.state === "ready") return null;
  const program = CLI_PROGRAMS[cli] ?? cli;
  if (fetch.state === "fetching") {
    const percent = fetch.total ? Math.min(100, Math.floor(((fetch.done ?? 0) / fetch.total) * 100)) : null;
    const key = percent === null ? "connectAi.cliFetch.preparing" : "connectAi.cliFetch.preparingPct";
    return {
      text: t(key, { program, computer, percent: percent ?? 0 }),
      percent,
      failed: false,
      why: t("connectAi.cliFetch.why", { program, computer }),
    };
  }
  return {
    text: t(`connectAi.cliFetch.failed.${fetch.reason ?? "failed"}`, { program, computer }),
    percent: null,
    failed: true,
  };
}

/**
 * Which fetch to show for `cli` on a computer: Claude Code on Windows waits for Git for Windows first (its shell there),
 * so its fetch shows while it isn't ready; else the CLI's own.
 */
export function shownFetch(machine: { os: string; cliFetch?: Partial<Record<string, CliFetch>> | null }, cli: string) {
  const git = machine.cliFetch?.git;
  return cli === "claude" && machine.os === "windows" && git && git.state !== "ready" ? "git" : cli;
}

/**
 * The workspace's own computer still bringing a plan's program (`cli`), and not past the wait (ADR 0228 §6, addendum
 * of 2026-12-08): the server asks its runner at its hello, so a plan's panel shows the download (`cliFetchLine`)
 * instead of a line that only says to wait.
 */
export function managedFetching(
  gate: PlanGate,
  row: Pick<Machine, "kind" | "online" | "cliFetch"> | null | undefined,
  cli: string | undefined,
): boolean {
  if (!cli || row?.kind !== "managed" || !row.online) return false;
  if (gate.state !== "unsupported" || gate.overdue) return false;
  if (gate.reason !== "not_installed" && gate.reason !== "cli_outdated") return false;
  return row.cliFetch?.[cli]?.state !== "ready";
}

/**
 * Before its first progress frame lands the download is already asked for: shown as starting (no size yet), never as
 * nothing, so its progress moves from the first second.
 */
export function withFetchStarted<M extends Pick<Machine, "cliFetch">>(row: M, cli: string | undefined): M {
  if (!cli || row.cliFetch?.[cli]) return row;
  return { ...row, cliFetch: { ...row.cliFetch, [cli]: { state: "fetching", version: "", done: 0, total: null } } };
}
