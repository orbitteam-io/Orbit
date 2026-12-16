import type { EmailSender } from "@cyryx-orbit/adapters";
import { type Database, type Executor, eq, ne, schema } from "@cyryx-orbit/db";
import { type AppLocale, LOCALE_CODES } from "@cyryx-orbit/i18n/locale";
import { rethrowEmailError } from "./email";
import { enqueue } from "./outbox";

const { waitlistEntries } = schema;

export const WAITLIST_LOCALES = LOCALE_CODES;
export type WaitlistLocale = AppLocale;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Lowercase, trimmed; null when it doesn't look like an email. */
export function normalizeWaitlistEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}

/**
 * Job `waitlist.contact`: the address goes to the email provider's contacts,
 * once when it joins (pending) and once when it's confirmed.
 */
function enqueueWaitlistContact(db: Executor, entryId: string, status: "pending" | "confirmed") {
  return enqueue(db, {
    orgId: null,
    kind: "waitlist.contact",
    payload: { entryId },
    dedupeKey: status === "confirmed" ? `waitlist.contact:${entryId}` : `waitlist.contact:${entryId}:pending`,
  });
}

/** Where imported entries come from (`importWaitlist`): they are contacts there already, so they never sync. */
export const WAITLIST_IMPORT_SOURCE = "import";

/**
 * Queues `waitlist.contact` for every entry in its current status (run at
 * boot: catches up entries from before contacts were synced; the dedupe key
 * makes it a no-op for the rest). Returns how many entries were looked at.
 */
export async function enqueueWaitlistContacts(db: Database): Promise<number> {
  const rows = await db
    .select({ id: waitlistEntries.id, confirmedAt: waitlistEntries.confirmedAt })
    .from(waitlistEntries)
    .where(ne(waitlistEntries.source, WAITLIST_IMPORT_SOURCE));
  for (const row of rows) await enqueueWaitlistContact(db, row.id, row.confirmedAt ? "confirmed" : "pending");
  return rows.length;
}

/**
 * Saves an entry as a contact in the email provider (MillionSend), with
 * `waitlist` ("pending" or "confirmed"), `locale`, `source`,
 * `waitlist_joined_at` and, once confirmed, `waitlist_confirmed_at`, so the
 * list can be segmented there. The status is read now, not when the job was
 * queued, so a late pending job never undoes a confirmation. A provider
 * without contacts: nothing.
 */
export async function saveWaitlistContact(db: Database, email: EmailSender, entryId: string): Promise<void> {
  if (!email.saveContact) return;
  const [entry] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, entryId));
  if (!entry || entry.source === WAITLIST_IMPORT_SOURCE) return;
  await email
    .saveContact({
      email: entry.email,
      properties: {
        waitlist: entry.confirmedAt ? "confirmed" : "pending",
        locale: entry.locale,
        source: entry.source,
        waitlist_joined_at: entry.createdAt.toISOString(),
        ...(entry.confirmedAt ? { waitlist_confirmed_at: entry.confirmedAt.toISOString() } : {}),
      },
    })
    .catch(rethrowEmailError);
}
