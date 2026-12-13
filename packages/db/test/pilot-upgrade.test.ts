import { expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import journal from "../migrations/meta/_journal.json";
import { migrateInSteps, migrationsFolder } from "../src/client";

test("the 0386 index replacement keeps prior links unique, and 0402 preserves a prior writer", async () => {
  const client = new PGlite({ extensions: { vector } });
  try {
    const db = drizzle(client);
    const position = (tag: string) => journal.entries.findIndex((e) => e.tag === tag);
    const first = position("0386_surface_link_agent"),
      pilot = position("0402_orbit_pilot");
    expect(first).toBeGreaterThan(0);
    expect(pilot).toBeGreaterThan(first);
    await migrateInSteps(db, migrationsFolder, first);
    await client.exec(`insert into users(id,name,email) values('old','Legacy','old@example.com');
 insert into surface_links(id,user_id,surface,external_id,status) values(gen_random_uuid(),'old','test','alpha','active')`);
    await migrateInSteps(db, migrationsFolder, pilot);
    expect((await client.query("select external_id,agent_id from surface_links")).rows).toEqual([
      { external_id: "alpha", agent_id: null },
    ]);
    const oldWrite =
      "insert into surface_links(id,user_id,surface,external_id,status) values(gen_random_uuid(),'old','test','beta','active')";
    await expect(client.exec(oldWrite)).rejects.toThrow(/surface_links_one_per_account/);
    await client.exec("insert into organizations(id,name) values('11111111-1111-4111-8111-111111111111','First')");
    await migrateInSteps(db, migrationsFolder, pilot + 1);
    await expect(client.exec(oldWrite)).rejects.toThrow(/surface_links_one_per_account/);
    await client.exec(oldWrite.replace("'test'", "'second'"));
    await client.exec(`insert into orbit_records(org_id,area,key,owner_id,data) select id,'team','work:1','old','{}'::jsonb from organizations;
 update organizations set name='Updated' where name='First'`);
    expect((await client.query("select name from organizations")).rows).toEqual([{ name: "Updated" }]);
    expect((await client.query("select version from orbit_records")).rows).toEqual([{ version: 1 }]);
    await client.exec("delete from organizations where name='Updated'");
    expect((await client.query("select * from orbit_records")).rows).toHaveLength(0);
  } finally {
    await client.close();
  }
}, 180_000);
