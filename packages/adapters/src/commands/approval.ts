import { COMMAND_OF_MAX } from "../machine-protocol";
import { deniedMessage, MISSION_DENY_RULES } from "./deny";
import { approvalMessage } from "./messages";
import { type Held, type Hold, heldPush, type RepoFacts } from "./push-holds";
import { type GitPush, gitPushes, PUSH_MENTION } from "./pushes";

/** The first word of each deny rule (`gh`, `vercel`, `kubectl`…): where a command starts inside code. */
const RULE_PROGRAMS: ReadonlySet<string> = new Set(
  MISSION_DENY_RULES.map((rule) => /^Bash\(([^\s*)]+)/.exec(rule)?.[1] ?? "").filter((program) => program !== ""),
);

/** A line of code as words: quotes, brackets and commas read as spaces. */
function codeWords(line: string): string[] {
  return line
    .replace(/["'`,()[\]{};]/g, " ")
    .split(/\s+/)
    .filter((word) => word !== "");
}

/**
 * A later command on a line, from its first word at `start`: past the next command's first word, then only as far
 * as a rule reads (`COMMAND_OF_MAX`), so a long line of many commands is read about once, not once from each.
 */
function laterCommand(words: readonly string[], start: number): string {
  let command = words[start] as string;
  let passedAnother = false;
  for (let at = start + 1; at < words.length; at++) {
    if (passedAnother && command.length >= COMMAND_OF_MAX) break;
    const word = words[at] as string;
    command += ` ${word}`;
    if (RULE_PROGRAMS.has(word)) passedAnother = true;
  }
  return command;
}

/**
 * The commands code in another language spells out (Python, Node), line by line, from each command's first word
 * (`subprocess.run(["gh", "pr", "merge"])` reads `gh pr merge`). The first command on a line runs to the line's
 * end, so the parts after it are read too (`… | /usr/bin/gh pr merge`); a later one is `laterCommand`. That reach
 * counts the words as written, while the rules read past git's global options and gh's `-R` (`normalizedCommand`):
 * a later command whose options alone fill it, another command's first word among them, is cut before its
 * subcommand.
 */
function commandsInCode(code: string): string[] {
  const commands: string[] = [];
  for (const line of code.split("\n")) {
    const words = codeWords(line);
    let seenFirst = false;
    words.forEach((word, at) => {
      if (!RULE_PROGRAMS.has(word)) return;
      commands.push(seenFirst ? laterCommand(words, at) : words.slice(at).join(" "));
      seenFirst = true;
    });
  }
  return commands;
}

/**
 * What a text says by itself, before git is asked (`approvalNeeded`): the pushes it makes (null: one can't be
 * read) and the deny list's refusal (null: none). Plain data, so it can be worked out in another process.
 */
export interface TextVerdict {
  pushes: GitPush[] | null;
  denied: string | null;
}

/**
 * `approvalNeeded`'s part that asks nothing of the computer, and nearly all of its work on a long script: the
 * runner works a long one out in a child process (`script-check`), so its own thread never waits for it.
 */
export function textVerdict(text: string, how: string, code = false): TextVerdict {
  let pushes: GitPush[] | null;
  if (!code) pushes = gitPushes(text);
  else pushes = PUSH_MENTION.test(text) ? null : [];
  // Code: each command it spells out once.
  const commands = code ? new Set(commandsInCode(text)) : [text];
  for (const command of commands) {
    const denied = deniedMessage("Bash", { command }, how);
    if (denied) return { pushes, denied };
  }
  return { pushes, denied: null };
}

/**
 * Why a command, a shell script or code (`code`: another language) waits for a person, as the refusal
 * tells the agent (`how`: what it can do to ask), or null: a push our git proxy would refuse never runs (it
 * outranks the rest, so no approval lets the command through), then the deny list's kinds, then every push it
 * makes (`heldPush`, with `facts` for the folder each runs in). A push the policy can't read waits.
 */
export async function approvalNeeded(
  text: string,
  how: string,
  opts: { code?: boolean; own?: readonly string[]; facts: (dir: string | null) => RepoFacts },
): Promise<Hold | null> {
  return approvalOf(textVerdict(text, how, opts.code), how, opts);
}

const UNREADABLE_PUSH = "This runs git push in a way the computer can't read, so where it goes is unknown";
const PLAIN_PUSH = "Or run the push as a plain command of its own (git push origin <branch>).";

/** `approvalNeeded` from a text's `textVerdict`: each of its pushes read with git, then the order above. */
export async function approvalOf(
  verdict: TextVerdict,
  how: string,
  opts: { own?: readonly string[]; facts: (dir: string | null) => RepoFacts },
): Promise<Hold | null> {
  const own = opts.own ?? [];
  let firstHeld: Held | null = null;
  for (const push of verdict.pushes ?? []) {
    const held = await heldPush(push, opts.facts(push.dir), own);
    if (held?.never) return { message: held.what, never: true };
    if (firstHeld === null) firstHeld = held;
  }
  if (verdict.denied) return { message: verdict.denied, never: false };
  if (verdict.pushes === null) return { message: approvalMessage(UNREADABLE_PUSH, how, PLAIN_PUSH), never: false };
  if (firstHeld === null) return null;
  return { message: approvalMessage(firstHeld.what, how, firstHeld.instead), never: false };
}
