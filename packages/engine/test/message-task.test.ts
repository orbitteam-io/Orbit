import { expect, test } from "bun:test";
import { eq, schema } from "@cyryx-orbit/db";
import {
  addChannelMember,
  createChannel,
  getIssue,
  issueFromMessage,
  listIssues,
  markThreadConfidential,
  NotFoundError,
  postPersonMessage,
  removeChannelMember,
  setIssueAudience,
} from "../src";
import { addMember, setup } from "./fixtures";

test("a thread reply opens the same authorized task on retry and follows channel access", async () => {
  const f = await setup();
  try {
    const deps = { db: f.db, pubsub: f.pubsub },
      orgId = f.org.id,
      userId = f.owner.id;
    const peer = await addMember(f.db, orgId, "member", "Ari");
    const actor = { type: "person" as const, userId: peer.id };
    const room = await createChannel(f.db, userId, orgId, { name: "launch-review", visibility: "private" });
    await addChannelMember(f.db, userId, orgId, room.id, { userId: peer.id });
    const root = await postPersonMessage(deps, userId, orgId, room.id, { body: "Launch notes" });
    const reply = await postPersonMessage(deps, userId, orgId, room.id, {
      body: "Review onboarding",
      threadId: root.id,
    });
    const convert = () => issueFromMessage(deps, userId, orgId, reply.id);
    const [a, b] = await Promise.all([convert(), convert()]);
    expect(a.id).toBe(b.id);
    expect(a.source).toEqual({ type: "message", channelId: room.id, messageId: reply.id, threadId: root.id });
    expect(a.channelId).toBe(room.id);
    expect((await issueFromMessage(deps, peer.id, orgId, reply.id)).id).toBe(a.id);
    expect((await listIssues(f.db, actor, orgId)).map((i) => i.id)).toEqual([a.id]);
    await removeChannelMember(f.db, userId, orgId, room.id, { userId: peer.id });
    await expect(getIssue(f.db, actor, orgId, { id: a.id })).rejects.toBeInstanceOf(NotFoundError);
    await expect(issueFromMessage(deps, peer.id, orgId, reply.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(issueFromMessage(deps, userId, crypto.randomUUID(), reply.id)).rejects.toBeInstanceOf(NotFoundError);
    await addChannelMember(f.db, userId, orgId, room.id, { userId: peer.id });
    await setIssueAudience(deps, { type: "person", userId }, orgId, a.id, { mode: "people", userIds: [userId] });
    const separate = await issueFromMessage(deps, peer.id, orgId, reply.id);
    expect(separate.id).not.toBe(a.id);
    expect((await listIssues(f.db, actor, orgId)).map((i) => i.id)).toEqual([separate.id]);
  } finally {
    await f.close();
  }
}, 30000);

test("deleted, protected and confidential roots cannot be copied into a task", async () => {
  const f = await setup();
  try {
    const deps = { db: f.db, pubsub: f.pubsub },
      orgId = f.org.id,
      userId = f.owner.id,
      channelId = f.general.id;
    const post = (body: string, threadId?: string) =>
      postPersonMessage(deps, userId, orgId, channelId, { body, threadId });
    const root = await post("Roadmap");
    const reply = await post("Review", root.id);
    const denied = async (id: string) =>
      expect(issueFromMessage(deps, userId, orgId, id)).rejects.toBeInstanceOf(NotFoundError);
    const m = schema.messages;
    await f.db.update(m).set({ deletedAt: new Date() }).where(eq(m.id, root.id));
    await denied(root.id);
    await denied(reply.id);
    await f.db
      .update(m)
      .set({ deletedAt: null, meta: { confidential: true } })
      .where(eq(m.id, root.id));
    await denied(reply.id);
    await f.db.update(m).set({ meta: {} }).where(eq(m.id, root.id));
    await markThreadConfidential(f.db, { orgId, channelId, rootId: root.id });
    await denied(root.id);
    await denied(reply.id);
    expect(await listIssues(f.db, { type: "person", userId }, orgId)).toHaveLength(0);
  } finally {
    await f.close();
  }
}, 30000);
