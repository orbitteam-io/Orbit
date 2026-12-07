import {
  contextWindowOf,
  contextWindowWithin,
  type ModelMessage,
  type SystemBlock,
  type ToolSpec,
  textOf,
} from "@cyryx-orbit/providers";
import { cutText } from "../format";
import type { Judge } from "../judge";
import {
  CHARS_PER_TOKEN,
  contextBudgetTokens,
  estimateRequestTokens,
  hasToolResult,
  lastMatching,
  MAX_CONTEXT_TOKENS,
} from "./estimate";
import {
  compactToolResults,
  pickRemovals,
  removableToolResults,
  savedChars,
  type ToolResultCandidate,
} from "./removal";

/** The judge answers within this, or the oldest results go first. */
export const CONTEXT_BUDGET_TIMEOUT_MS = 1500;
/** The most results the judge is asked about (the largest); the rest go last, the oldest first. */
const MAX_JUDGED = 40;

/** What a compaction did, for the run's `context` step. */
export interface ContextBudgetReport {
  windowTokens: number;
  budgetTokens: number;
  /** Estimated input tokens before and after. */
  estimatedTokens: number;
  afterTokens: number;
  removed: number;
  removedChars: number;
  /** Who picked: the judge, why it fell back to the oldest first ("timeout", "error", "none"), or "all" (every old result had to go). */
  source: "judge" | "timeout" | "error" | "none" | "all";
  /** The removed results' probabilities (the judge's only). */
  scores?: Record<string, number>;
  /** Still past the budget with every old result gone: the call goes as it is. */
  fits: boolean;
}

/** What the person asked: `task`, else the latest message a person wrote (a tool result is not one). */
function taskOf(messages: ModelMessage[], task: string | undefined): string {
  if (task?.trim()) return task;
  const written = (message: ModelMessage) =>
    message.role === "user" && !hasToolResult(message) && textOf(message.content).trim() !== "";
  const index = lastMatching(messages, written);
  return index >= 0 ? textOf((messages[index] as ModelMessage).content) : "";
}

/** One calibrated question per result: does the agent still need it to finish? */
function neededQuestion(candidate: ToolResultCandidate) {
  return {
    type: "noul" as const,
    instructions: `An AI agent is working on \`task\` for a person; \`now\` is what it said last. Earlier in this run it called a tool and got the result below. Does it still need this result in front of it to finish the task? Tool: ${candidate.name} ${cutText(JSON.stringify(candidate.input), 300)}. Result (${candidate.chars} chars, start): ${candidate.excerpt}`,
    criteria: {
      true: "It still needs it: what it is doing now builds on this result, or its answer depends on details only this result has.",
      false: "It no longer needs it: the step it served is done, or it was not useful.",
    },
  };
}

/** A probability to three decimals; an unanswered one reads as needed, as an unscored result in `pickRemovals`. */
const rounded = (probability: number | undefined) => Math.round((probability ?? 1) * 1000) / 1000;

/**
 * The judge's scores for the largest `MAX_JUDGED` results, all in one request; null when it doesn't answer in time
 * or fails.
 */
