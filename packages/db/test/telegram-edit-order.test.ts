import { expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { drizzle } from "drizzle-orm/pglite";
import { migrateInSteps, migrationsFolder } from "../src/client";

test("Telegram edit ordering preserves existing topic history across upgrade and repeated migration", async () => {
  const migrations = readMigrationFiles({ migrationsFolder });
  const beforeOrder = migrations.findIndex((m) =>
    m.sql.some((s) => /CREATE SEQUENCE (?:"public"\.)?"telegram_edit_order"/.test(s)),
  );
  expect(beforeOrder).toBeGreaterThan(0);
  const pg = new PGlite({ extensions: { vector } });
  const db = drizzle(pg);
  try {
    await migrateInSteps(db, migrationsFolder, beforeOrder);
    await pg.exec(`
      with org as (insert into organizations (name) values ('QA') returning id),
      bot as (
        insert into connector_connections (org_id, connector, label, server_url, auth_type, tool_prefix)
        select id, 'telegram', 'QA', 'https://example.test', 'api_key', 'telegram' from org
        returning id, org_id
      )
      insert into telegram_updates (connection_id, org_id, chat_id, chat_type, message_id,
        message_thread_id, edit_date, text, kind)
      select id, org_id, '-100', 'channel', 77, 42, 10, 'existing', 'sent' from bot;
    `);
    await migrateInSteps(db, migrationsFolder);
    const read = async () =>
      (
        await pg.query(`select message_id::int, message_thread_id::int,
      edit_date::int, edit_order::int, text from telegram_updates`)
      ).rows;
    const message = { message_id: 77, message_thread_id: 42, edit_date: 10, text: "existing" };
    expect(await read()).toEqual([{ ...message, edit_order: null }]);
    await pg.exec("update telegram_updates set edit_order = nextval('telegram_edit_order')");
    await migrateInSteps(db, migrationsFolder);
    expect(await read()).toEqual([{ ...message, edit_order: 1 }]);
    expect((await pg.query("select nextval('telegram_edit_order')::int as n")).rows).toEqual([{ n: 2 }]);
  } finally {
    await pg.close();
  }
}, 180_000);
