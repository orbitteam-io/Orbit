/**
 * The standard team (ADR 0314) as the apps read it: who it is, and which of its members a workspace still lacks. The
 * list lives in `@cyryx-orbit/tokens/crew`, shared with the server that makes them.
 */
export {
  missingCrew,
  STANDARD_CREW,
  STANDARD_CREW_KEYS,
  type StandardCrewKey,
  type StandardCrewMember,
} from "@cyryx-orbit/tokens/crew";

/** Its template id on the server (`STANDARD_CREW_TEMPLATE`), for `useApplyTeamTemplate`. */
export const STANDARD_CREW_TEMPLATE = "crew";
