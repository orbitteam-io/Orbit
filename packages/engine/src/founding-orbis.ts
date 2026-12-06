import type { PubSub } from "@cyryx-orbit/adapters";
import { and, asc, type Database, type Executor, eq, inArray, isNotNull, isNull, schema, sql } from "@cyryx-orbit/db";
import { z } from "zod";
import { decodeCursor, encodeCursor } from "./cursor";
import { earlyAccessEmail } from "./early-access";
import { ForbiddenError, ValidationError } from "./errors";
import { announceMembers, announceProfile, pinnedOwner } from "./organizations";
import { WAITLIST_IMPORT_SOURCE } from "./waitlist";

/**
 * Founding Orbis (ADR 0278): people of the early community, marked by the installation's owner or the operator API,
 * never by themselves. The mark is on the waiting list's entry, which puts them first in line for invites
 * (`waitlistNext`), and on the account, which shows the badge to the members of its workspaces when the person
 * keeps it shown. Installation-level, like the waiting list: no `org_id`.
 */

const { users, waitlistEntries, earlyAccessInvitations: invitations, organizationMembers, auditLog } = schema;

/** At most this many addresses a call, like the waiting list's import. */
export const FOUNDING_MAX = 5000;

export type FoundingChange = "grant" | "revoke";

/**
 * Who may mark or unmark: the installation's pinned owner (ADR 0073), on Orbit Cloud too. A workspace's owners and
 * administrators may not, since the badge shows in every workspace the person is in. Throws 403 otherwise.
 */
export async function requireFoundingGranter(db: Database, userId: string) {
  if ((await pinnedOwner(db)) !== userId)
    throw new ForbiddenError("Only the installation's owner marks Founding Orbis", "founding.not_owner");
}

/**
 * Marks (`grant`) or unmarks (`revoke`) addresses in one transaction, deduplicated on the stored form. A grant marks
 * the address's account and its waiting list entry; an address with no entry joins the list confirmed, as an
 * import does (`source = 'import'`, never sent to the email provider's contacts), so it is first in line. An
 * unconfirmed entry is confirmed: the person marking it vouches for the address. A revoke clears both marks and
 * leaves the entry on the list. `by` is who did it (null: the operator API). Every workspace an affected account is
 * in gets an audit entry naming the account. `invalid` holds the indexes of what isn't an address.
 */
export async function changeFounding(
  db: Database,
  change: FoundingChange,
  emails: string[],
  by: string | null,
  now = new Date(),
) {
  if (emails.length > FOUNDING_MAX)
    throw new ValidationError(`At most ${FOUNDING_MAX} addresses at a time`, "too_many", { max: FOUNDING_MAX });
  const invalid: number[] = [];
  const list = new Set<string>();
  for (const [i, raw] of emails.entries()) {
    const email = earlyAccessEmail(raw);
    if (email) list.add(email);
    else invalid.push(i);
  }
  const addresses = [...list];
  if (addresses.length === 0) return { changed: 0, unchanged: 0, added: 0, accounts: 0, invalid, orgIds: [] };
  return db.transaction(async (tx) => {
    let added: string[] = [];
    if (change === "grant") {
      const rows = await tx
        .insert(waitlistEntries)
        .values(
          addresses.map((email, i) => ({
            email,
            source: WAITLIST_IMPORT_SOURCE,
            confirmedAt: now,
            createdAt: new Date(now.getTime() + i),
            foundingAt: now,
            foundingByUserId: by,
          })),
        )
        .onConflictDoNothing()
        .returning({ email: waitlistEntries.email });
      added = rows.map((r) => r.email);
    }
    const mark =
      change === "grant" ? { foundingAt: now, foundingByUserId: by } : { foundingAt: null, foundingByUserId: null };
    const entries = await tx
      .update(waitlistEntries)
      .set({
        ...mark,
        ...(change === "grant"
          ? { confirmedAt: sql`coalesce(${waitlistEntries.confirmedAt}, ${now.toISOString()}::timestamptz)` }
          : {}),
      })
      .where(
        and(
          inArray(waitlistEntries.email, addresses),
          change === "grant" ? isNull(waitlistEntries.foundingAt) : isNotNull(waitlistEntries.foundingAt),
        ),
      )
      .returning({ email: waitlistEntries.email });
    const accounts = await tx
      .update(users)
      .set(mark)
      .where(
        and(
          inArray(users.email, addresses),
          change === "grant" ? isNull(users.foundingAt) : isNotNull(users.foundingAt),
        ),
      )
      .returning({ id: users.id, email: users.email });
    let memberships: { orgId: string; userId: string }[] = [];
    if (accounts.length > 0) {
      const ids = accounts.map((a) => a.id);
      memberships = await tx
        .select({ orgId: organizationMembers.orgId, userId: organizationMembers.userId })
        .from(organizationMembers)
        .where(inArray(organizationMembers.userId, ids));
      if (memberships.length > 0)
        await tx.insert(auditLog).values(
          memberships.map((m) => ({
            orgId: m.orgId,
            actorType: by ? ("person" as const) : ("system" as const),
            actorId: by,
            action: change === "grant" ? "founding_orbis.granted" : "founding_orbis.revoked",
            targetType: "user",
            targetId: m.userId,
            details: {},
          })),
        );
    }
    const changed = new Set([...added, ...entries.map((e) => e.email), ...accounts.map((a) => a.email)]);
    return {
      changed: changed.size,
      unchanged: addresses.length - changed.size,
      added: added.length,
      accounts: accounts.length,
      invalid,
      /** The workspaces whose members lists changed, for the caller to announce. */
      orgIds: [...new Set(memberships.map((m) => m.orgId))],
    };
  });
}

