import {
  and,
  asc,
  type Database,
  desc,
  type Executor,
  eq,
  inArray,
  isNull,
  type SQL,
  schema,
  sql,
} from "@cyryx-orbit/db";
import { z } from "zod";
import { decodeCursor, encodeCursor } from "./cursor";
import { type EmailLocale, emailLocale } from "./email";
import { ValidationError } from "./errors";
import { WAITLIST_IMPORT_SOURCE } from "./waitlist";

// Private installation settings and historical reporting only (ADR 0335).
const { signupSettings, earlyAccessInvitations: invitations, waitlistEntries, users } = schema;

export const SIGNUP_MODES = ["invite", "open"] as const;
export type SignupMode = (typeof SIGNUP_MODES)[number];

/** Entries one import may carry. */
export const WAITLIST_IMPORT_MAX = 5000;
export const EARLY_ACCESS_STATES = ["sent", "expired", "signed_up", "workspace_created", "revoked"] as const;
export type EarlyAccessState = (typeof EARLY_ACCESS_STATES)[number];
const EMAIL = z.email();

/** An address as invitations store and match it: trimmed, lowercase, one sign-up accepts (`z.email()`); else null. */
export function earlyAccessEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && EMAIL.safeParse(email).success ? email : null;
}

// ── Sign-up mode ─────────────────────────────────────────────────────────────

/** The live mode; no row reads as `invite`. */
export async function signupMode(db: Executor): Promise<{ mode: SignupMode; changedAt: Date | null }> {
  const [row] = await db
    .select({ mode: signupSettings.mode, changedAt: signupSettings.changedAt })
    .from(signupSettings);
  return row ?? { mode: "invite", changedAt: null };
}

/** Sets the mode; setting the current one changes nothing, `changedAt` included. */
export async function setSignupMode(db: Database, mode: SignupMode, now = new Date()) {
  if ((await signupMode(db)).mode !== mode) {
    await db
      .insert(signupSettings)
      .values({ mode, changedAt: now })
      .onConflictDoUpdate({ target: signupSettings.id, set: { mode, changedAt: now } });
  }
  return signupMode(db);
}

const stateOf = (now: Date) => sql<EarlyAccessState>`case
  when ${invitations.revokedAt} is not null then 'revoked'
  when ${invitations.workspaceCreatedAt} is not null then 'workspace_created'
  when ${invitations.usedAt} is not null then 'signed_up'
  when ${invitations.expiresAt} <= ${now.toISOString()}::timestamptz then 'expired'
  else 'sent' end`;

// Cut to milliseconds (what a JS Date and the cursor carry), so paging compares exactly what it returned.
const createdAtMs = sql<Date>`date_trunc('milliseconds', ${invitations.createdAt})`.mapWith(
  (v: string | Date) => new Date(v),
);
const InvitationCursor = z.tuple([z.iso.datetime(), z.uuid()]);

const invitationColumns = (now: Date) => ({
  id: invitations.id,
  email: invitations.email,
  locale: invitations.locale,
  state: stateOf(now),
  createdAt: createdAtMs,
  sentAt: invitations.sentAt,
  sends: invitations.sends,
  expiresAt: invitations.expiresAt,
  revokedAt: invitations.revokedAt,
  usedAt: invitations.usedAt,
  userId: invitations.userId,
  workspaceCreatedAt: invitations.workspaceCreatedAt,
  workspaceId: invitations.workspaceId,
  invitedByUserId: invitations.invitedByUserId,
});

export type EarlyAccessInvitation = Awaited<ReturnType<typeof listEarlyAccess>>["invitations"][number];

export interface EarlyAccessQuery {
  state?: EarlyAccessState;
  /** Any part of the address, in any case, matched literally. */
  q?: string;
  limit: number;
  /** `next` of the previous page. */
  cursor?: string;
}

/** Invitations, newest first, in keyset pages, with how many are in each state (whatever the filters). */
export async function listEarlyAccess(db: Database, query: EarlyAccessQuery, now = new Date()) {
  const after = query.cursor ? decodeCursor(query.cursor, InvitationCursor) : null;
  const q = query.q?.trim();
  const rows = await db
    .select(invitationColumns(now))
    .from(invitations)
    .where(
      and(
        query.state ? sql`${stateOf(now)} = ${query.state}` : undefined,
        q ? sql`strpos(${invitations.email}, lower(${q}::text)) > 0` : undefined,
        after ? sql`(${createdAtMs}, ${invitations.id}) < (${after[0]}::timestamptz, ${after[1]}::uuid)` : undefined,
      ),
    )
    .orderBy(desc(createdAtMs), desc(invitations.id))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit).map((r) => ({ ...r, locale: emailLocale(r.locale) }));
  const last = page.at(-1);
  const next = rows.length > query.limit && last ? encodeCursor([last.createdAt.toISOString(), last.id]) : null;
  const count = (state: EarlyAccessState) =>
    sql<number>`count(*) filter (where ${stateOf(now)} = ${state})`.mapWith(Number);
  const [counts] = await db
    .select({
      sent: count("sent"),
      expired: count("expired"),
      signedUp: count("signed_up"),
      workspaceCreated: count("workspace_created"),
      revoked: count("revoked"),
    })
    .from(invitations);
  return {
    invitations: page,
    counts: counts ?? { sent: 0, expired: 0, signedUp: 0, workspaceCreated: 0, revoked: 0 },
    next,
  };
}

// ── The waiting list ─────────────────────────────────────────────────────────

/**
 * The waiting list against invitations: `waiting` are confirmed entries with no invitation (in any state), an address
 * with an account among them; `invited`, `signedUp` and `workspaceCreated` count confirmed entries whose invitation
 * exists, was used (made or allowed an account), or whose account made a workspace.
 */
