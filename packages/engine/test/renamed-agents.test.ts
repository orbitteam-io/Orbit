import { afterEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@cyryx-orbit/db";
import type { ModelRequest } from "@cyryx-orbit/providers";
import { systemText } from "@cyryx-orbit/providers";
import type { FakeReply } from "@cyryx-orbit/providers/testing";
import {
  addChannelMember,
  archiveAgent,
  assignHandle,
  consolidateItem,
  createAgent,
  currentHandles,
  deleteAgent,
  drainOutbox,
  enableCaches,
  listMembers,
  postPersonMessage,
  refRule,
  resolveParticipants,
  updateAgent,
  updateMyProfile,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";
import { channelRoutine, fire } from "./routine-fixtures";

let f: Fixture;
afterEach(() => f?.close());

const post = (body: string) =>
  postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, { body });
const lastText = (req: ModelRequest) => JSON.stringify(req.messages.at(-1)?.content);

const addAgent = (name: string, handle: string, role: string) =>
  createAgent(
    f.db,
    f.owner.id,
    f.org.id,
    { name, handle, role, credentialId: f.credential.id },
    { model: "claude-sonnet-5-5" },
  );

const rename = (agentId: string, name: string, handle: string) =>
  updateAgent(f.db, f.owner.id, f.org.id, agentId, { name, handle });

/** Alya (@alya) in #general, renamed to Claudio (@claudio), as on its page. */
async function renamedAlya() {
  const alya = await addAgent("Alya", "alya", "Deimos");
  await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { agentId: alya.id });
  return rename(alya.id, "Claudio", "claudio");
}

/** @deimos calls one tool on "go", then answers "done"; every tool result it reads is kept. */
function callsTool(name: string, input: Record<string, unknown>, results: string[]) {
  return (req: ModelRequest): FakeReply => {
    const last = lastText(req);
    if (last.includes("tool_result")) {
      results.push(last);
      return { chunks: ["done"] };
    }
    return last.includes("go") ? { chunks: [], toolUses: [{ name, input }] } : { chunks: ["ok"] };
  };
}

const runsOf = (agentId: string) => f.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.agentId, agentId));

describe("a renamed agent's handle", () => {
  test("follows the new name: the one it leaves is kept, and both name it", async () => {
    f = await setup();
    const alya = await addAgent("Alya", "alya", "Deimos");
    const claudio = await updateAgent(f.db, f.owner.id, f.org.id, alya.id, { name: "Claudio", handle: "@Claudio " });

    expect(claudio.handle).toBe("claudio");
    expect(claudio.previousHandles).toEqual(["alya"]);
    expect(await currentHandles(f.db, f.org.id, ["alya", "claudio", "deimos", "ninguem", "Alya!"])).toEqual([
      "claudio",
      "claudio",
      "deimos",
      "ninguem",
      "Alya!",
    ]);
  });

  test("renaming back to the old name gives the old handle back; the other one still names it", async () => {
    f = await setup();
    const claudio = await renamedAlya();
    const alya = await rename(claudio.id, "Alya", "alya");

    expect(alya.handle).toBe("alya");
    expect(alya.previousHandles).toEqual(["claudio"]);
    expect(await currentHandles(f.db, f.org.id, ["claudio", "alya"])).toEqual(["alya", "alya"]);
  });

  test("an old handle a person has now is the person's, and an archived agent's old handles name nobody", async () => {
    f = await setup();
    const claudio = await renamedAlya();
    const argo = await addAgent("Argo", "argo", "Ops");
    await rename(argo.id, "Zeus", "zeus");
    // A person's handle set directly, as a workspace from before old handles were kept may have.
    await f.db
      .update(schema.organizationMembers)
      .set({ handle: "alya" })
      .where(eq(schema.organizationMembers.userId, f.owner.id));
    await archiveAgent(f.db, f.owner.id, f.org.id, argo.id);

    expect(await currentHandles(f.db, f.org.id, ["alya", "argo", "claudio"])).toEqual(["alya", "argo", "claudio"]);
    expect(await post("@alya oi")).toMatchObject({ mentionedAgentIds: [] });
    expect(await runsOf(claudio.id)).toHaveLength(0);
  });

  test("a handle another agent has or had, or a person has, is refused with a free one", async () => {
    f = await setup();
    const claudio = await renamedAlya();
    const argo = await addAgent("Argo", "argo", "Ops");
    await rename(argo.id, "Zeus", "zeus");
    const ana = (await listMembers(f.db, f.org.id)).find((m) => m.userId === f.owner.id)?.handle;
    expect(ana).toBe("ana");

    for (const [wanted, suggestion] of [
      ["deimos", "deimos-2"],
      ["argo", "argo-2"],
      ["zeus", "zeus-2"],
      ["ana", "ana-2"],
    ]) {
      await expect(rename(claudio.id, "Claudio", wanted as string)).rejects.toMatchObject({
        code: "agent.handle_taken",
        params: { handle: wanted, suggestion },
      });
    }
    // A new agent can't take an old handle either.
    await expect(addAgent("Alya", "alya", "Deimos")).rejects.toMatchObject({
      code: "agent.handle_taken",
      params: { handle: "alya", suggestion: "alya-2" },
    });
    // Nor a person.
    await expect(updateMyProfile(f.db, f.owner.id, f.org.id, { handle: "alya" })).rejects.toMatchObject({
      code: "handle.taken_by_agent",
    });
    const [row] = await f.db.select().from(schema.agents).where(eq(schema.agents.id, claudio.id));
    expect(row?.handle).toBe("claudio");
    expect(row?.previousHandles).toEqual(["alya"]);
  });

  test("a person who joins doesn't get an agent's handle, now or before; the old one still reaches the agent", async () => {
    f = await setup();
    const claudio = await renamedAlya();
    const alyaSouza = await addMember(f.db, f.org.id, "member", "Alya Souza");
    const claudioLima = await addMember(f.db, f.org.id, "member", "Claudio Lima");

    expect(await assignHandle(f.db, f.org.id, alyaSouza.id)).toBe("alya-2");
    expect(await assignHandle(f.db, f.org.id, claudioLima.id)).toBe("claudio-2");
    expect(await currentHandles(f.db, f.org.id, ["alya"])).toEqual(["claudio"]);
    expect(await post("@alya oi")).toMatchObject({ mentionedAgentIds: [claudio.id] });
  });

  test("deleting the agent frees the handles it had", async () => {
    f = await setup();
    const claudio = await renamedAlya();
    await deleteAgent({ db: f.db, pubsub: f.pubsub, hub: f.machineHub }, f.owner.id, f.org.id, claudio.id);

    expect((await addAgent("Alya", "alya", "Deimos")).handle).toBe("alya");
    expect((await addAgent("Claudio", "claudio", "Deimos")).handle).toBe("claudio");
  });
});

