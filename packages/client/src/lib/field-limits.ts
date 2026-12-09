import { ROUTINE_PROMPT_MAX } from "@cyryx-orbit/tokens/routines";

/**
 * How much the server takes in its long text fields, in characters, for each field's `limit` (web and phone). Each
 * mirrors its route's schema in apps/server/src/routes/app.
 */
export const FIELD_LIMITS = {
  /** `agents.ts` instructions. */
  instructions: 50_000,
  /** `memory.ts` text. */
  memory: 8000,
  /** `account.ts` Context. */
  workspaceContext: 20_000,
  /** `routines.ts` prompt. */
  routinePrompt: ROUTINE_PROMPT_MAX,
  /** `calendar.ts` description. */
  eventDescription: 10_000,
  /** `issues.ts` description. */
  issueDescription: 50_000,
  /** `approvals.ts` right-hand guidance (`RIGHT_HAND_CAPS.guidanceChars`). */
  rightHandGuidance: 2000,
  /** `skills.ts` draft: how the person says the work is done, and a change to the draft. */
  skillWords: 8000,
  skillChange: 2000,
} as const;
