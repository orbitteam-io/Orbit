import { expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import journal from "../migrations/meta/_journal.json";
import { migrateInSteps, migrationsFolder } from "../src/client";
import { appliedMigrations, checkMigrations, knownMigrations } from "../src/migration-guard";

test("workspace upgrade keeps legacy writers, tenant boundaries and routine checks", async () => {
  const first = journal.entries.findIndex((e) => e.tag === "0405_workspace_features");
  expect(journal.entries[first - 1]?.tag).toBe("0404_orbi_calls");
  const pg = new PGlite({ extensions: { vector } });
  try {
    const db = drizzle(pg);
    await migrateInSteps(db, migrationsFolder, first);
    const old = await pg.exec(`
      insert into users(id,name,email) values('owner','Owner','owner@example.test');
      insert into organizations(id,name) values
        ('11111111-1111-4111-8111-111111111111','First'),
        ('22222222-2222-4222-8222-222222222222','Second');
      insert into organization_members(org_id,user_id,role)
        select id,'owner','owner' from organizations where name='First';
      insert into orbit_records(org_id,area,key,owner_id,data)
        select id,'team','work:1','owner','{"step":1}'::jsonb from organizations where name='First';
    `);
    expect(old.length).toBe(4);
    const legacy =
      "insert into routines(id,org_id,agent_id,name,prompt,target,trigger_type) select gen_random_uuid(),id,gen_random_uuid(),'Daily','Check','{}','schedule' from organizations where name='First'";
    await pg.exec(legacy);
    await migrateInSteps(db, migrationsFolder);
    await pg.exec(legacy);
    await pg.exec("insert into users(id,name,email) values('other','Other','other@example.test')");
    expect((await pg.query("select id,share_vitals from users order by id")).rows).toEqual([
      { id: "other", share_vitals: true },
      { id: "owner", share_vitals: true },
    ]);
    expect((await pg.query("select version,data from orbit_records")).rows).toEqual([
      { version: 1, data: { step: 1 } },
    ]);
    expect((await pg.query("select preflight from routines")).rows).toEqual([{ preflight: null }, { preflight: null }]);
    await pg.exec("update routines set preflight='new(channel.messages)'");
    await pg.exec("update routines set preflight='new(channel.posts)'");
    await expect(pg.exec("update routines set preflight='unknown'")).rejects.toThrow(/routines_preflight_check/);
    const link =
      "insert into routine_calendars(org_id,user_id,digest) select id,'owner','sample' from organizations where name=";
    await expect(pg.exec(link + "'Second'")).rejects.toThrow(/routine_calendars_member_fk/);
    await pg.exec(link + "'First'");
    await migrateInSteps(db, migrationsFolder);
    const known = knownMigrations(migrationsFolder);
    const applied = await appliedMigrations(db as unknown as Parameters<typeof appliedMigrations>[0]);
    expect(applied).toHaveLength(known.length);
    expect(checkMigrations(applied, known)).toBeNull();
    expect(checkMigrations(applied, known.slice(0, first))).toContain("newer");
    expect((await pg.query("select digest from routine_calendars")).rows).toEqual([{ digest: "sample" }]);
  } finally {
    await pg.close();
  }
}, 180_000);
