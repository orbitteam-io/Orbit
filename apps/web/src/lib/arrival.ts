import { STORAGE_KEYS, storage } from "@/lib/storage";

/** What the onboarding's last step puts in the address of the workspace it opens (`?arrival=1`, ADR 0160). */
export const ARRIVAL_PARAM = "arrival";

/**
 * The arrival's value when the onboarding already asked for the AI (its own step, or a plan left for later, whose
 * row leads the right hand's card): the welcome wizard alone, no Connect after it (ADR 0162).
 */
export const ARRIVAL_BETA_ONLY = "beta";

/** Where this browser keeps that the welcome wizard was on screen for a person in a workspace (ADR 0160). */
export const welcomeSeenKey = (userId: string, orgId: string) => `${STORAGE_KEYS.welcomeSeen}.${userId}.${orgId}`;

/** Whether this browser already showed the welcome wizard to this person in this workspace: it opens once. */
export const welcomeSeen = (userId: string, orgId: string) => storage.get(welcomeSeenKey(userId, orgId)) !== null;

/** Where this browser keeps that the crew greeted a person in a workspace on their first visit (ADR 0280 addendum). */
export const firstArrivalKey = (userId: string, orgId: string) => `${STORAGE_KEYS.firstArrival}.${userId}.${orgId}`;

/** A member who joined this long ago or more is no newcomer: the crew's hello is for a first visit only. */
export const NEWCOMER_DAYS = 14;

/**
 * Whether the crew greets this person now (`greet`), never again (`settled`: seen, or no newcomer), or not yet
 * (`wait`: something else is on screen first, as the welcome tour).
 */
export function firstArrivalPlan({
  seen,
  joinedAt,
  welcomeShown,
  dialogOpen,
  now = Date.now(),
}: {
  seen: boolean;
  joinedAt: string | undefined;
  welcomeShown: boolean;
  dialogOpen: boolean;
  now?: number;
}): "greet" | "settled" | "wait" {
  if (seen) return "settled";
  const joined = joinedAt ? Date.parse(joinedAt) : Number.NaN;
  if (!Number.isFinite(joined) || now - joined > NEWCOMER_DAYS * 86_400_000) return "settled";
  // The welcome tour after the onboarding opens with the crew already: it is this person's arrival.
  if (welcomeShown) return "settled";
  if (dialogOpen) return "wait";
  return "greet";
}