export async function waitlistCounts(db: Database) {
  const n = (filter: SQL) => sql<number>`count(*) filter (where ${filter})`.mapWith(Number);
  const confirmed = sql`${waitlistEntries.confirmedAt} is not null`;
  const [row] = await db
    .select({
      unconfirmed: n(sql`${waitlistEntries.confirmedAt} is null`),
      confirmed: n(confirmed),
      waiting: n(sql`${confirmed} and ${invitations.id} is null`),
      invited: n(sql`${confirmed} and ${invitations.id} is not null`),
      signedUp: n(sql`${confirmed} and ${invitations.usedAt} is not null`),
      workspaceCreated: n(sql`${confirmed} and ${invitations.workspaceCreatedAt} is not null`),
    })
    .from(waitlistEntries)
    .leftJoin(invitations, eq(invitations.email, waitlistEntries.email));
  return row ?? { unconfirmed: 0, confirmed: 0, waiting: 0, invited: 0, signedUp: 0, workspaceCreated: 0 };
}

/** 0 for a Founding Orbi (ADR 0278), who goes first, 1 for everyone else. */
const foundingRank = sql<number>`(case when ${waitlistEntries.foundingAt} is null then 1 else 0 end)`.mapWith(Number);

const joinedAtMs = sql<Date>`date_trunc('milliseconds', ${waitlistEntries.createdAt})`.mapWith(
  (v: string | Date) => new Date(v),
);

/** Historical confirmed entries without an invitation, ordered by founding status and join date. */
export async function waitlistNext(db: Database, limit: number, options: { foundingOnly?: boolean } = {}) {
  const out: { email: string; locale: EmailLocale; joinedAt: Date; founding: boolean }[] = [];
  let after: { rank: number; joinedAt: Date; id: string } | null = null;
  while (out.length < limit) {
    const rows: { id: string; email: string; locale: string; joinedAt: Date; rank: number }[] = await db
      .select({
        id: waitlistEntries.id,
        email: waitlistEntries.email,
        locale: waitlistEntries.locale,
        joinedAt: joinedAtMs,
        rank: foundingRank,
      })
      .from(waitlistEntries)
      .leftJoin(invitations, eq(invitations.email, waitlistEntries.email))
      .leftJoin(users, eq(users.email, waitlistEntries.email))
      .where(
        and(
          sql`${waitlistEntries.confirmedAt} is not null and ${invitations.id} is null and ${users.blockedAt} is null`,
          options.foundingOnly ? sql`${waitlistEntries.foundingAt} is not null` : undefined,
          after
            ? sql`(${foundingRank}, ${joinedAtMs}, ${waitlistEntries.id}) > (${after.rank}, ${after.joinedAt.toISOString()}::timestamptz, ${after.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(asc(foundingRank), asc(joinedAtMs), asc(waitlistEntries.id))
      .limit(limit);
    for (const r of rows) {
      if (out.length < limit && earlyAccessEmail(r.email) === r.email)
        out.push({ email: r.email, locale: emailLocale(r.locale), joinedAt: r.joinedAt, founding: r.rank === 0 });
    }
    const last = rows.at(-1);
    if (!last || rows.length < limit) break;
    after = { rank: last.rank, joinedAt: last.joinedAt, id: last.id };
  }
  return out;
}

/**
 * Adds addresses to the waiting list as confirmed (they confirmed elsewhere), in one transaction, deduplicated on
 * the stored form. New ones join at `joinedAt` (never later than now), else in the list's own order; an
 * unconfirmed entry is confirmed and keeps the rest; anything else is unchanged. `invalid` holds the indexes of the
 * entries that aren't addresses. Imported entries never sync to the email provider's contacts: they came from
 * there.
 */
export async function importWaitlist(
  db: Database,
  entries: { email: string; locale?: EmailLocale; joinedAt?: Date }[],
  now = new Date(),
) {
  if (entries.length > WAITLIST_IMPORT_MAX)
    throw new ValidationError(`At most ${WAITLIST_IMPORT_MAX} entries at a time`, "too_many", {
      max: WAITLIST_IMPORT_MAX,
    });
  const invalid: number[] = [];
  const fresh = new Map<string, { email: string; locale: EmailLocale; createdAt: Date }>();
  let valid = 0;
  for (const [i, entry] of entries.entries()) {
    const email = earlyAccessEmail(entry.email);
    if (!email) {
      invalid.push(i);
      continue;
    }
    valid++;
    if (fresh.has(email)) continue;
    const joined = entry.joinedAt ? new Date(Math.min(entry.joinedAt.getTime(), now.getTime())) : null;
    fresh.set(email, { email, locale: emailLocale(entry.locale), createdAt: joined ?? new Date(now.getTime() + i) });
  }
  const rows = [...fresh.values()];
  if (rows.length === 0) return { added: 0, confirmed: 0, unchanged: valid, invalid };
  return db.transaction(async (tx) => {
    const added = await tx
      .insert(waitlistEntries)
      .values(rows.map((r) => ({ ...r, source: WAITLIST_IMPORT_SOURCE, confirmedAt: now })))
      .onConflictDoNothing()
      .returning({ id: waitlistEntries.id });
    const confirmed = await tx
      .update(waitlistEntries)
      .set({ confirmedAt: now })
      .where(
        and(
          inArray(
            waitlistEntries.email,
            rows.map((r) => r.email),
          ),
          isNull(waitlistEntries.confirmedAt),
        ),
      )
      .returning({ id: waitlistEntries.id });
    return {
      added: added.length,
      confirmed: confirmed.length,
      unchanged: valid - added.length - confirmed.length,
      invalid,
    };
  });
}
