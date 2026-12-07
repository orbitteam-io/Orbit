import { cutText } from "../format";
import { canonicalJson } from "../tools/json-schema";
import { STUCK, type StepPrint, type StuckSign, type StuckState } from "./kinds";

type Call = { name: string; input: unknown; content: string; isError: boolean };

/** A result as compared: spacing and numbers (times, ids, counters) don't count. */
const normalized = (text: string) => text.replace(/\d+/g, "#").replace(/\s+/g, " ").trim();

/** A short fingerprint of a text. */
const fingerprint = (text: string) => Bun.hash(text).toString(36);

/** A step's fingerprints and what the judge reads of it; `seen` holds the outcomes of the steps remembered before. */
function printStep(turn: number, calls: Call[], seen: ReadonlySet<string>): StepPrint {
  const outcomes = calls.map((call) =>
    fingerprint(canonicalJson([call.name, call.input ?? null, normalized(call.content)])),
  );
  const failures = calls.filter((call) => call.isError).map((call) => normalized(call.content));
  const step = {
    turn,
    call: fingerprint(canonicalJson(calls.map((call) => [call.name, call.input ?? null]))),
    outcomes,
  } as StepPrint;
  // In this order: what remembers the step keeps it as JSON.
  if (failures.length > 0) step.error = fingerprint(failures.sort().join("\n"));
  step.stale = outcomes.every((outcome) => seen.has(outcome));
  step.said = calls.map((call) => {
    const said: StepPrint["said"][number] = {
      tool: call.name,
      input: cutText(canonicalJson(call.input ?? {}), 200),
      result: cutText(call.content, 300),
    };
    if (call.isError) said.failed = true;
    return said;
  });
  return step;
}

/** Which sign of repetition the evidence shows, the strongest first; null for none. */
function signOf(evidence: StepPrint[], step: StepPrint): StuckSign | null {
  const last = (n: number) => (evidence.length >= n ? evidence.slice(-n) : null);
  if (last(STUCK.sameCall)?.every((s) => s.call === step.call)) return "same_call";
  if (step.error && evidence.filter((s) => s.error === step.error).length >= STUCK.sameError) return "same_error";
  if (last(STUCK.failing)?.every((s) => s.said.every((call) => call.failed))) return "failing";
  if (last(STUCK.nothingNew)?.every((s) => s.stale)) return "nothing_new";
  return null;
}

/** Remembers a step and says what repeats in the evidence since the last verdict, if anything. */
export function noteStep(
  state: StuckState | undefined,
  turn: number,
  calls: Call[],
): { state: StuckState; sign: StuckSign | null } {
  const before = state?.steps ?? [];
  const seen = new Set(before.flatMap((s) => s.outcomes));
  const step = printStep(turn, calls, seen);
  const next: StuckState = { ...state, since: state?.since ?? 0, steps: [...before, step].slice(-STUCK.window) };
  const evidence = next.steps.filter((s) => s.turn > next.since);
  return { state: next, sign: signOf(evidence, step) };
}
