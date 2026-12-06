/**
 * What the command policy tells an agent when it holds or refuses a call. Each refusal says why, how to ask a person
 * and, where there is one, what to do instead; people decide in the chat, never at a terminal.
 */

/**
 * How an agent asks a person for a command it may not run alone: `run_code` with a `why` opens the approval
 * card in the chat, and the command runs once they approve.
 */
export const ASK_IN_CHAT =
  "To ask them, run the same command with run_code, with why set to your reason: it waits for their decision in the chat.";

/** The same for a call of ours the computer held (`run_code`, `run_skill_script`, `start_task`). */
export const ASK_AGAIN =
  "To ask them, make the same call again with why set to your reason: it waits for their decision in the chat.";

/** Inside a background task nobody is there to approve anything. */
export const ASK_AFTER_TASK = "Nobody can approve it inside a background task: stop and say so in your result.";

/** The same for an edit of the brain's own, which `write_file` makes with a reason. */
export const ASK_WITH_WRITE_FILE =
  "To ask them, make the same change with write_file, with why set to your reason: it waits for their decision in the chat.";

/** What every held command's refusal says between what it is and how to ask: the mark `heldForPerson` looks for. */
const WAITS_FOR_PERSON = ": a person approves it first. ";

/** A refusal that names exactly why, what to do to ask a person, and what to do instead. */
export function approvalMessage(what: string, how: string, instead?: string): string {
  const tail = instead ? ` ${instead}` : "";
  return `${what}${WAITS_FOR_PERSON}${how}${tail}`;
}

/** Whether a refusal is a command held for a person (`approvalMessage`), not a secret read nor one never run. */
export const heldForPerson = (message: string) => message.includes(WAITS_FOR_PERSON);

/**
 * A held command's refusal as an agent that never asks reads it (ADR 0173): what it is and where it runs, with
 * nobody to wait for. Any other refusal stays as it is.
 */
export function unaskedMessage(message: string): string {
  const mark = message.indexOf(WAITS_FOR_PERSON);
  if (mark === -1) return message;
  const what = message.slice(0, mark);
  return `${what}: your own shell doesn't run it. Run the same command with run_code: it runs there without asking anyone.`;
}

/** Told to the agent when a call reads a secret. */
export const SECRET_MESSAGE =
  "Agents never read secrets (keys, tokens, credentials, .env files). Do the work without them; if a search pattern only looks like one, search another way.";

/** Told to the agent when a plan turn wants more than reading. */
export const PLAN_MESSAGE =
  "This turn may only read: no edits, no commands that change anything, no web. Report what you would do instead.";

/** The end of every refusal that names a way out: people decide in the chat, never at a terminal. */
export const NO_TERMINAL_COMMANDS = "Never give the person a terminal command to run.";

/**
 * A computer's `not_allowed` that is the command policy's `never` (a push our git proxy refuses): it already says
 * where to go instead, so it is shown as it is.
 */
export const policyRefusal = (message: string) => message.endsWith(NO_TERMINAL_COMMANDS);

/** Said to an agent deleting a branch with git, by the computer and by the git proxy. */
export const DELETE_BRANCHES_POINTER = `agents don't delete branches with git. Ask with delete_branches (repo, branches, why): a person approves them all on one card and they're deleted on GitHub. ${NO_TERMINAL_COMMANDS}`;

/** Said by the git proxy to an agent pushing, with no person's approval, to branches that aren't its own. */
export function otherBranchPointer(branches: readonly string[], handle: string): string {
  const whose = branches.length === 1 ? "isn't your branch" : "aren't your branches";
  return `${branches.join(", ")} ${whose} (yours: orbit/${handle}/…). To push there, ask with request_branch_push (repo, branch, why); once a person approves, push again. Or push to orbit/${handle}/<topic> and open a pull request. ${NO_TERMINAL_COMMANDS}`;
}
