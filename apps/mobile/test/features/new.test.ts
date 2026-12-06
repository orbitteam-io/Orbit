import { describe, expect, test } from "bun:test";
import type { Agent, DirectMessage } from "@cyryx-orbit/client";
import { createsRoutinesFor } from "@cyryx-orbit/client/lib/audience";
import { buildConversations } from "../../src/features/chats/logic";
import { AGENT_NAMES, askTargets, chatMatches, createItems, suggestAgentName } from "../../src/features/new/logic";
import { agent, at } from "./fixtures";

const dm = (channelId: string, who: { type: "agent" | "person"; id: string }, minutesAgo: number | null) =>
  ({
    channelId,
    with: { ...who, name: who.id, handle: who.id },
    lastMessage:
      minutesAgo === null
        ? null
        : { id: `m-${channelId}`, body: "oi", createdAt: at(minutesAgo), authorType: "person" },
    unread: 0,
  }) satisfies DirectMessage;

const rows = (dms: DirectMessage[]) => buildConversations({ channels: [], dms, threads: [] });

describe("New: the agents in its row", () => {
  const tycho = agent({ id: "tycho", name: "Tycho" });
  const nyx = agent({ id: "nyx", name: "Nyx" });
  const alya = agent({ id: "alya", name: "Alya" });
  const vega = agent({ id: "vega", name: "Vega" });

  test("the agent you talked to last comes first, then by recency, then the rest by name", () => {
    const list = askTargets(
      [tycho, nyx, alya, vega],
      rows([
        dm("d1", { type: "agent", id: "nyx" }, 120),
        dm("d2", { type: "agent", id: "tycho" }, 5),
        dm("d3", { type: "person", id: "tycho" }, 1),
        dm("d4", { type: "agent", id: "vega" }, null),
      ]),
    );
    expect(list.map((a) => a.id)).toEqual(["tycho", "nyx", "alya", "vega"]);
  });

  test("agents that don't talk to you are left out; nobody talked to means by name", () => {
    const list = askTargets([tycho, { ...nyx, canTalk: false }, alya], []);
    expect(list.map((a) => a.id)).toEqual(["alya", "tycho"]);
  });
});

describe("New: the search for a person or an agent", () => {
  const tycho = agent({ id: "tycho", name: "Tycho", role: "Vendas" });
  const alya = agent({ id: "alya", name: "Alya", role: "Dev", handle: "alya-dev" });
  const quiet = agent({ id: "quiet", name: "Bianca", canTalk: false });
  const people = [
    { userId: "me", name: "Ana Lima" },
    { userId: "u2", name: "Carla Souza" },
    { userId: "u3", name: "Bruno Reis" },
  ];

  test("no words: every agent that talks to you and every other person, each by name", () => {
    const found = chatMatches("", [tycho, quiet, alya], people, "me");
    expect(found.agents.map((a) => a.id)).toEqual(["alya", "tycho"]);
    expect(found.people.map((p) => p.userId)).toEqual(["u3", "u2"]);
  });

  test("agents match by name, role or handle; people by name, ignoring case and accents", () => {
    expect(chatMatches("vendas", [tycho, alya], people, "me").agents.map((a) => a.id)).toEqual(["tycho"]);
    expect(chatMatches("ALYA-D", [tycho, alya], people, "me").agents.map((a) => a.id)).toEqual(["alya"]);
    expect(chatMatches("sóuza", [tycho, alya], people, "me").people.map((p) => p.userId)).toEqual(["u2"]);
    expect(chatMatches("lima", [tycho, alya], people, "me").people).toEqual([]);
  });
});

describe("New: what its Create list offers", () => {
  const all = ["create_agents", "create_channels", "post", "manage_routines", "edit_wiki", "invite_people"] as const;

  test("everything, in order, for who may do it all", () => {
    expect(createItems({ permissions: all }, { createsRoutines: true })).toEqual([
      "agent",
      "channel",
      "task",
      "routine",
      "wiki",
      "invite",
    ]);
  });

  test("nothing without its permission (a conversation starts from the search, not from this list)", () => {
    expect(createItems({ permissions: [] }, { createsRoutines: false })).toEqual([]);
    expect(createItems(null, { createsRoutines: false })).toEqual([]);
  });

  test("a routine for who may make one for some agent (its owner's too), never for the permission alone", () => {
    expect(createItems({ permissions: ["post"] }, { createsRoutines: true })).toEqual(["task", "routine"]);
    // "Create routines" reaches only the agents whose audience takes the person (ADR 0085 addendum of 2026-11-17).
    expect(createItems({ permissions: all }, { createsRoutines: false })).toEqual([
      "agent",
      "channel",
      "task",
      "wiki",
      "invite",
    ]);
  });

  test("a routine asks its agent on its creator's behalf: setting up its routines without talking to it makes none", () => {
    // A named editor of an agent that doesn't answer them sets up its routines (ADR 0085 addendum of 2026-11-17), yet
    // the server makes a routine only for who it answers (`createsRoutinesFor`).
    const editorOnly = agent({ id: "nyx", name: "Nyx", canManageRoutines: true, canTalk: false });
    const answers = agent({ id: "tycho", name: "Tycho", canManageRoutines: true });
    // What New and Routines read from the directory.
    const offered = (agents: Agent[]) =>
      createItems({ permissions: ["post"] }, { createsRoutines: agents.some((a) => createsRoutinesFor(a)) });
    expect(offered([editorOnly])).toEqual(["task"]);
    expect(offered([editorOnly, answers])).toEqual(["task", "routine"]);
  });

  test("no new agent in a workspace being deleted, as on the web", () => {
    const deletion = { dueAt: null, requestedAt: null, requestedBy: null };
    expect(createItems({ permissions: all, deletion }, { createsRoutines: true })).not.toContain("agent");
  });
});

describe("New agent: the suggested name", () => {
  test("the first name nobody uses, ignoring case and accents", () => {
    expect(suggestAgentName([])).toBe(AGENT_NAMES[0]);
    expect(suggestAgentName(["leda", "NŸX"])).toBe("Tycho");
  });

  test("all taken: the first name with a number", () => {
    expect(suggestAgentName(["Leda", "Ana"], ["Leda", "Ana"])).toBe("Leda 2");
    expect(suggestAgentName(["Leda", "Leda 2"], ["Leda"])).toBe("Leda 3");
  });
});
