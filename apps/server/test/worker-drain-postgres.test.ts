import { expect, test } from "bun:test";
import { createDatabase, type Database, rowsOf, sql } from "@cyryx-orbit/db";
import { createOutboxPump, releaseJobs } from "../../../packages/engine/src/outbox";
import { workerActivity } from "../src/worker-activity";

function controlUrl() {
  const raw = process.env.TEST_DATABASE_URL;
  if (process.env.NODE_ENV !== "test" || !raw || !URL.canParse(raw)) throw new Error("Isolated PostgreSQL required");
  const url = new URL(raw);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["127.0.0.1", "orbit-pg-201"].includes(url.hostname) ||
    url.pathname !== "/orbit_qa_201" ||
    !url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error("Refusing non-test PostgreSQL target or URL with credentials/options");
  return url;
}

async function session(db: Database, name: string) {
  const rows = rowsOf<{ pid: number; db: string }>(
    await db.execute(sql`select pg_backend_pid() as pid, current_database() as db`),
  );
  const [row] = rows;
  if (!row || row.db !== name || !Number.isInteger(row.pid)) throw new Error("Unexpected database or backend");
  return row.pid;
}

// Create from template0, never clone a workspace. No force, no terminating other sessions.
async function isolated(run: (a: Database, b: Database) => Promise<void>) {
  const control = controlUrl();
  const name = "orbit_drain_" + crypto.randomUUID().replaceAll("-", "");
  const connect = (url: URL, applicationName: string) => createDatabase({ url: url.href, poolMax: 1, applicationName });
  const admin = connect(control, "orbit-test-create");
  let created = false;
  try {
    try {
      await session(admin.db, "orbit_qa_201");
      await admin.db.execute(sql`create database ${sql.identifier(name)} template template0`);
      created = true;
    } finally {
      await admin.close();
    }
    const url = new URL(control);
    url.pathname = "/" + name;
    const a = connect(url, "orbit-test-old");
    try {
      await session(a.db, name);
      await a.migrate();
      const b = connect(url, "orbit-test-next");
      try {
        const first = await session(a.db, name);
        const second = await session(b.db, name);
        expect(first).not.toBe(second);
        await run(a.db, b.db);
        expect(await session(a.db, name)).toBe(first);
        expect(await session(b.db, name)).toBe(second);
      } finally {
        await b.close();
      }
    } finally {
      await a.close();
    }
  } finally {
    if (created) {
      const cleanup = connect(control, "orbit-test-cleanup");
      try {
        await session(cleanup.db, "orbit_qa_201");
        await cleanup.db.execute(sql`drop database ${sql.identifier(name)}`);
      } finally {
        await cleanup.close();
      }
    }
  }
}

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((done) => {
    release = done;
  });
  return { wait, release };
}

async function concurrentArrival(a: Database, b: Database, timeout: boolean) {
  const org = crypto.randomUUID();
  const oldTask = crypto.randomUUID();
  const lateTask = crypto.randomUUID();
  const insert = (id: string, n: number) => sql`
    insert into issues(id,org_id,number,title,created_by_type,created_by_id)
    values (${id},${org},${n},'Synthetic task','person','fixture')
  `;
  const queue = (id: string) => sql`
    insert into outbox(id,org_id,kind,payload,dedupe_key,next_attempt_at)
    values (gen_random_uuid(),${org},'test.task',jsonb_build_object('task',${id}::text),${id},'2000-01-01')
    on conflict (dedupe_key) do nothing returning id
  `;
  const snapshot = async (db: Database) =>
    Array.from(
      rowsOf(
        await db.execute(sql`
    select i.id, j.status, j.attempts, j.locked_by, j.locked_until is not null as leased
    from issues i left join outbox j on j.org_id=i.org_id and j.payload->>'task'=i.id::text
    where i.org_id=${org} order by i.number
  `),
      ),
    );
  await a.execute(sql`insert into organizations(id,name) values (${org}, 'Synthetic workspace')`);
  await a.execute(insert(oldTask, 1));
  expect(rowsOf(await a.execute(queue(oldTask)))).toHaveLength(1);

  const activity = workerActivity();
  const held = gate();
  const deadline = gate();
  const handled: string[] = [];
  const old = createOutboxPump(
    a,
    {
      "test.task": async (job) => {
        handled.push("old:" + job.payload.task);
        await held.wait;
      },
    },
    { workerId: "old", maxInFlight: 2 },
  );
  const next = createOutboxPump(
    b,
    {
      "test.task": async (job) => {
        handled.push("next:" + job.payload.task);
      },
    },
    { workerId: "next", maxInFlight: 2 },
  );
  const busy = { id: oldTask, status: "processing", attempts: 1, locked_by: "old", leased: true };
  const pending = { id: lateTask, status: "pending", attempts: 0, locked_by: null, leased: false };
  const done = { ...busy, status: "done", leased: false };
  let releases = 0;
  let settled: Promise<unknown> | undefined;
  try {
    await activity.run(async () => {
      expect(await old.pump()).toBe(1);
    });
    expect(handled).toEqual(["old:" + oldTask]);
    expect(await snapshot(b)).toEqual([busy]);
    expect(await next.pump()).toBe(0);
    activity.stop();
    const draining = activity
      .drain(() => old.idle(), deadline.wait)
      .then(() => {
        releases++;
        return releaseJobs(a, "old");
      });
    settled = Promise.allSettled([draining]);
    // Keep the first delivery running while a different backend inserts and commits a second task.
    await b.transaction(async (tx) => {
      await tx.execute(insert(lateTask, 2));
      expect(rowsOf(await tx.execute(queue(lateTask)))).toHaveLength(1);
      expect(rowsOf(await tx.execute(queue(lateTask)))).toHaveLength(0);
      expect(await snapshot(a)).toEqual([busy]);
    });
    if (timeout) {
      deadline.release();
      await expect(draining).rejects.toThrow("Worker drain deadline reached");
    }
    let woke = false;
    await activity.run(async () => {
      woke = true;
      await old.pump();
    });
    expect(woke).toBe(false);
    expect(releases).toBe(0);
    expect(await snapshot(a)).toEqual([busy, pending]);
    held.release();
    await old.idle();
    if (!timeout) expect(await draining).toBe(0);
    expect(releases).toBe(timeout ? 0 : 1);
    expect(await snapshot(b)).toEqual([done, pending]);
    expect(await next.pump()).toBe(1);
    await next.idle();
    expect(await next.pump()).toBe(0);
    expect(await snapshot(a)).toEqual([done, { ...done, id: lateTask, locked_by: "next" }]);
    expect(handled).toEqual(["old:" + oldTask, "next:" + lateTask]);
    expect(releases).toBe(timeout ? 0 : 1);
  } finally {
    held.release();
    await Promise.all([old.idle(), next.idle(), settled]);
  }
}

test.skipIf(process.env.ORBIT_QA_DISPOSABLE !== "1")(
  "two PostgreSQL backends preserve a held delivery and a concurrent task across drain and deadline",
  () =>
    isolated(async (a, b) => {
      await concurrentArrival(a, b, false);
      await concurrentArrival(a, b, true);
    }),
  180_000,
);
