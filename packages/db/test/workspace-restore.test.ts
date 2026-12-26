import { expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import journal from "../migrations/meta/_journal.json";
import { type Database, migrateInSteps, migrationsFolder } from "../src/client";
import { appliedMigrations, assertMigrationsMatch, checkMigrations, knownMigrations } from "../src/migration-guard";

// Synthetic links only. Both archives stay in memory and load into fresh, separate databases.
const org = "11111111-1111-4111-8111-111111111111";
const machine = "22222222-2222-4222-8222-222222222222";
const agent = "33333333-3333-4333-8333-333333333333";
const task = "44444444-4444-4444-8444-444444444444";
const job = "55555555-5555-4555-8555-555555555555";

const seed = `
  insert into users(id,name,email) values ('owner','Owner','owner@example.test');
  insert into organizations(id,name) values ('${org}','Sample');
  insert into organization_members(org_id,user_id,role) values ('${org}','owner','owner');
  insert into sessions(id,user_id,expires_at,token,active_organization_id)
    values ('session','owner',now() + interval '1 day','fixture','${org}');
  insert into machines(id,org_id,name,paired_by_user_id) values ('${machine}','${org}','Sample PC','owner');
  insert into agents(id,org_id,name,handle,model,owner_user_id,machine_id)
    values ('${agent}','${org}','Helper','helper','test','owner','${machine}');
  insert into issues(id,org_id,number,title,status,created_by_type,created_by_id)
    values ('${task}','${org}',1,'Before','in_progress','person','owner');
  insert into issue_assignees(org_id,issue_id,assignee_type,assignee_id)
    values ('${org}','${task}','agent','${agent}');
  insert into outbox(id,org_id,kind,payload,status,attempts,locked_by,locked_until,dedupe_key)
    values ('${job}','${org}','test.task','{"issueId":"${task}"}','processing',1,'worker-a',
            now() + interval '1 hour','task:1');
`;

async function verifyLinks(pg: PGlite, title: string) {
  const result = await pg.query(`
    select s.id as session, u.id as owner, m.role, a.org_id, a.machine_id, a.id as agent_id,
           i.id as issue_id, i.title, i.status as stage, j.id as job_id, j.status, j.attempts, j.locked_by
    from sessions s
    join users u on u.id=s.user_id
    join organization_members m on m.user_id=u.id and m.org_id::text=s.active_organization_id
    join machines pc on pc.org_id=m.org_id and pc.paired_by_user_id=u.id and pc.deleted_at is null
    join agents a on a.org_id=pc.org_id and a.machine_id=pc.id and a.owner_user_id=u.id and a.deleted_at is null
    join issue_assignees x on x.org_id=a.org_id and x.assignee_type='agent' and x.assignee_id=a.id::text
    join issues i on i.org_id=x.org_id and i.id=x.issue_id and i.created_by_id=u.id
    join outbox j on j.org_id=i.org_id and j.payload->>'issueId'=i.id::text and j.dedupe_key='task:1'
    where s.token='fixture' and s.expires_at>now() and j.locked_until>now()
  `);
  expect(result.rows).toEqual([
    {
      session: "session",
      owner: "owner",
      role: "owner",
      org_id: org,
      machine_id: machine,
      agent_id: agent,
      issue_id: task,
      title,
      stage: "in_progress",
      job_id: job,
      status: "processing",
      attempts: 1,
      locked_by: "worker-a",
    },
  ]);
}

async function verifyChoice(pg: PGlite) {
  expect((await pg.query("select org_id,agent_id,language,speaker from orbi_voices")).rows).toEqual([
    { org_id: org, agent_id: agent, language: "pt", speaker: "pm_alex" },
  ]);
}

test("restores workspace snapshots on each side of 0405 without losing late writes or duplicating the leased job", async () => {
  const first = journal.entries.findIndex((entry) => entry.tag === "0405_workspace_features");
  expect(first).toBe(388);
  expect(journal.entries[first - 1]?.tag).toBe("0404_orbi_calls");
  expect(journal.entries[first + 1]?.tag).toBe("0406_telegram_edit_order");
  const known = knownMigrations(migrationsFolder);
  const previous = known.slice(0, first);

  let before: Blob;
  const source = new PGlite({ extensions: { vector } });
  try {
    await migrateInSteps(drizzle(source), migrationsFolder, first);
    await source.exec(seed);
    await verifyLinks(source, "Before");
    before = await source.dumpDataDir("none");
    expect(before.size).toBeGreaterThan(0);
  } finally {
    await source.close();
  }

  let after: Blob;
  const candidate = new PGlite({ extensions: { vector }, loadDataDir: before });
  try {
    const db = drizzle(candidate) as unknown as Database;
    const restored = await appliedMigrations(db);
    expect(restored).toHaveLength(first);
    expect(checkMigrations(restored, previous)).toBeNull();
    expect((await candidate.query("select to_regclass('public.orbi_voices') as voices")).rows).toEqual([
      { voices: null },
    ]);
    await verifyLinks(candidate, "Before");
    await assertMigrationsMatch(db, migrationsFolder);
    await migrateInSteps(db, migrationsFolder);
    await verifyLinks(candidate, "Before");
    await candidate.exec(`
      insert into orbi_voices(org_id,agent_id,language,speaker) values ('${org}','${agent}','pt','pm_alex');
      update issues set title='After' where id='${task}';
    `);
    await expect(
      candidate.transaction(async (tx) => {
        await tx.exec(`update issues set title='Uncommitted' where id='${task}'`);
        throw new Error("simulated activation failure");
      }),
    ).rejects.toThrow("simulated activation failure");
    await verifyLinks(candidate, "After");
    await verifyChoice(candidate);
    after = await candidate.dumpDataDir("none");
    expect(after.size).toBeGreaterThan(0);
  } finally {
    await candidate.close();
  }

  // The previous archive is stale now. The SQL writer below uses only columns known before 0405.
  const recovered = new PGlite({ extensions: { vector }, loadDataDir: after });
  try {
    const db = drizzle(recovered) as unknown as Database;
    const restored = await appliedMigrations(db);
    expect(restored).toHaveLength(known.length);
    expect(checkMigrations(restored, known)).toBeNull();
    expect(checkMigrations(restored, previous)).toContain("migrated by a newer version");
    await verifyLinks(recovered, "After");
    await verifyChoice(recovered);
    await recovered.exec(`update issues set title='Legacy writer' where id='${task}' and title='After'`);
    const duplicate = await recovered.query(`
      insert into outbox(id,org_id,kind,payload,dedupe_key)
      values (gen_random_uuid(),'${org}','test.task','{}','task:1')
      on conflict (dedupe_key) do nothing returning id
    `);
    expect(duplicate.rows).toEqual([]);
    await verifyLinks(recovered, "Legacy writer");
    await verifyChoice(recovered);
    const finish = (worker: string) =>
      recovered.query(
        `
      update outbox set status='done', completed_at=now(), locked_by=null, locked_until=null
      where id=$1 and locked_by=$2 and status='processing' returning id
    `,
        [job, worker],
      );
    expect((await finish("worker-b")).rows).toEqual([]);
    expect((await finish("worker-a")).rows).toEqual([{ id: job }]);
    expect((await finish("worker-a")).rows).toEqual([]);
    expect((await recovered.query("select id,status,attempts from outbox where dedupe_key='task:1'")).rows).toEqual([
      { id: job, status: "done", attempts: 1 },
    ]);
  } finally {
    await recovered.close();
  }
}, 180_000);
