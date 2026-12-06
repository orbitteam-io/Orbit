import { index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { users } from "./auth";
import { organizations } from "./tenancy";

/**
 * A person's own Chrome joined to one workspace through Orbit's extension (ADR 0277). Made with a one-time code
 * (`code_hash`, ten minutes) that the extension redeems once for its token (`token_hash`); only hashes are kept. A
 * removed link (`revoked_at`) closes its socket and is never reused.
 */
export const chromeLinks = pgTable(
  "chrome_links",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** What the extension calls its browser ("Chrome on Windows"), shown on the connect page. */
    name: text().notNull().default(""),
    codeHash: text(),
    codeExpiresAt: timestamp({ withTimezone: true }),
    tokenHash: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex("chrome_links_code_hash").on(t.codeHash),
    uniqueIndex("chrome_links_token_hash").on(t.tokenHash),
    index("chrome_links_org_user").on(t.orgId, t.userId),
  ],
);
