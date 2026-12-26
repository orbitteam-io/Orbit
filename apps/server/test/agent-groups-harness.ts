import { and, eq, schema } from "@cyryx-orbit/db";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

/** Local PGlite and Hono only. No listening socket, external accounts or task runner. */
export async function groupsFixture() {
  if (process.env.TEST_DATABASE_URL || process.env.DATABASE_URL) throw new Error("This fixture requires PGlite");
  const t = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
  try {
    const owner = browser(t);
    await signUp(owner, "owner@example.test");
    const lang = await owner("/api/app/me", { method: "PATCH", json: { locale: "pt-BR", auto: false } });
    if (lang.status !== 204) throw new Error("Portuguese fixture locale was not saved");
    const { orgId, agentId, channelId } = await seedOrg(owner);
    const base = "/api/app/organizations/" + orgId;
    const setup = await owner(base + "/onboarding", { method: "PATCH", json: { finished: true } });
    if (!setup.ok) throw new Error("Onboarding fixture failed");
    const member = await joinByInvitation(t, owner, orgId, "member@example.test");
    const create = async (path: string, json: Record<string, unknown>) => {
      const response = await owner(base + path, { json });
      if (!response.ok) throw new Error("Fixture failed at " + path + " (" + response.status + ")");
      const { id } = (await response.json()) as { id: string };
      if (!id) throw new Error("Missing id at " + path);
      return id;
    };
    const otherId = await create("/agents", { name: "Ops", handle: "ops" });
    const messageId = await create("/channels/" + channelId + "/messages", { body: "Registro A06" });
    await t.drain();
    const routineId = await create("/routines", {
      name: "Resumo A06",
      agentId,
      prompt: "Resuma o dia",
      target: { type: "channel", channelId },
      trigger: { type: "schedule", phrase: "dias úteis às 9h" },
    });
    const { agents, channels, channelMembers, routines } = schema;
    return {
      orgId,
      agentId,
      channelId,
      otherId,
      messageId,
      fetch: async (path: string, init: RequestInit) => {
        if (!path.startsWith("/api/")) throw new Error("Only local API calls are allowed");
        return owner(path, {
          method: init.method,
          headers: Object.fromEntries(new Headers(init.headers)),
          body: init.body,
        });
      },
      denied: async (source: string, destination: string) =>
        (await member(base + "/agent-groups/" + source + "/merge", { json: { destination } })).status,
      persisted: async () => {
        const [agent] = await t.db.select().from(agents).where(eq(agents.id, agentId));
        const [channel] = await t.db.select().from(channels).where(eq(channels.id, channelId));
        const [routine] = await t.db.select().from(routines).where(eq(routines.id, routineId));
        if (!agent || !channel || !routine) throw new Error("Missing agent, channel or routine");
        const memberships = await t.db
          .select({ id: channelMembers.id })
          .from(channelMembers)
          .where(and(eq(channelMembers.channelId, channelId), eq(channelMembers.agentId, agentId)));
        return {
          agentGroup: agent.groupId,
          channelGroup: channel.groupId,
          archived: agent.archivedAt !== null,
          active: routine.active,
          pausedReason: routine.pausedReason,
          memberships: memberships.map((item) => item.id),
        };
      },
      close: t.close,
    };
  } catch (error) {
    await t.close();
    throw error;
  }
}
