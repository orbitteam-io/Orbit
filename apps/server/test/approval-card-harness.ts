import { eq, schema } from "@cyryx-orbit/db";
import { grantScopes, type ToolSource } from "@cyryx-orbit/engine";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

/** Two in-memory sessions against the same PGlite server. No listener, worker or external tool. */
export async function approvalCardFixture() {
  if (process.env.TEST_DATABASE_URL) throw new Error("This fixture requires the in-memory database");
  let executions = 0;
  const source: ToolSource = {
    name: "test-github",
    tools: async () => [
      {
        name: "github_merge_pr",
        description: "Merge a pull request",
        scope: "github:pr.merge",
        inputSchema: { type: "object", properties: { pr: { type: "integer" } }, required: ["pr"] },
        describe: ({ pr }) => ({ title: `Merge PR #${pr}`, detail: `PR #${pr} → main` }),
        execute: async () => {
          executions++;
          return { content: "merged" };
        },
      },
    ],
  };
  let asked = true;
  const t = await createTestServer({
    toolSources: [source],
    reply: () => {
      if (asked) return { chunks: ["No further action."] };
      asked = true;
      return {
        chunks: [],
        toolUses: [
          {
            name: "github_merge_pr",
            input: { pr: 42, why: "CI passed and the review is done. Merge PR #42 into main to deliver the fix." },
          },
        ],
      };
    },
  });
  try {
    const owner = browser(t);
    await signUp(owner, "owner@example.com");
    const lang = await owner("/api/app/me", { method: "PATCH", json: { locale: "pt-BR", auto: false } });
    if (lang.status !== 204) throw new Error("Portuguese fixture locale was not saved");
    const { orgId, channelId, agentId } = await seedOrg(owner);
    const base = `/api/app/organizations/${orgId}`;
    const setup = await owner(`${base}/onboarding`, { method: "PATCH", json: { finished: true } });
    if (!setup.ok) throw new Error(`Onboarding fixture failed: ${setup.status}`);
    const other = await joinByInvitation(t, owner, orgId, "other@example.com", { role: "admin" });
    const me = await other("/api/app/me");
    const otherId = ((await me.json()) as { user: { id: string } }).user.id;
    await grantScopes(t.db, orgId, agentId, [{ connectionId: null, scope: "github:pr.merge" }]);
    await t.drain();
    asked = false;
    const posted = await owner(`${base}/channels/${channelId}/messages`, { json: { body: "@deimos merge 42" } });
    if (!posted.ok) throw new Error(`Posting the fixture failed: ${posted.status}`);
    await t.drain();
    return {
      orgId,
      agentId,
      otherId,
      fetch: async (path: string, init: RequestInit) => {
        if (!path.startsWith("/api/")) throw new Error("Only local API calls are allowed");
        return owner(path, {
          method: init.method,
          headers: Object.fromEntries(new Headers(init.headers)),
          body: init.body,
        });
      },
      refuse: (id: string) => other(`${base}/approvals/${id}/refuse`, { json: { reason: "Stop this merge" } }),
      persisted: async (id: string) => {
        await t.drain();
        const a = schema.approvals;
        const [row] = await t.db
          .select({ status: a.status, decidedByUserId: a.decidedByUserId, executedAt: a.executedAt })
          .from(a)
          .where(eq(a.id, id));
        if (!row) throw new Error("Missing persisted approval");
        return { ...row, executions };
      },
      close: () => t.close(),
    };
  } catch (error) {
    await t.close();
    throw error;
  }
}
