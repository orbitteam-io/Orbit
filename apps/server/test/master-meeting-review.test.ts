import { expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { eq, schema } from "@cyryx-orbit/db";
import { seedChannelPilot } from "../../../scripts/pilot-channel-fixture";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

type Link = { scope: string; version: number; expiresAt: string | null; provider: string };
type Receipt = {
  id: string;
  provider: string;
  threadRef: string;
  direct: boolean;
  review?: { version: number; scope: string; status: string };
};
type Detail = {
  state: string;
  version: number;
  draft?: string;
  proof?: string;
  digest?: string;
  text?: string;
  approvedAt?: string;
  sent: boolean;
};
type Overview = { inbox: Receipt[]; reviewLinks: Link[] };
const slack = {
  type: "event_callback",
  team_id: "sample-tenant",
  api_app_id: "sample-app",
  event_id: "other",
  event: {
    type: "app_mention",
    user: "sample-actor",
    channel: "sample-conversation",
    text: "Do not send. <script>private input</script>",
    ts: "",
  },
};
function signed(body: string, secret: string) {
  const stamp = String(Math.floor(Date.now() / 1000));
  return {
    "content-type": "application/json",
    "x-slack-request-timestamp": stamp,
    "x-slack-signature":
      "v0=" +
      createHmac("sha256", secret)
        .update("v0:" + stamp + ":" + body)
        .digest("hex"),
  };
}
test("channel review binds the authorization, actor, exact thread and draft without an external side effect", async () => {
  const t = await createTestServer({ env: { ALLOW_SIGNUP: "true", ORBIT_PILOT_FEATURES: "meetings,ingest" } });
  try {
    const owner = browser(t);
    await signUp(owner, "host@pilot.example");
    const { orgId, agentId } = await seedOrg(owner);
    const peer = await joinByInvitation(t, owner, orgId, "peer@pilot.example");
    const outsider = browser(t);
    await signUp(outsider, "elsewhere@pilot.example");
    const other = await seedOrg(outsider);
    const path = "/api/app/organizations/" + orgId + "/master/meetings";
    const list = async (viewer = owner) => (await (await viewer(path)).json()) as Overview;
    const cmd = async (json: unknown, status = 200, who = owner, root = path) => {
      const res = await who(root + "/inbox", { json });
      if (res.status !== status)
        throw new Error(
          "Unexpected private review status " + res.status + " expected " + status + " " + (await res.text()),
        );
      expect(res.headers.get("cache-control") ?? "").not.toContain("public");
      return (await res.json()) as Detail;
    };
    const calls = t.provider.calls.length;
    await seedChannelPilot(t, owner, orgId, agentId);
    const primary = await list();
    const policies = t.config.ORBIT_CHANNEL_INSTALLATIONS;
    if (!policies) throw new Error("Missing installation");
    const registrations = JSON.parse(policies);
    const postSlack = async (data: unknown) => {
      const body = JSON.stringify(data);
      return t.app.request("/api/orbit-channel/fixture-slack", {
        method: "POST",
        body,
        headers: signed(body, registrations[0].secret),
      });
    };
    const grant = primary.reviewLinks.find((l) => l.provider === "slack");
    const row = primary.inbox.find((r) => r.provider === "slack");
    const team = primary.inbox.find((r) => r.provider === "teams");
    if (!row?.review || !team?.review || !grant) throw new Error("Missing review");
    expect(primary.inbox).toHaveLength(2);
    expect(JSON.stringify(primary)).not.toContain("Teste local");
    expect(await list(peer)).toMatchObject({ inbox: [], reviewLinks: [] });
    const id = row.id,
      scope = grant.scope;
    const subject = { scope, id, version: row.review.version };
    const open = { ...subject, op: "open" };
    await cmd(open, 401, browser(t));
    await cmd(open, 404, peer);
    await cmd(open, 404, outsider, path.replace(orgId, other.orgId));
    await cmd({ ...open, scope: team.review.scope }, 404);
    await cmd({ ...open, provider: "teams" }, 400);
    expect((await cmd({ ...open, id: team.id, scope: team.review.scope })).text).toContain("cronograma");
    expect((await cmd(open)).text).toContain("capa");
    const prepare = { ...subject, op: "prepare", draft: "The updated mockup is ready for you." };
    await cmd({ ...prepare, draft: "token=abcdefgh1234" }, 400);
    await cmd({ ...prepare, send: true }, 400);
    const one = await cmd(prepare);
    expect(one).toMatchObject({
      state: "prepared",
      sent: false,
      version: 2,
      draft: prepare.draft,
      threadRef: row.threadRef,
    });
    expect(one).not.toHaveProperty("text");
    expect(JSON.stringify(await list())).not.toContain(prepare.draft);
    const firstProof = { op: "approve", id, scope, version: 2, digest: one.digest, proof: one.proof, authorized: true };
    await cmd({ ...firstProof, authorized: false }, 400);
    await cmd({ ...firstProof, id: team.id, scope: team.review.scope, version: 1 }, 409);
    await cmd({ ...firstProof, digest: "2".repeat(64) }, 409);
    await cmd({ ...firstProof, draft: "Change" }, 400);
    const revised = await cmd({ ...prepare, draft: "Revised reply.", version: 2 });
    await cmd(firstProof, 409);
    await cmd({ ...firstProof, version: 3 }, 409);
    const approve = { ...firstProof, version: 3, digest: revised.digest, proof: revised.proof };
    const [ok, again] = await Promise.all([cmd(approve), cmd(approve)]);
    expect(ok).toMatchObject({ state: "approved", sent: false, version: 4 });
    expect(again).toEqual(ok);
    const approved = await cmd({ ...open, version: 4 });
    expect(approved.draft).toBe("Revised reply.");
    expect(approved).not.toHaveProperty("proof");
    await cmd({ ...prepare, version: 4 }, 409);
    const audit = await t.db.select().from(schema.auditLog);
    expect(audit.filter((a) => a.action === "channel.approve")).toHaveLength(1);
    const records = schema.orbitRecords;
    const stored = JSON.stringify([await t.db.select().from(records), audit]);
    for (const v of [
      "capa da campanha",
      "cronograma",
      prepare.draft,
      "Revised reply.",
      one.proof ?? "",
      revised.proof ?? "",
    ])
      expect(stored).not.toContain(v);
    const configure = (patch: object) => {
      t.config.ORBIT_CHANNEL_INSTALLATIONS = JSON.stringify([{ ...registrations[0], ...patch }, registrations[1]]);
    };
    for (const patch of [
      { expiresAt: new Date(Date.now() - 10000).toISOString() },
      { conversations: [] },
      { tenant: "other" },
      { botId: "different" },
      { bindings: [{ actor: "sample-actor", userId: registrations[0].bindings[0].userId }] },
    ]) {
      configure(patch);
      await cmd({ ...open, version: 4 }, 404);
    }
    t.config.ORBIT_CHANNEL_INSTALLATIONS = policies;
    t.config.ORBIT_LOCAL_PROFILE = "private";
    await cmd({ ...open, version: 4 }, 404);
    expect((await list()).inbox).toHaveLength(0);
    expect((await postSlack(slack)).status).toBe(404);
    t.config.ORBIT_LOCAL_PROFILE = undefined;
    t.config.ORBIT_PILOT_WORKSPACES = [other.orgId];
    expect((await postSlack(slack)).status).toBe(404);
    t.config.ORBIT_PILOT_WORKSPACES = undefined;
    const incoming = (event_id: string, text: string, ms = Date.now()) => ({
      ...slack,
      event_id,
      event: { ...slack.event, text, ts: (ms / 1000).toFixed(3) },
    });
    const plain = incoming("safe", slack.event.text);
    expect((await postSlack(plain)).status).toBe(204);
    await postSlack(plain);
    await postSlack(incoming("sensitive", "password=do_not_store"));
    await postSlack(incoming("before", "past text", Date.now() - 60_000));
    const after = await list();
    expect(after.inbox).toHaveLength(5);
    expect(after.inbox.filter((item) => item.review)).toHaveLength(3);
    const safe = after.inbox.find((item) => item.review && item.id !== id && item.id !== team.id);
    if (!safe) throw new Error("Missing private reading");
    expect((await cmd({ ...open, id: safe.id })).text).toBe(slack.event.text);
    const erase = await cmd({ op: "erase", id: safe.id, scope, version: 1, authorized: true });
    expect(erase.state).toBe("erased");
    await cmd({ ...open, id: safe.id }, 404);
    await postSlack(plain);
    expect((await list()).inbox.filter((item) => item.review)).toHaveLength(2);
    const withdraw = { op: "withdraw", scope, version: 1, authorized: true };
    await cmd({ ...withdraw, authorized: false }, 400);
    await cmd(withdraw);
    await cmd({ ...open, version: 4 }, 404);
    await postSlack(incoming("later", "no consent"));
    expect((await list()).inbox.filter((item) => item.review)).toHaveLength(1);
    const redacted = await t.db.select().from(records).where(eq(records.key, id));
    expect(redacted[0]?.data).not.toHaveProperty("review");
    await cmd({ ...withdraw, op: "enable", version: 2 });
    await cmd({ ...open, version: 4 }, 404);
    await postSlack(incoming("again", "Inbox restored"));
    expect((await list()).inbox.filter((item) => item.review)).toHaveLength(2);
    await postSlack({ ...slack, event_id: "uninstall", event: { type: "app_uninstalled" } });
    expect((await list()).inbox).toHaveLength(1);
    await cmd({ ...withdraw, op: "enable", version: 3 }, 404);
    const [active] = await t.db.select().from(records).where(eq(records.key, team.id));
    if (!active) throw new Error("Missing private entry");
    const data = active.data as { review: { expiresAt: string } };
    data.review.expiresAt = "2020-01-01T00:00:00.000Z";
    await t.db.update(records).set({ data }).where(eq(records.key, team.id));
    await cmd({ ...open, id: team.id, scope: team.review.scope }, 404);
    const expired = await list();
    expect(expired.inbox[0]).not.toHaveProperty("review");
    expect((await t.db.select().from(records).where(eq(records.key, team.id)))[0]?.data).not.toHaveProperty("review");
    const activity = {
      type: "message",
      id: "sample-activity",
      channelId: "msteams",
      timestamp: new Date().toISOString(),
      recipient: { id: "sample-orbi" },
      from: { id: "sample-actor" },
      conversation: { id: "sample-conversation", conversationType: "groupChat", tenantId: "sample-tenant" },
      entities: [{ type: "mention", mentioned: { id: "sample-orbi" } }],
      textFormat: "plain",
      text: "Second conversation, shared activity ID",
      channelData: { tenant: { id: "sample-tenant" } },
    };
    const body = JSON.stringify(activity);
    const stamp = String(Math.floor(Date.now() / 1000));
    const signature =
      "v1=" +
      createHmac("sha256", registrations[1].secret)
        .update("v1:fixture-teams:sample-app:" + stamp + ":" + body)
        .digest("hex");
    const againInChannel = () =>
      t.app.request("/api/orbit-channel/fixture-teams", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-orbit-request-timestamp": stamp,
          "x-orbit-signature": signature,
        },
        body,
      });
    await Promise.all([againInChannel(), againInChannel()]);
    const channels = (await list()).inbox;
    expect(channels).toHaveLength(2);
    expect(channels.filter((x) => x.direct)).toHaveLength(1);
    expect(channels[0]?.threadRef).not.toBe(channels[1]?.threadRef);
    expect(t.provider.calls).toHaveLength(calls);
  } finally {
    await t.close();
  }
}, 90000);
