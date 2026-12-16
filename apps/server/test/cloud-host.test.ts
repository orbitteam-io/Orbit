import { expect, test } from "bun:test";
import { testConfig } from "@cyryx-orbit/config";
import { schema } from "@cyryx-orbit/db";
import { addHostComputer, createOrganization, listMachineRequests, setOrgStanding } from "@cyryx-orbit/engine";
import { browser, createTestServer, GOOGLE_ENV, googleSignIn, signUp } from "./harness";

const env = {
  PUBLIC_URL: "https://app.orbitteam.io",
  BILLING_URL: "https://billing.orbitteam.io",
  BILLING_LINK_SECRET: "b".repeat(48),
  OPERATOR_API_TOKEN: "o".repeat(48),
  BILLING_HOLD_NEW_WORKSPACES: "true",
  HOST_COMPUTER_TOKEN: "h".repeat(48),
  MACHINE_PROVISIONING: "external",
  ...GOOGLE_ENV,
};
test("only the official paid deployment can retain old host bindings", () => {
  for (const change of [
    { PUBLIC_URL: "https://other.test" },
    { BILLING_URL: "https://other.test" },
    { BILLING_HOLD_NEW_WORKSPACES: "false" },
    { ALLOW_SIGNUP: "true" },
  ]) {
    expect(() => testConfig({ ...env, ...change } as Record<string, string>)).toThrow();
  }
});
test("public signup keeps existing owners' host computers including through suspension, never adds a new one", async () => {
  const t = await createTestServer({ env });
  try {
    const b = browser(t, env.PUBLIC_URL);
    await signUp(b, "owner@example.com");
    const ownerId = ((await (await b("/api/app/me")).json()) as { user: { id: string } }).user.id;
    const { organization: org } = await createOrganization(t.db, ownerId, { name: "Legacy" });
    await addHostComputer(t.db, org.id);
    const sync = async (have: string[] = []) => {
      const res = await t.app.request("/api/machines/host/sync", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${env.HOST_COMPUTER_TOKEN}` },
        body: JSON.stringify({
          hostname: "srv",
          name: "Legacy server",
          os: "linux",
          arch: "x64",
          runnerVersion: "1.0",
          have,
        }),
      });
      expect(res.status).toBe(200);
      return ((await res.json()) as { orgs: { machineId: string; token?: string }[] }).orgs;
    };
    const first = await sync();
    expect(first).toHaveLength(1);
    expect(first[0]?.token).toBeTruthy();
    for (const state of ["suspended", "active"] as const) {
      await setOrgStanding({ db: t.db, pubsub: t.adapters.pubsub }, org.id, {
        state,
        reason: "review",
        notice: "shown",
        note: "migration",
      });
      const snapshot = await sync([org.id]);
      expect(snapshot).toHaveLength(1);
      expect(snapshot[0]?.machineId).toBe(first[0]?.machineId);
      expect(snapshot[0]?.token).toBeUndefined();
    }
    const other = browser(t, env.PUBLIC_URL);
    await signUp(other, "buyer@example.com");
    for (const who of [b, other]) {
      const made = await who("/api/app/organizations", { json: { name: "New cloud" } });
      expect(made.status).toBe(201);
      const id = ((await made.json()) as { organization: { id: string } }).organization.id;
      expect((await who(`/api/app/organizations/${id}/machines/host`, { json: {} })).status).toBe(404);
    }
    expect(await sync([org.id])).toHaveLength(1);
    expect(await t.db.select().from(schema.machines)).toHaveLength(1);
    expect((await listMachineRequests(t.db, "external", { limit: 10 })).requests).toHaveLength(0);
    const google = await googleSignIn(t, "web", "google@example.com");
    expect(
      ((await (await google.browser("/api/app/me", { origin: env.PUBLIC_URL })).json()) as { user: { email: string } })
        .user.email,
    ).toBe("google@example.com");
  } finally {
    await t.close();
  }
}, 90000);