async function scoreToolResults(
  judge: Judge,
  input: {
    orgId: string;
    agentId?: string;
    runId?: string;
    task: string;
    now: string;
    candidates: ToolResultCandidate[];
    timeoutMs?: number;
  },
): Promise<{ scores: Record<string, number> | null; source: "judge" | "timeout" | "error" }> {
  const judged = [...input.candidates].sort((a, b) => b.chars - a.chars).slice(0, MAX_JUDGED);
  const questions = Object.fromEntries(judged.map((candidate, index) => [`r${index}`, neededQuestion(candidate)]));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), input.timeoutMs ?? CONTEXT_BUDGET_TIMEOUT_MS);
  });
  try {
    const asked = judge.ask({
      orgId: input.orgId,
      agentId: input.agentId,
      runId: input.runId,
      kind: "context_budget",
      calibrated: true,
      state: { task: cutText(input.task, 2000), now: cutText(input.now, 1500) },
      questions,
    });
    const answers = await Promise.race([asked, late]);
    if (answers === "timeout") return { scores: null, source: "timeout" };
    const scores: Record<string, number> = {};
    for (const [index, candidate] of judged.entries())
      scores[candidate.toolUseId] = rounded(answers[`r${index}`]?.noul);
    return { scores, source: "judge" };
  } catch {
    return { scores: null, source: "error" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The next model call's request fitted into the model's window: null when it fits already (or nothing can go), else
 * the compacted messages and what was done. Only here, past the budget, is the judge asked.
 */
export async function fitContextWindow(
  judge: Judge | null | undefined,
  input: {
    orgId: string;
    /** The agent and run, for the judge's usage record. */
    agentId?: string;
    runId?: string;
    model: string;
    /** In place of the catalog's window (tests). */
    windowTokens?: number;
    /** The agent's limit (`agents.context_tokens`): the most input it reads, in place of `MAX_CONTEXT_TOKENS`. */
    limitTokens?: number | null;
    maxOutputTokens: number;
    system: SystemBlock[];
    messages: ModelMessage[];
    tools?: Pick<ToolSpec, "name" | "description" | "inputSchema">[];
    /** What the run answers (its trigger); the latest message a person wrote when empty. */
    task?: string;
    timeoutMs?: number;
  },
): Promise<{ messages: ModelMessage[]; removed: Set<string>; report: ContextBudgetReport } | null> {
  const modelWindow = input.windowTokens ?? contextWindowOf(input.model);
  const windowTokens = contextWindowWithin(modelWindow, input.limitTokens);
  // The agent's limit caps what it reads; the output is kept out of the model's window, not out of that limit.
  const readsAtMost = input.limitTokens && input.limitTokens > 0 ? input.limitTokens : MAX_CONTEXT_TOKENS;
  const budgetTokens = contextBudgetTokens(modelWindow, input.maxOutputTokens, readsAtMost);
  const estimatedTokens = estimateRequestTokens(input);
  if (estimatedTokens <= budgetTokens) return null;
  const candidates = removableToolResults(input.messages);
  if (candidates.length === 0) return null;
  const needChars = (estimatedTokens - budgetTokens) * CHARS_PER_TOKEN;
  let scores: Record<string, number> | null = null;
  let source: ContextBudgetReport["source"];
  const savedByAll = candidates.reduce((sum, candidate) => sum + savedChars(candidate), 0);
  if (savedByAll <= needChars) source = "all";
  else if (!judge) source = "none";
  else {
    const said = input.messages[lastMatching(input.messages, (message) => message.role === "assistant")];
    const judged = await scoreToolResults(judge, {
      orgId: input.orgId,
      agentId: input.agentId,
      runId: input.runId,
      task: taskOf(input.messages, input.task),
      now: said ? textOf(said.content) : "",
      candidates,
      timeoutMs: input.timeoutMs,
    });
    scores = judged.scores;
    source = judged.source;
  }
  const ids = pickRemovals(candidates, needChars, scores);
  const removed = new Set(ids);
  const messages = compactToolResults(input.messages, removed);
  const afterTokens = estimateRequestTokens({ ...input, messages });
  const report: ContextBudgetReport = {
    windowTokens,
    budgetTokens,
    estimatedTokens,
    afterTokens,
    removed: ids.length,
    removedChars: candidates.reduce(
      (sum, candidate) => (removed.has(candidate.toolUseId) ? sum + candidate.chars : sum),
      0,
    ),
    source,
  } as ContextBudgetReport;
  const judgedScores = scores;
  if (judgedScores) report.scores = Object.fromEntries(ids.map((id) => [id, judgedScores[id] ?? 1]));
  report.fits = afterTokens <= budgetTokens;
  return { messages, removed, report };
}
