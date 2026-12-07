export { approvalNeeded, approvalOf, type TextVerdict, textVerdict } from "./commands/approval";
export {
  commandWords,
  deniedInMissions,
  deniedMessage,
  INLINE_CODE_DENY_RULES,
  inlineCode,
  inlineCodeCall,
  MISSION_DENY_RULES,
  normalizedCommand,
  PUSH_ASK_RULES,
  SECRET_BASH_DENY_RULES,
  SECRET_READ_DENY_RULES,
} from "./commands/deny";
export { badActorCode, badActorReason } from "./commands/harm";
export { badActorRefusal } from "./commands/harm-reasons";
export { forbiddenReason } from "./commands/judge-limits";
export { commandKind } from "./commands/kind";
export { type LocalVerdict, localVerdict, outboundCallProblem } from "./commands/local-verdict";
export { githubRepo, type LoneMerge, loneMerge, type MergeDone } from "./commands/merges";
export {
  ASK_AFTER_TASK,
  ASK_AGAIN,
  ASK_IN_CHAT,
  ASK_WITH_WRITE_FILE,
  approvalMessage,
  DELETE_BRANCHES_POINTER,
  heldForPerson,
  NO_TERMINAL_COMMANDS,
  otherBranchPointer,
  PLAN_MESSAGE,
  policyRefusal,
  SECRET_MESSAGE,
  unaskedMessage,
} from "./commands/messages";
export { absolutePath, type CommandProfile, type CommandScope, insideFolders } from "./commands/paths";
export { type Held, type Hold, heldPush, isProxyUrl, pushRemote, type RepoFacts } from "./commands/push-holds";
export { type GitPush, gitPushes, type PushRef } from "./commands/pushes";
export { commandCall, readOnlyCall, secretRead } from "./commands/read-only";
export {
  AGENT_BROWSER_PROFILE,
  AGENT_WORKER_HOMES,
  GROK_ACCOUNT_HOMES,
  inBrowserProfile,
  isSecretRead,
  SYSTEM_RUNNER_HOME,
} from "./commands/secrets";
export { shellWords, simpleCommands } from "./commands/shell";
export { maskKeyShapes } from "./outbound-url";

/**
 * Deterministic command policy for computer turns (ADR 0029, ADR 0053 §3). No
 * model: plain parsing of the call Claude Code (or Codex) wants to make. The
 * runner's permission prompt, Codex's command approvals and the server's
 * `permission_prompt` all decide with these functions, so every brain follows
 * the same rules.
 *
 * - `deniedInMissions` / `deniedMessage`: the deny list (merges, deploys,
 *   rollbacks, publishing, `gh api`, printed tokens), matched on normalized
 *   arguments (`gh -R`, `git -C/-c`): refused at once with the kind it is,
 *   never asked.
 * - `loneMerge`: the one merge the computer may run without a person, for a
 *   repository the agent's owner chose (`mergeRepos`).
 * - `gitPushes` / `heldPush` / `approvalNeeded`: where each push goes, read
 *   with git on the computer (the remote's default branch, the protected
 *   ones, the agent's own): a push to the default branch, a force push to
 *   someone else's branch or a deletion waits for a person; any other push is
 *   ordinary work. Through our git proxy the server decides those instead,
 *   so they never run from here and the refusal says where to go
 *   (`delete_branches`, a pull request). Every path that runs a command on
 *   the computer (the brain's own commands, `run_code`, skill scripts,
 *   background tasks) asks `approvalNeeded` first.
 * - `secretRead`: a call that reads keys, tokens or env files, with any read
 *   tool (Read, Glob, Grep, a shell command): refused at once too. Only calls
 *   that reach a prompt are seen: Claude Code's own reads meet the same list
 *   as deny rules (`SECRET_READ_DENY_RULES`); Codex runs the commands it deems
 *   safe (`cat`, `grep`…) without asking, so there secrets are kept from
 *   leaving rather than from being read (ADR 0053 §3).
 * - `readOnlyCall`: harmless reads (listing and reading files anywhere but
 *   secrets, read-only git, GET/HEAD fetches that save only into the
 *   mission folder; in the `plan` profile no fetch and no write at all). The
 *   runner's prompt tool allows these at once, with no card and nothing posted.
 * - `forbiddenReason`: what code never lets the judge approve (sudo, deletes
 *   and writes outside the mission folder, system services, uploads, remote
 *   shells, global installs, inline code, anything it can't read plainly).
 *   The judge only classifies what is left; the deny list stays first and hard.
 * - `badActorReason`: the rule for a run outside a mission and for `run_code`,
 *   where nobody answers a card: only obvious harm (secrets, more rights, the
 *   system, a shell handed to another machine, wiping, the proxy and firewall,
 *   the runner, other users' files), read through every wrapper.
 * - `localVerdict`: the part the computer decides by itself (the rest goes to
 *   the server, which may ask a person).
 *
 * Anything this can't parse with certainty is "not read-only" (a card).
 *
 * The rules live in `./commands/*`, one module per subject; this file names what the rest of Orbit may use.
 */
