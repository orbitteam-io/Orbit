import { foreignKey, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { agents } from "./agents";
import { users } from "./auth";

/** One explicitly reviewed, short-lived snapshot per agent. No live instructions, private context or connections. */
export const orbiCopies = pgTable(
  "orbi_copies",
  {
    agentId: uuid().primaryKey(),
    orgId: uuid().notNull(),
    createdBy: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text().notNull().unique(),
    ref: uuid().notNull().defaultRandom(),
    name: text().notNull(),
    role: text().notNull(),
    instructions: text().notNull(),
    process: jsonb(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [foreignKey({ columns: [t.orgId, t.agentId], foreignColumns: [agents.orgId, agents.id] }).onDelete("cascade")],
);
