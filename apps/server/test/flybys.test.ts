import { afterEach, beforeEach, expect, test } from "bun:test";
import { FLYBY_DEFAULT_CAP } from "@cyryx-orbit/engine";
import { browser, createTestServer, seedOrg, signUp, type TestServer } from "./harness";

let t: TestServer;
beforeEach(async () => {
  t = await createTestServer({ reply: () => ({ chunks: ["Feito."] }) });
});
afterEach(() => t.close());

test("an agent's goals and fly-bys over the API (ADR 0276)", async () => {
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId, agentId } = await seedOrg(owner);
  const api = (path: string, init?: Parameters<typeof owner>[1]) =>
    owner(`/api/app/organizations/${orgId}/agents/${agentId}${path}`, init);

  expect(await (await api("/flyby")).json()).toMatchObject({
    on: false,
    cadence: "thrice",
    cap: FLYBY_DEFAULT_CAP,
    canManage: true,
  });
  const on = await api("/flyby", { method: "PUT", json: { on: true, cadence: "hourly", tell: "acted" } });
  expect(on.status).toBe(200);
  expect(await on.json()).toMatchObject({ on: true, mode: "goals", cadence: "hourly", tell: "acted" });
  expect((await api("/flyby", { method: "PUT", json: { cadence: "weekly" } })).status).toBe(400);
  expect(await (await api("/flyby", { method: "PUT", json: { mode: "check_in" } })).json()).toMatchObject({
    on: true,
    mode: "check_in",
    tell: "acted",
  });

  const made = await api("/goals", { method: "POST", json: { title: "Inbox zero by 5 PM", may: ["Reply"] } });
  expect(made.status).toBe(201);
  const goal = (await made.json()) as { id: string; state: string };
  expect(goal.state).toBe("new");
  const changed = await api(`/goals/${goal.id}`, { method: "PATCH", json: { measure: "Unread emails" } });
  expect(await changed.json()).toMatchObject({ title: "Inbox zero by 5 PM", measure: "Unread emails" });
  expect(((await (await api("/goals")).json()) as { goals: unknown[] }).goals).toHaveLength(1);
  expect((await api(`/goals/${goal.id}`, { method: "DELETE" })).status).toBe(204);
  expect(((await (await api("/goals")).json()) as { goals: unknown[] }).goals).toHaveLength(0);

  // The fly-by's routine stays off the routines list.
  const list = (await (await owner(`/api/app/organizations/${orgId}/routines`)).json()) as { routines: unknown[] };
  expect(list.routines).toHaveLength(0);
});