describe("the old handle still reaches the agent", () => {
  test("a new message that mentions it starts the renamed agent", async () => {
    f = await setup();
    const claudio = await renamedAlya();
    const message = await post("@alya o deploy de staging terminou?");

    expect(message.mentionedAgentIds).toEqual([claudio.id]);
    const runs = await runsOf(claudio.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.trigger).toBe("mention");
  });

  for (const [tool, input] of [
    ["ask_agent", { agent: "@alya", question: "Como é o deploy de staging?" }],
    ["tell_agent", { agent: "@alya", message: "O deploy terminou." }],
  ] as const) {
    test(`${tool} reaches it, named as it is now`, async () => {
      const results: string[] = [];
      f = await setup({ askAgent: true, reply: callsTool(tool, input, results) });
      const claudio = await renamedAlya();
      await post("@deimos go");
      await drainOutbox(f.db, f.handlers);

      expect(results[0]).not.toContain("No agent");
      expect(results[0]).toContain("@claudio");
      expect(await runsOf(claudio.id)).toHaveLength(1);
    });
  }

  test("a routine's text that names it: the run reads who it is now", async () => {
    const requests: ModelRequest[] = [];
    f = await setup({
      reply: (req) => {
        requests.push(req);
        return { chunks: ["ok"] };
      },
    });
    await renamedAlya();
    const routine = await channelRoutine(f, { prompt: "Pergunte à @alya se o deploy de staging terminou." });
    await fire(f, routine.id, new Date());
    await drainOutbox(f.db, f.handlers);

    expect(systemText(requests.at(-1)?.system ?? [])).toContain(
      "# Renamed agents\nSome text here names agents by a handle they had before: @alya is @claudio.",
    );
  });

  test("a note in memory that names it: the run reads who it is now", async () => {
    const requests: ModelRequest[] = [];
    f = await setup({
      reply: (req) => {
        requests.push(req);
        return { chunks: ["ok"] };
      },
    });
    await renamedAlya();
    await consolidateItem(f.db, {
      orgId: f.org.id,
      kind: "fact",
      scopeType: "channel",
      scopeId: f.general.id,
      channelIds: [f.general.id],
      content: "Quem cuida do deploy de staging é a @alya.",
      pinned: true,
    });
    await drainOutbox(f.db, f.handlers);
    await post("@deimos quem cuida do deploy?");
    await drainOutbox(f.db, f.handlers);

    const prompt = systemText(requests.at(-1)?.system ?? []);
    expect(prompt).toContain("Quem cuida do deploy de staging é a @alya.");
    expect(prompt).toContain("@alya is @claudio");
  });

  test("calendar participants and its own git branches", async () => {
    f = await setup();
    const claudio = await renamedAlya();

    expect(await resolveParticipants(f.db, f.org.id, ["@alya"])).toEqual([{ type: "agent", id: claudio.id }]);
    const push = { oldOid: "b".repeat(40), newOid: "a".repeat(40), ref: "refs/heads/orbit/alya/fix-login" };
    expect(refRule(push, claudio.handle, claudio.previousHandles)).toEqual({ ok: true });
    expect(refRule(push, claudio.handle)).toEqual({ grant: "orbit/alya/fix-login" });
  });
});

test("other agents' context names it as it is now, even on a server with its caches warm", async () => {
  const requests: ModelRequest[] = [];
  f = await setup({
    reply: (req) => {
      requests.push(req);
      return { chunks: ["ok"] };
    },
  });
  const alya = await addAgent("Alya", "alya", "Deimos");
  await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { agentId: alya.id });
  enableCaches();
  try {
    await post("@deimos oi");
    await drainOutbox(f.db, f.handlers);
    expect(systemText(requests.at(-1)?.system ?? [])).toContain("Alya (@alya, agent)");
    await rename(alya.id, "Claudio", "claudio");
    await post("@deimos e agora?");
    await drainOutbox(f.db, f.handlers);
  } finally {
    enableCaches(false);
  }
  const prompt = systemText(requests.at(-1)?.system ?? []);
  expect(prompt).toContain("Claudio (@claudio, agent)");
  expect(prompt).not.toContain("(@alya, agent)");
});
