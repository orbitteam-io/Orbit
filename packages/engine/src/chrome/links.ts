import { randomBytes } from "node:crypto";
import { and, type Database, desc, eq, gt, isNotNull, isNull, schema, sql } from "@cyryx-orbit/db";
import { sha256 } from "../crypto";
import { NotFoundError, UnauthorizedError, ValidationError } from "../errors";
import { getMembership, requireActiveMembership } from "../organizations";
import { closedRefusal } from "../standing";

/**
 * A person's own Chrome joined to a workspace (ADR 0277 §2): a link is made with a one-time code the connect page
 * hands to the extension in its address, and the extension redeems it once for its token. Only hashes are kept.
 */

const { chromeLinks, organizations, users } = schema;

/** How long a code waits for the extension to redeem it. */
export const CHROME_CODE_MS = 10 * 60_000;
/** Links one person keeps in one workspace (a browser each); the oldest unused goes past it. */
export const CHROME_LINKS_PER_PERSON = 10;
/** A token's prefix, so a leaked one is recognizable. */
const TOKEN_PREFIX = "ocx_";

const secret = (bytes: number) => randomBytes(bytes).toString("base64url");

export interface ChromeLinkView {
  id: string;
  name: string;
  /** Redeemed by an extension (else a code still waits). */
  connected: boolean;
  createdAt: string;
  lastSeenAt: string | null;
}

const view = (r: typeof chromeLinks.$inferSelect): ChromeLinkView => ({
  id: r.id,
  name: r.name,
  connected: r.tokenHash !== null,
  createdAt: r.createdAt.toISOString(),
  lastSeenAt: r.lastSeenAt?.toISOString() ?? null,
});

/** A new link and its one-time code, for the person signed in on the connect page. */
export async function createChromeLink(
  db: Database,
  userId: string,
  orgId: string,
  now = new Date(),
): Promise<{ link: ChromeLinkView; code: string }> {
  const membership = await requireActiveMembership(db, userId, orgId);
  const refused = closedRefusal(membership.standing);
  if (refused) throw refused;
  const code = secret(24);
  const [row] = await db
    .insert(chromeLinks)
    .values({ orgId, userId, codeHash: sha256(code), codeExpiresAt: new Date(now.getTime() + CHROME_CODE_MS) })
    .returning();
  // Codes never redeemed and links past the cap go: a page opened many times leaves no pile.
  await db
    .delete(chromeLinks)
    .where(
      and(
        eq(chromeLinks.orgId, orgId),
        eq(chromeLinks.userId, userId),
        isNull(chromeLinks.tokenHash),
        sql`${chromeLinks.codeExpiresAt} < ${now}`,
      ),
    );
  const mine = await db
    .select({ id: chromeLinks.id })
    .from(chromeLinks)
    .where(and(eq(chromeLinks.orgId, orgId), eq(chromeLinks.userId, userId), isNull(chromeLinks.revokedAt)))
    .orderBy(desc(chromeLinks.createdAt));
  for (const old of mine.slice(CHROME_LINKS_PER_PERSON)) {
    await db.update(chromeLinks).set({ revokedAt: now }).where(eq(chromeLinks.id, old.id));
  }
  return { link: view(row as typeof chromeLinks.$inferSelect), code };
}

/** The person's links in a workspace, newest first (removed ones left out). */
export async function listChromeLinks(db: Database, userId: string, orgId: string): Promise<ChromeLinkView[]> {
  await requireActiveMembership(db, userId, orgId);
  const rows = await db
    .select()
    .from(chromeLinks)
    .where(
      and(
        eq(chromeLinks.orgId, orgId),
        eq(chromeLinks.userId, userId),
        isNull(chromeLinks.revokedAt),
        isNotNull(chromeLinks.tokenHash),
      ),
    )
    .orderBy(desc(chromeLinks.createdAt));
  return rows.map(view);
}

/** Removes one of the person's links: its token stops working at once (the hub closes its socket). */
export async function revokeChromeLink(db: Database, userId: string, orgId: string, linkId: string) {
  await requireActiveMembership(db, userId, orgId);
  const [row] = await db
    .update(chromeLinks)
    .set({ revokedAt: new Date(), codeHash: null })
    .where(
      and(
        eq(chromeLinks.id, linkId),
        eq(chromeLinks.orgId, orgId),
        eq(chromeLinks.userId, userId),
        isNull(chromeLinks.revokedAt),
      ),
    )
    .returning({ id: chromeLinks.id });
  if (!row) throw new NotFoundError("That browser isn't linked", "chrome.link_not_found");
}

export interface RedeemedChromeLink {
  token: string;
  linkId: string;
  org: { id: string; name: string };
  person: { name: string };
}

/** The extension trades the code for its token, once (`POST /api/chrome/v1/redeem`). */
export async function redeemChromeCode(
  db: Database,
  input: { code: string; name: string },
  now = new Date(),
): Promise<RedeemedChromeLink> {
  const code = input.code.trim();
  if (!code || code.length > 200) throw new ValidationError("Connect again from the extension", "chrome.code_invalid");
  const token = `${TOKEN_PREFIX}${secret(32)}`;
  const name = input.name.replace(/\s+/g, " ").trim().slice(0, 80);
  const [row] = await db
    .update(chromeLinks)
    .set({ tokenHash: sha256(token), codeHash: null, codeExpiresAt: null, name, lastSeenAt: now })
    .where(
      and(
        eq(chromeLinks.codeHash, sha256(code)),
        isNull(chromeLinks.tokenHash),
        isNull(chromeLinks.revokedAt),
        gt(chromeLinks.codeExpiresAt, now),
      ),
    )
    .returning();
  if (!row) throw new ValidationError("This code expired or was used: connect again", "chrome.code_invalid");
  const [org] = await db
    .select({ id: organizations.id, name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, row.orgId));
  const [person] = await db.select({ name: users.name }).from(users).where(eq(users.id, row.userId));
  return {
    token,
    linkId: row.id,
    org: { id: org?.id ?? row.orgId, name: org?.name ?? "" },
    person: { name: person?.name ?? "" },
  };
}

export interface ChromeLinkIdentity {
  linkId: string;
  orgId: string;
  userId: string;
  name: string;
}

/** Whose Chrome a token is: a live link of a member of an open workspace, or an error the socket closes with. */
export async function chromeLinkOfToken(db: Database, token: string, now = new Date()): Promise<ChromeLinkIdentity> {
  if (!token.startsWith(TOKEN_PREFIX) || token.length > 200) throw new UnauthorizedError("Connect the extension again");
  const [row] = await db
    .select()
    .from(chromeLinks)
    .where(and(eq(chromeLinks.tokenHash, sha256(token)), isNull(chromeLinks.revokedAt)));
  if (!row) throw new UnauthorizedError("Connect the extension again");
  const membership = await getMembership(db, row.userId, row.orgId);
  if (!membership) throw new UnauthorizedError("You're no longer in this workspace");
  const refused = closedRefusal(membership.standing);
  if (refused) throw refused;
  await db.update(chromeLinks).set({ lastSeenAt: now }).where(eq(chromeLinks.id, row.id));
  return { linkId: row.id, orgId: row.orgId, userId: row.userId, name: row.name };
}

/** Whether a link is still live (read again before each call, so a removal stops the next command). */
export async function chromeLinkLive(db: Database, linkId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: chromeLinks.id })
    .from(chromeLinks)
    .where(and(eq(chromeLinks.id, linkId), isNull(chromeLinks.revokedAt)));
  return !!row;
}
