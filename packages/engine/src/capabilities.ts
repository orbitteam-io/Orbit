/**
 * What an agent can do, in words: the "What you can do" section of its prompt, the short summaries other agents and
 * the router read, and the lines a computer brain gets. The code is in `capabilities/*`.
 */

export {
  COMPUTER_SECTIONS_LINE,
  COMPUTER_TOOLS_NOTE,
  forComputerBrain,
  withComputerLimit,
} from "./capabilities/computer";
export { describeCapabilities } from "./capabilities/describe";
export { capabilityKeys } from "./capabilities/groups";
export {
  BROWSER_GUIDANCE,
  CAPABILITIES_LIMIT,
  DESKTOP_GUIDANCE,
  GITHUB_GUIDANCE,
  GITHUB_TOOLS_GUIDANCE,
  KEEP_RUNNING_GUIDANCE,
  PERSON_BROWSER_GUIDANCE,
  VAULT_GUIDANCE,
  VAULT_LIST_GUIDANCE,
} from "./capabilities/guidance";
export { summarizeGrants, summarizeScopes } from "./capabilities/summaries";
