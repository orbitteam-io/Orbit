import type { PubSub } from "@cyryx-orbit/adapters";
import { holdStepWords, publishChannelEvent, STEP_HELD_MAX, takeStepWords } from "../events";
import type { AgentRun } from "../runs";
import { scrubSignIns } from "../tool-detail";

/** Model text this long is read as the answer: what it writes before a tool call ("I need the inbox id") is shorter. */
const WORKING_TEXT_MAX = 280;

/**
 * A model call's text as it comes, kept here: none of it goes out live (ADR 0010), so the reply shows whole, once, when
 * it is posted, and nothing on screen appears and then changes. The apps hear only that it writes (`agent.typing`, at
 * the call's first text) and the first sentence before each call, as that call's step line (`takeStepWords`).
 */
export function createTurnText(
  pubsub: PubSub,
  run: AgentRun,
  /** Where the run answers, read at each event: a computer brain's turn can move mid-way. */
  where: { channelId: string; threadId: string | null; agentId: string; runId: string },
  first: {
    onFirst?: () => void;
    /** Background work (a routine's run): it holds no conversation, so not even "escrevendo" shows. */
    quiet?: boolean;
    /** The right hand's (`scrubSignIns`): a sign-in or a key never reaches a step line. */
    scrub?: boolean;
  },
) {
  let started = false;
  let all = "";
  /** The stretches read as the answer so far, and where the current one starts in `all`. */
  let kept = "";
  let openAt = 0;
  const showable = (final: boolean) => {
    const open = all.slice(openAt);
    return final || open.trim().length >= WORKING_TEXT_MAX ? kept + open : kept;
  };
  const scrubbed = (text: string) => (first.scrub ? scrubSignIns(text, "••••").text : text);
  /** When each piece arrived: [ms, length of `all` once it was added]. */
  const marks: [number, number][] = [];
  /**
   * Where a call the brain ran inside its turn ended: [ms, length of `all` then]. A computer brain's turn spans many
   * model calls; the text of each is a stretch of its own, and one may stop mid-sentence for a call and be written
   * again after it. Nothing posted ever glues them.
   */
  const breaks: [number, number][] = [];
  /** The turn's text cut at those calls, each stretch trimmed, empty ones left out. */
  const stretches = () => {
    const out: string[] = [];
    let from = 0;
    for (const cut of [...breaks.map(([, at]) => at), all.length]) {
      const piece = all.slice(from, cut).trim();
      if (piece) out.push(piece);
      from = cut;
    }
    return out;
  };
  let pending: Promise<void> = Promise.resolve();
  /** The notes its API kept apart from its text this turn (`note`): narration, as text before a call is. */
  const notes: string[] = [];
  return {
    /** A note it wrote between its calls (`BrainEvent` `note`): the next call's step line, never the reply. */
    note(text: string) {
      notes.push(text);
      if (!first.quiet) holdStepWords(run.id, scrubbed(text.slice(0, STEP_HELD_MAX)));
    },
    /** This turn's notes, as one stretch of narration. */
    notes: () => notes.join("\n\n"),
    push(text: string) {
      if (text && !started) {
        started = true;
        first.onFirst?.();
        // Published in order: the apps say it writes, its words wait for its message.
        if (!first.quiet) pending = pending.then(() => publishChannelEvent(pubsub, { type: "agent.typing", ...where }));
      }
      all += text;
      if (text) marks.push([Date.now(), all.length]);
      // Only its start is read for a step line (`takeStepWords`): the rest of a long stretch is never copied.
      if (!first.quiet && all.length - text.length - openAt < STEP_HELD_MAX)
        holdStepWords(run.id, scrubbed(all.slice(openAt, openAt + STEP_HELD_MAX)));
    },
    /** The turn ended (on its text, a tool call or a failure): what it held for a step line goes. */
    async flush() {
      takeStepWords(run.id);
      await pending;
    },
    /** A call the brain ran inside its turn ended (through the bridge or on its own): later text is a new stretch. */
    toolEnded() {
      takeStepWords(run.id);
      breaks.push([Date.now(), all.length]);
      kept = showable(false);
      openAt = all.length;
    },
    /**
     * A person's message was read: what it writes next opens a paragraph, as in the answer an older runner joins to
     * what it wrote before (`joinText`).
     */
    messageRead() {
      const stretch = all.slice(breaks.at(-1)?.[1] ?? 0);
      if (stretch.trim() && !stretch.endsWith("\n\n")) all += "\n\n";
    },
    /**
     * An answer it finished went out as its own message (`answer`): nothing streamed before it is the turn's text any
     * more, so a stop, a pause or a wait never posts it again. The apps keep saying it writes.
     */
    answered() {
      takeStepWords(run.id);
      all = "";
      kept = "";
      openAt = 0;
      marks.length = 0;
      breaks.length = 0;
    },
    /**
     * Everything streamed in this turn (kept when the run is canceled mid-stream), the stretches between the brain's
     * calls set apart as paragraphs.
     */
    text: () => stretches().join("\n\n"),
    /** What a stopped reply shows: the stretches read as the answer and the one it was on, none a call ended. */
    answer: () => showable(true),
    /**
     * What the brain said after its last call, as its final answer is (the model brain's is its last call's text): the
     * stretches before it were said on the way, or dropped half-written for a call and written again after it. Nothing
     * since that call: the words that led to it, never an older stretch, whose plan later calls already carried out.
     */
    lastText: () => {
      const at = breaks.map(([, upTo]) => upTo);
      const since = all.slice(at.at(-1) ?? 0).trim();
      return since || all.slice(at.at(-2) ?? 0, at.at(-1) ?? 0).trim();
    },
    /**
     * What led to a bridged call made at `askedAt` (ms): the stretch the brain was writing then, from the call before
     * it. Text that lands up to `graceMs` later still counts (the stream can trail the call), but never past a call
     * that ended after it (the asking one): what follows only repeats the question.
     */
    textBefore(askedAt: number, graceMs = 0) {
      let end = 0;
      for (const [when, upTo] of marks) {
        if (when > askedAt + graceMs) break;
        end = upTo;
      }
      let start = 0;
      for (const [when, at] of breaks) {
        // No text after it by then: the asking call itself (ended in the same millisecond), or nothing written since.
        if (when > askedAt || at >= end) {
          end = Math.min(end, at);
          break;
        }
        start = at;
      }
      return all.slice(start, end);
    },
  };
}
