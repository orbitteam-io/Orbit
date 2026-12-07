import { type ModelMessage, modelProvider } from "@cyryx-orbit/providers";
import { REQUEST_APPROVAL_TOOL } from "../approval-requests";
import { ASK_CHOICES_TOOL, SHOW_BLOCK_TOOL, START_POLL_TOOL } from "../blocks";
import { ASK_PERSON_TOOL, DESKTOP_ASK_PERSON_TOOL } from "../browser/handoff";
import { ASK_AGENT_TOOL } from "../consultations";
import { EXPAND_TOOL } from "../context/tools";
import { cutText, cutTextEnd } from "../format";
import { ASK_USER_TOOL } from "../questions";
import { REQUEST_SECRET_TOOL } from "../secrets";
import { LOAD_SKILL_TOOL } from "../skill-tools";
import { REQUEST_PERMISSION_TOOL } from "../tools/permission";

/** The tool steps (a call and its results) at the end of a run that always read whole. */
export const KEEP_TOOL_STEPS = 4;
/** The cut moves this many steps at once, so the history a model cached changes once per move rather than per step. */
const TOOL_STEP_ANCHOR = 4;
/** An older result past this reads as its start and its end, with the id `expand` reopens it by. */
export const LONG_OLD_RESULT = 1500;
const OLD_RESULT_HEAD = 500;
/** Enough of the end that an envelope's closing marker (`untrustedBlock`) stays. */
const OLD_RESULT_TAIL = 100;
/** An older call whose arguments are past this has its long strings cut. */
export const LONG_OLD_INPUT = 1500;
const LONG_INPUT_STRING = 300;
const INPUT_STRING_HEAD = 200;

/** Where a person's decision or answer, another agent's answer, or a skill's instructions come back: always whole. */
const READ_WHOLE = new Set([
  ASK_USER_TOOL,
  ASK_PERSON_TOOL,
  DESKTOP_ASK_PERSON_TOOL,
  ASK_AGENT_TOOL,
  LOAD_SKILL_TOOL,
  ASK_CHOICES_TOOL,
  SHOW_BLOCK_TOOL,
  START_POLL_TOOL,
  REQUEST_APPROVAL_TOOL,
  REQUEST_PERMISSION_TOOL,
  REQUEST_SECRET_TOOL,
]);

/** Every long string in a call's arguments, at any depth, cut to its start with the note that reopens it. */
function cutLongStrings(value: unknown, id: string): unknown {
  if (typeof value === "string") {
    if (value.length <= LONG_INPUT_STRING) return value;
    const more = value.length - INPUT_STRING_HEAD;
    return `${cutText(value, INPUT_STRING_HEAD)}[… cut: ${more} more characters; expand ${id} reopens the call]`;
  }
  if (Array.isArray(value)) return value.map((item) => cutLongStrings(item, id));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cutLongStrings(item, id)]));
  }
  return value;
}

const reopensWhole = (id: string) => `expand ${id} reopens it whole]`;

/** The tool results `view` (`cutOldToolSteps`) shows cut. */
export const cutResultIds = (view: ModelMessage[]) => {
  const ids = new Set<string>();
  for (const message of view) {
    if (typeof message.content === "string") continue;
    for (const block of message.content) {
      if (block.type === "tool_result" && block.content.endsWith(reopensWhole(block.toolUseId)))
        ids.add(block.toolUseId);
    }
  }
  return ids;
};

/** Where each assistant message with calls sits. */
const stepStarts = (messages: ModelMessage[]) =>
  messages.flatMap((message, index) =>
    message.role === "assistant" &&
    typeof message.content !== "string" &&
    message.content.some((block) => block.type === "tool_use")
      ? [index]
      : [],
  );

/**
 * What a model that can `expand` reads of a run: calls and results older than the last `KEEP_TOOL_STEPS` steps (up to
 * `TOOL_STEP_ANCHOR - 1` more) cut, each with the id `expand` reopens it whole by. Errors, answers and skills
 * (`READ_WHOLE`), short ones, what people and the agent wrote, and pictures are never cut. It depends on the messages
 * alone: the same history gives the same bytes.
 */
export function cutOldToolSteps(messages: ModelMessage[], tools: readonly { name: string }[]): ModelMessage[] {
  if (!tools.some((tool) => tool.name === EXPAND_TOOL)) return messages;
  const steps = stepStarts(messages);
  const cutSteps = Math.floor(Math.max(0, steps.length - KEEP_TOOL_STEPS) / TOOL_STEP_ANCHOR) * TOOL_STEP_ANCHOR;
  if (cutSteps === 0) return messages;
  const end = steps[cutSteps] as number;
  const calls = new Map<string, { name: string; cut: boolean }>();
  return messages.map((message, index) => {
    if (typeof message.content === "string" || (index >= end && message.role === "assistant")) return message;
    let changed = false;
    const content = message.content.map((block) => {
      if (block.type === "tool_use") {
        const cut = index < end && !READ_WHOLE.has(block.name);
        calls.set(block.id, { name: block.name, cut });
        if (!cut || JSON.stringify(block.input).length <= LONG_OLD_INPUT) return block;
        changed = true;
        return { ...block, input: cutLongStrings(block.input, block.id) as Record<string, unknown> };
      }
      if (block.type !== "tool_result") return block;
      const call = calls.get(block.toolUseId);
      if (!call?.cut || block.isError || block.content.length <= LONG_OLD_RESULT) return block;
      changed = true;
      const length = block.content.length;
      const head = cutText(block.content, OLD_RESULT_HEAD);
      const tail = cutTextEnd(block.content, OLD_RESULT_TAIL);
      const left = length - OLD_RESULT_HEAD - OLD_RESULT_TAIL;
      // The note comes after the end, outside any envelope (`untrustedBlock`): ours, not the data's.
      const note = `[Cut: ${left} of this ${call.name} result's ${length} characters, in the middle; ${reopensWhole(block.toolUseId)}`;
      return { ...block, content: `${head}\n[…]\n${tail}\n${note}` };
    });
    return changed ? { ...message, content } : message;
  });
}

/**
 * What an API brain's call sends: `cutOldToolSteps`, but on Claude's own API the history as sent. There a thinking
 * block is read back only while every byte before it is unchanged, so each move of the cut dropped every later
 * thinking block of the run (`prefix_binding_mismatch`) and wrote the history after the cut to the cache again;
 * `fitContextWindow` still keeps the run inside the window.
 */
export const sentToolSteps = (messages: ModelMessage[], tools: readonly { name: string }[], model: string) =>
  modelProvider(model) === "anthropic" ? messages : cutOldToolSteps(messages, tools);
