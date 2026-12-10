import type { Database } from "@cyryx-orbit/db";
import { ForbiddenError } from "../errors";
import { can, requireActiveMembership } from "../organizations";

/**
 * Keeping something for the team writes the Handbook: who can't edit it keeps notes for themselves only (ADR 0310,
 * addendum of 2026-12-09). Its own module, below both `notes.ts` and `handbook.ts`, so neither imports the other for it.
 */
export async function requireHandbookWriter(db: Database, userId: string, orgId: string) {
  const membership = await requireActiveMembership(db, userId, orgId);
  if (!can(membership, "edit_wiki")) {
    throw new ForbiddenError("Only who edits the Handbook keeps notes for the team", "brain.handbook_writer");
  }
  return membership;
}