/**
 * The account made with an address carries over its waiting list entry's mark (from `auth.ts` once the account is
 * committed). Does nothing when the entry isn't marked or the account already is.
 */
export async function carryFounding(db: Executor, userId: string, email: string) {
  await db
    .update(users)
    .set({
      foundingAt: sql`(select ${waitlistEntries.foundingAt} from ${waitlistEntries} where ${waitlistEntries.email} = ${email.toLowerCase()})`,
      foundingByUserId: sql`(select ${waitlistEntries.foundingByUserId} from ${waitlistEntries} where ${waitlistEntries.email} = ${email.toLowerCase()})`,
    })
    .where(
      and(
        eq(users.id, userId),
        isNull(users.foundingAt),
        sql`exists (select 1 from ${waitlistEntries} where ${waitlistEntries.email} = ${email.toLowerCase()} and ${waitlistEntries.foundingAt} is not null)`,
      ),
    );
}

/** The person's own choice to show the badge (`PUT /api/app/me/founding`). */
export async function setShowFoundingBadge(db: Database, pubsub: PubSub | undefined, userId: string, show: boolean) {
  await db.update(users).set({ showFoundingBadge: show }).where(eq(users.id, userId));
  await announceProfile(db, pubsub, userId);
}

/** Tells open apps of these workspaces that their members lists changed. */
export async function announceFounding(pubsub: PubSub | undefined, orgIds: string[]) {
  if (!pubsub) return;
  await Promise.all(orgIds.map((orgId) => announceMembers(pubsub, orgId)));
}

/** What `GET /me` says of it: whether they are one and whether they show it. */
export async function foundingOf(db: Executor, userId: string) {
  const [row] = await db
    .select({ at: users.foundingAt, show: users.showFoundingBadge })
    .from(users)
    .where(eq(users.id, userId));
  return { founding: !!row?.at, showFoundingBadge: row?.show ?? true };
}

export interface FoundingListQuery {
  /** Only the Founding Orbis. */
  only?: boolean;
  /** Part of an address. */
  q?: string;
  limit?: number;
  cursor?: string | null;
}

const CursorKey = z.tuple([z.number().int().min(0).max(1), z.iso.datetime({ offset: true }), z.uuid()]);

const rank = sql<number>`(case when ${waitlistEntries.foundingAt} is null then 1 else 0 end)`.mapWith(Number);
const joinedMs = sql<Date>`date_trunc('milliseconds', ${waitlistEntries.createdAt})`.mapWith(
  (v: string | Date) => new Date(v),
);

/**
 * The waiting list in the order invites go out (Founding Orbis first, then by when they joined), for the owner's
 * screen. Each entry says whether it was invited and whether its address has an account.
 */
export async function listFounding(db: Database, query: FoundingListQuery) {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  const after = query.cursor ? decodeCursor(query.cursor, CursorKey) : null;
  const q = query.q?.trim().toLowerCase();
  const rows = await db
    .select({
      id: waitlistEntries.id,
      email: waitlistEntries.email,
      joinedAt: joinedMs,
      confirmed: sql<boolean>`${waitlistEntries.confirmedAt} is not null`,
      foundingAt: waitlistEntries.foundingAt,
      grantedBy: sql<
        string | null
      >`(select ${users.name} from ${users} where ${users.id} = ${waitlistEntries.foundingByUserId})`,
      invited: sql<boolean>`${invitations.id} is not null`,
      hasAccount: sql<boolean>`exists (select 1 from ${users} where ${users.email} = ${waitlistEntries.email})`,
      rank,
    })
    .from(waitlistEntries)
    .leftJoin(invitations, eq(invitations.email, waitlistEntries.email))
    .where(
      and(
        query.only ? isNotNull(waitlistEntries.foundingAt) : undefined,
        q ? sql`position(${q} in ${waitlistEntries.email}) > 0` : undefined,
        after
          ? sql`(${rank}, ${joinedMs}, ${waitlistEntries.id}) > (${after[0]}, ${after[1]}::timestamptz, ${after[2]}::uuid)`
          : undefined,
      ),
    )
    .orderBy(asc(rank), asc(joinedMs), asc(waitlistEntries.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    entries: page.map(({ rank: _r, foundingAt, ...e }) => ({ ...e, founding: !!foundingAt, foundingAt })),
    nextCursor: rows.length > limit && last ? encodeCursor([last.rank, last.joinedAt.toISOString(), last.id]) : null,
  };
}

/** How many Founding Orbis there are, and how many of them are still waiting (no invitation). */
export async function foundingCounts(db: Database) {
  const [row] = await db
    .select({
      total: sql<number>`count(*)`.mapWith(Number),
      waiting: sql<number>`count(*) filter (where ${invitations.id} is null)`.mapWith(Number),
    })
    .from(waitlistEntries)
    .leftJoin(invitations, eq(invitations.email, waitlistEntries.email))
    .where(isNotNull(waitlistEntries.foundingAt));
  return row ?? { total: 0, waiting: 0 };
}
