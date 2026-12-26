import { integer, pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./tenancy";

// Commercial information entered by the workspace, independent of the workspace's subscription.
export const crmContacts = pgTable(
  "crm_contacts",
  {
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    id: uuid().notNull(),
    version: integer().notNull(),
    name: text().notNull(),
    status: text().$type<"lead" | "active" | "closed">().notNull(),
    tags: text().array().notNull(),
    plan: text().notNull(),
    payment: text().$type<"pending" | "paid" | "overdue">().notNull(),
    agentIds: uuid().array().notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.id] })],
);
