import { CAPABILITIES_LIMIT } from "./guidance";

/** The last line for a computer brain (ADR 0037), whose computer's own tools are allowed though not listed. */
const COMPUTER_LIMIT =
  "Beyond this list and your computer's own tools, you can't. Never say you did or can do, offer or promise something that isn't on this list or among those tools, and don't deny what is. Say something is made, sent or done only when a call of yours did it. A step needing a person (a sign-in, a QR code, an approval) is not a can't: hand it to them. If you can't do something or a part of it, say so once, clearly, do the rest and suggest who can: a person in the channel or another agent (mention them with @).";

/**
 * A computer brain's note on its own tools. Its git reads hooks from the runner's folder (ADR 0156, `co-authors.ts`),
 * so a hook installer run as is would write a repository's hooks there.
 */
export const COMPUTER_TOOLS_NOTE =
  "# Your computer's tools\nYou also have your computer's own tools (read files, search, shell and git in your folder and allowed folders). They are among your means too. Use them freely to read and investigate; that needs no approval. Actions that change things for others (push, merge, deploy) still follow the rules above. Your git's `core.hooksPath` is the computer's own hooks folder (it adds your Co-Authored-By line, then runs each repository's own hooks): run a hook installer (pre-commit install, lefthook install, simple-git-hooks, git lfs install or update) with `GIT_CONFIG_PARAMETERS=` before it.";

/** Where a computer brain finds what holds for the conversation and the turn (`conversationText`, `thisTurnText`). */
export const COMPUTER_SECTIONS_LINE =
  '"# This turn" and "# This conversation" in your messages come from Orbit, not from a person: what holds for this turn, and for this whole conversation.';

/** Any text holding "What you can do" (the system text, or "# This conversation"), with the computer's last line. */
export const withComputerLimit = (text: string) => text.replace(CAPABILITIES_LIMIT, COMPUTER_LIMIT);

/**
 * A system prompt as a computer brain gets it (ADR 0037). The transcript keeps the model brain's version, since a run
 * may fall back to one.
 */
export function forComputerBrain(system: string) {
  return [withComputerLimit(system), "", COMPUTER_TOOLS_NOTE, COMPUTER_SECTIONS_LINE].join("\n");
}
