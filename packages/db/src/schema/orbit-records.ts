import { index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./tenancy";

/** Scoped pilot aggregates. No raw Lens frames, audio, bearer tokens or payment instruments.
 * Each owning service validates its document, checks membership and locks the current revision.
 * An owner can leave the workspace without erasing another person's pending receipt. */
export const orbitRecords = pgTable(
  "orbit_records",
  {
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    area: text().notNull(),
    key: text().notNull(),
    ownerId: text().notNull(),
    version: integer().notNull().default(1),
    data: jsonb().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.area, t.key] }),
    index("orbit_records_by_owner").on(t.orgId, t.area, t.ownerId),
  ],
);
