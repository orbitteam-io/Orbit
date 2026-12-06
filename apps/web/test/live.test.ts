import { describe, expect, test } from "bun:test";
import type { ActiveRun, ChannelEvent, Message } from "@cyryx-orbit/client";
import {
  applyChannelEvent,
  applyReceiptEvent,
  applyTyping,
  applyTypingEvent,
  emptyStreams,
  expectReply,
  expireTyping,
  receiptTicks,
  receiptView,
  reconcileRuns,
  runsInChannel,
  seedReceipt,
  seedReceipts,
  stopTyping,
  TYPING_TTL_MS,
  typingIn,
  typingThrottle,
} from "@cyryx-orbit/client";
import { createStreamsStore } from "@/realtime/context";

const base = { channelId: "c1", threadId: "m1", runId: "r1", agentId: "alya" };

describe("agent activity: thinking → typing → idle", () => {
  test("a mention shows 'pensando' at once; the first server event replaces the provisional row", () => {
    // The server announces at post time (runId null), then the run thinks.
    let s = applyChannelEvent(emptyStreams, { type: "agent.thinking", ...base, runId: null });
    expect(runsInChannel(s, "c1")).toMatchObject([{ status: "thinking", provisional: true }]);
    s = expectReply(s, { channelId: "c1", threadId: "m1", agentId: "alya" });
    expect(runsInChannel(s, "c1")).toHaveLength(1);
    s = applyChannelEvent(s, { type: "agent.thinking", ...base });
    expect(runsInChannel(s, "c1")).toMatchObject([{ runId: "r1", status: "thinking" }]);
    expect(runsInChannel(s, "c1").some((r) => r.provisional)).toBe(false);
    s = applyChannelEvent(s, { type: "agent.typing", ...base });
    s = applyChannelEvent(s, { type: "agent.delta", ...base, seq: 1, text: "Achei" });
    // It writes; its words wait for its message.
    expect(runsInChannel(s, "c1")).toMatchObject([{ status: "running" }]);
    expect(JSON.stringify(runsInChannel(s, "c1"))).not.toContain("Achei");
    s = applyChannelEvent(s, { type: "agent.idle", ...base });
    expect(runsInChannel(s, "c1")).toEqual([]);
  });

  test("today's events work the same way: agent.run running without text is 'thinking'", () => {
    let s = applyChannelEvent(emptyStreams, { type: "agent.run", ...base, status: "running" });
    expect(runsInChannel(s, "c1")[0]?.status).toBe("thinking");
    s = applyChannelEvent(s, { type: "agent.delta", ...base, seq: 1, text: "Oi" });
    expect(runsInChannel(s, "c1")[0]?.status).toBe("running");
    s = applyChannelEvent(s, { type: "run.finished", ...base, status: "failed", error: "budget_exceeded" });
    expect(runsInChannel(s, "c1")[0]?.status).toBe("failed");
  });

  test("a run that fails says why in words from its first event, never its stored code until run.finished comes", () => {
    const failure = {
      error: "cli_failed: Claude Code: prompt is too long",
      errorCode: "run.cli_failed",
      errorParams: { brain: "Claude Code", detail: "prompt is too long" },
    };
    const s = applyChannelEvent(emptyStreams, { type: "agent.run", ...base, status: "failed", ...failure });
    expect(runsInChannel(s, "c1")[0]).toMatchObject({ status: "failed", ...failure });
  });

  test("an agent's reply message settles its provisional row", () => {
    let s = expectReply(emptyStreams, { channelId: "c1", threadId: "m1", agentId: "alya" });
    const reply = { id: "m2", agentRunId: "r1", threadId: "m1", author: { type: "agent", id: "alya" } } as Message;
    s = applyChannelEvent(s, { type: "message.created", channelId: "c1", messageId: "m2", message: reply });
    expect(runsInChannel(s, "c1")).toEqual([]);
  });
});

describe("typing", () => {
  const ids = (who: { id: string }[]) => who.map((w) => w.id);

  test("people typing expire after a few seconds and stop when their message arrives", () => {
    let s = applyTyping({}, "c1", "marisa", 1000);
    expect(typingIn(s, "c1", 1000 + TYPING_TTL_MS - 1)).toEqual([{ id: "marisa", kind: "typing" }]);
    expect(typingIn(s, "c1", 1000 + TYPING_TTL_MS + 1)).toEqual([]);
    expect(typingIn(s, "c1", 1000, "marisa")).toEqual([]);
    s = stopTyping(s, "c1", "marisa");
    expect(typingIn(s, "c1", 1000)).toEqual([]);
  });

  test("typing in a thread shows in that thread only; the latest frame says where", () => {
    let s = applyTyping({}, "c1", "marisa", 1000, TYPING_TTL_MS, "t1");
    s = applyTyping(s, "c1", "joao", 1000);
    expect(ids(typingIn(s, "c1", 1000))).toEqual(["joao"]);
    expect(ids(typingIn(s, "c1", 1000, undefined, "t1"))).toEqual(["marisa"]);
    expect(typingIn(s, "c1", 1000, undefined, "t2")).toEqual([]);
    // She moved to the conversation itself.
    s = applyTyping(s, "c1", "marisa", 2000);
    expect(ids(typingIn(s, "c1", 2000))).toEqual(["marisa", "joao"]);
    expect(typingIn(s, "c1", 2000, undefined, "t1")).toEqual([]);
  });

  test("recording a voice message is a kind of its own; the latest frame per person wins, and her message ends it", () => {
    let s = applyTyping({}, "c1", "marisa", 1000, 5000, null, "voice");
    s = applyTyping(s, "c1", "joao", 1000);
    expect(typingIn(s, "c1", 1000)).toEqual([
      { id: "marisa", kind: "voice" },
      { id: "joao", kind: "typing" },
    ]);
    // She started writing: only that shows now.
    s = applyTyping(s, "c1", "marisa", 2000);
    expect(typingIn(s, "c1", 2000)[0]).toEqual({ id: "marisa", kind: "typing" });
    s = applyTyping(s, "c1", "marisa", 3000, 5000, null, "voice");
    expect(typingIn(s, "c1", 3000)[0]).toEqual({ id: "marisa", kind: "voice" });
    // Gone 5 s after her last frame (paused, deleted), or at once when her voice message arrives.
    expect(ids(typingIn(s, "c1", 8001))).toEqual([]);
    expect(ids(typingIn(stopTyping(s, "c1", "marisa"), "c1", 3000))).toEqual(["joao"]);
  });

  test("what ran out is dropped on time (a store sweeping it re-renders); nothing ran out, the same state", () => {
    let s = applyTyping({}, "c1", "marisa", 1000, 5000);
    s = applyTyping(s, "c1", "joao", 3000, 5000);
    expect(expireTyping(s, 5999)).toBe(s);
    const swept = expireTyping(s, 6000);
    expect(Object.keys(swept.c1 ?? {})).toEqual(["joao"]);
    expect(Object.keys(expireTyping(swept, 8000).c1 ?? {})).toEqual([]);
  });

  test("our own typing frames are throttled to one every 3 s", () => {
    const shouldSend = typingThrottle(3000);
    expect([0, 500, 2999, 3000, 3100, 6000].map((t) => shouldSend(t))).toEqual([true, false, false, true, false, true]);
    // A new message goes at once, so a second message right after the first shows as typing.
    const send = typingThrottle(3000);
    expect(send(0, "o")).toBe(true);
    expect(send(500, "oi")).toBe(false);
    // Sent (the field cleared without a change event), then a suggestion tapped: several characters at once.
    expect(send(1500, "Preciso ")).toBe(true);
    expect(send(1600, "Preciso d")).toBe(false);
    expect(send(1700, "Precis")).toBe(false);
    // Pasted into an emptied field.
    expect(send(1800, "")).toBe(false);
    expect(send(1900, "olha o relatório de ontem")).toBe(true);
  });

  test("voice frames go through the same throttle: the switch at once, then one every 3 s, and writing takes over", () => {
    const send = typingThrottle(3000);
    // Recording: one frame at once, then every 3 s.
    expect([0, 1000, 2999, 3000, 4000, 6000].map((t) => send(t, undefined, "voice"))).toEqual([
      true,
      false,
      false,
      true,
      false,
      true,
    ]);
    // Sent: writing right after shows at once, and the take still uploading waits while she writes.
    expect(send(6500, "e mais")).toBe(true);
    expect(send(7000, undefined, "voice", true)).toBe(false);
    expect(send(9000, "e mais uma coisa", "typing")).toBe(false);
    expect(send(11_000, undefined, "voice", true)).toBe(false);
    // Three seconds without writing: it shows again, at once.
    expect(send(12_000, undefined, "voice", true)).toBe(true);
    // Writing again takes over at once.
    expect(send(12_100, "e mais uma coisa!")).toBe(true);
  });

  test("a take recorded right after a typed message tells at once, so the agent asked in it waits for the take", () => {
    const send = typingThrottle(3000);
    expect(send(0, "@")).toBe(true);
    expect(send(600, "@deimos olha isso")).toBe(false);
    // Sent at 1 s; the microphone half a second later. The server's grace for a sign of more is 1.2 s.
    expect(send(1500, undefined, "voice")).toBe(true);
    expect(send(2500, undefined, "voice")).toBe(false);
    expect(send(4500, undefined, "voice")).toBe(true);
  });

  test("a message ends its author's line, also one too big for its event that only names them; an agent's ends none", () => {
    const s = applyTypingEvent(
      {},
      { type: "user.typing", channelId: "c1", threadId: null, userId: "marisa", ttlMs: 5000, kind: "voice" },
      1000,
    );
    expect(typingIn(s, "c1", 1000)).toEqual([{ id: "marisa", kind: "voice" }]);
    const created = { type: "message.created", channelId: "c1", messageId: "m1" } as const;
    const byMarisa = { id: "m1", channelId: "c1", author: { type: "person", id: "marisa" } } as Message;
    expect(typingIn(applyTypingEvent(s, { ...created, message: byMarisa }, 1500), "c1", 1500)).toEqual([]);
    expect(typingIn(applyTypingEvent(s, { ...created, authorUserId: "marisa" }, 1500), "c1", 1500)).toEqual([]);
    expect(applyTypingEvent(s, { ...created, authorUserId: null }, 1500)).toBe(s);
    expect(
      applyTypingEvent(s, { ...created, message: { ...byMarisa, author: { type: "agent", id: "alya" } } }, 1500),
    ).toBe(s);
  });
});

describe("receipts", () => {
  const person = (mentioned: string[] = []) =>
    ({ id: "m1", author: { type: "person", id: "u" }, mentionedAgentIds: mentioned }) as unknown as Message;
  const step = (s: ReturnType<typeof seedReceipt>, e: Partial<ChannelEvent> & { type: string }) =>
    applyReceiptEvent(s, { channelId: "c1", ...e } as ChannelEvent);

  test("mentioned → vai responder → respondendo → esperando aprovação → respondendo → respondeu", () => {
    let s = seedReceipt({}, person(["alya"]));
    expect(receiptView(s.m1).status).toEqual({ kind: "picked", agents: ["alya"] });
    s = step(s, { type: "agent.run", threadId: "m1", runId: "r", agentId: "alya", status: "running" });
    expect(receiptView(s.m1).status?.kind).toBe("claimed");
    s = step(s, { type: "agent.run", threadId: "m1", runId: "r", agentId: "alya", status: "waiting_approval" });
    expect(receiptView(s.m1).status?.kind).toBe("waiting");
    s = step(s, { type: "agent.run", threadId: "m1", runId: "r", agentId: "alya", status: "running" });
    expect(receiptView(s.m1).status?.kind).toBe("claimed");
    s = step(s, { type: "message.handled", messageId: "m1", agentId: "alya" });
    expect(receiptView(s.m1)).toMatchObject({ status: { kind: "handled", agents: ["alya"] }, done: true });
    // A late "routed" doesn't move it back.
    s = step(s, { type: "message.routed", messageId: "m1", seenBy: ["alya"], pickedBy: ["alya"] });
    expect(receiptView(s.m1).status?.kind).toBe("handled");
  });

  test("routed to one agent that passed: 'Ninguém respondeu', never 'Respondeu', live and after a reload", () => {
    const routedTo = (agents: string[]) =>
      step(seedReceipt({}, person()), {
        type: "message.routed",
        messageId: "m1",
        seenBy: agents,
        pickedBy: agents,
        runs: agents.map((agentId, i) => ({ agentId, runId: `r${i}` })),
      });
    // The executor's order when it passes (`endQuietly`).
    let s = routedTo(["alya"]);
    s = step(s, { type: "agent.run", threadId: "m1", runId: "r0", agentId: "alya", status: "running" });
    s = step(s, { type: "agent.passed", threadId: "m1", runId: "r0", agentId: "alya" });
    s = step(s, { type: "agent.run", threadId: "m1", runId: "r0", agentId: "alya", status: "done" });
    s = step(s, { type: "run.finished", threadId: "m1", runId: "r0", agentId: "alya", status: "done" });
    s = step(s, {
      type: "message.handled",
      messageId: "m1",
      agentId: "alya",
      runId: "r0",
      status: "done",
      passed: true,
    });
    expect(s.m1?.agents).toEqual([["alya", "passed"]]);
    expect(receiptView(s.m1)).toMatchObject({ status: { kind: "passed", agents: ["alya"] }, done: true });
    expect(receiptTicks(s.m1)).toBe("checks");
    // After a reload: the list says it passed.
    const listed = seedReceipt({}, {
      ...person(),
      receipts: {
        seenBy: ["alya"],
        pickedBy: ["alya"],
        handled: [{ agentId: "alya", runId: "r0", status: "done", passed: true }],
      },
    } as Message);
    expect(receiptView(listed.m1).status).toEqual({ kind: "passed", agents: ["alya"] });
    expect(receiptTicks(listed.m1)).toBe("checks");
    // One answer is the answer, whoever else passed.
    let two = routedTo(["alya", "argo"]);
    two = step(two, {
      type: "message.handled",
      messageId: "m1",
      agentId: "alya",
      runId: "r0",
      status: "done",
      passed: true,
    });
    two = step(two, { type: "message.handled", messageId: "m1", agentId: "argo", runId: "r1", status: "done" });
    expect(receiptView(two.m1).status).toEqual({ kind: "handled", agents: ["argo"] });
    expect(two.m1?.agents).toEqual([
      ["alya", "passed"],
      ["argo", "handled"],
    ]);
  });

  test("a run canceled before it ran didn't reply; one canceled once started reads canceled", () => {
    let s = seedReceipt({}, person(["alya"]));
    s = step(s, {
      type: "message.routed",
      messageId: "m1",
      seenBy: ["alya"],
      pickedBy: ["alya"],
      runs: [{ agentId: "alya", runId: "r" }],
    });
    // cancel.ts, for a run nobody was executing.
    s = step(s, {
      type: "message.handled",
      messageId: "m1",
      agentId: "alya",
      runId: "r",
      status: "canceled",
      passed: true,
    });
    expect(receiptView(s.m1).status).toEqual({ kind: "passed", agents: ["alya"] });
    const listed = (passed: boolean) =>
      seedReceipt({}, {
        ...person(["alya"]),
        receipts: {
          seenBy: ["alya"],
          pickedBy: ["alya"],
          handled: [{ agentId: "alya", runId: "r", status: "canceled", ...(passed ? { passed: true } : {}) }],
        },
      } as Message);
    expect(receiptView(listed(true).m1).status?.kind).toBe("passed");
    expect(receiptView(listed(false).m1).status).toEqual({ kind: "canceled", agents: ["alya"] });
    expect(receiptTicks(listed(false).m1)).toBe("checks");
  });

  test("waiting on its plan or budget reads that wait, never 'waiting for your answer', and a cancel ends it", () => {
    const routed = step(seedReceipt({}, person(["alya"])), {
      type: "message.routed",
      messageId: "m1",
      seenBy: ["alya"],
      pickedBy: ["alya"],
      runs: [{ agentId: "alya", runId: "r" }],
    });
    // executor.ts `waitForUsage`: the run parks on the plan's limit.
    let s = step(routed, {
      type: "run.finished",
      threadId: "m1",
      runId: "r",
      agentId: "alya",
      status: "waiting_input",
      usage: "plan",
    });
    expect(receiptView(s.m1).status).toEqual({ kind: "plan", agents: ["alya"] });
    expect(receiptTicks(s.m1)).toBe("check");
    // A message sent into it while it waits shows the same wait.
    s = step(s, { type: "agent.run.steered", messageId: "m2", runId: "r", agentId: "alya", usage: "plan" } as never);
    expect(receiptView(s.m2).status).toEqual({ kind: "plan", agents: ["alya"] });
    // "Não rodar": cancel.ts finishes a run nobody executes.
    s = step(s, { type: "run.finished", threadId: "m1", runId: "r", agentId: "alya", status: "canceled" });
    expect(receiptView(s.m1).status).toEqual({ kind: "canceled", agents: ["alya"] });
    expect(receiptView(s.m2).status).toEqual({ kind: "canceled", agents: ["alya"] });
    // The budget, after a reload.
    const listed = seedReceipt({}, {
      ...person(["alya"]),
      receipts: {
        seenBy: ["alya"],
        pickedBy: ["alya"],
        handled: [{ agentId: "alya", runId: "r", status: "waiting_input", usage: "budget" }],
      },
    } as Message);
    expect(receiptView(listed.m1).status).toEqual({ kind: "budget", agents: ["alya"] });
    // A question asked is still "waiting for your answer".
    const asked = step(routed, {
      type: "run.finished",
      threadId: "m1",
      runId: "r",
      agentId: "alya",
      status: "waiting_input",
    });
    expect(receiptView(asked.m1).status?.kind).toBe("asking");
  });

  test("a message sent into a run that then passed didn't get a reply either, live as after a reload", () => {
    // m1 started the run, m2 went into it (`agent.run.steered`); only m1 gets `message.handled`.
    let s = step(seedReceipt({}, person()), {
      type: "message.routed",
      messageId: "m1",
      seenBy: ["alya"],
      pickedBy: ["alya"],
      runs: [{ agentId: "alya", runId: "r" }],
    });
    s = step(s, { type: "agent.run.steered", messageId: "m2", runId: "r", agentId: "alya" } as never);
    s = step(s, { type: "agent.run", threadId: "m1", runId: "r", agentId: "alya", status: "done" });
    s = step(s, { type: "run.finished", threadId: "m1", runId: "r", agentId: "alya", status: "done", passed: true });
    expect(s.m2?.agents).toEqual([["alya", "passed"]]);
    expect(receiptView(s.m2).status).toEqual({ kind: "passed", agents: ["alya"] });
  });

  test("an agent's message that mentions agents: whom it handed off to, the one only mentioned, never 'nobody'", () => {
    const byTycho = {
      id: "m1",
      author: { type: "agent", id: "tycho" },
      mentionedAgentIds: ["alya"],
    } as unknown as Message;
    let s = seedReceipt({}, byTycho);
    // No guess: the judge decides whom it hands off to (ADR 0089).
    expect(receiptView(s.m1)).toMatchObject({ seen: ["alya"], status: null });
    s = step(s, {
      type: "message.routed",
      messageId: "m1",
      seenBy: ["alya"],
      pickedBy: [],
      referenced: ["alya"],
      strategy: "mention",
    });
    expect(receiptView(s.m1)).toMatchObject({ seen: ["alya"], status: null, referenced: ["alya"] });
    // From the list after a reload, the same.
    const listed = seedReceipt({}, {
      ...byTycho,
      receipts: { seenBy: ["alya"], pickedBy: [], handled: [], blocked: [], referenced: ["alya"] },
    } as unknown as Message);
    expect(receiptView(listed.m1)).toMatchObject({ status: null, referenced: ["alya"] });
    // Handed off: who answers, as under a person's message.
    s = step(seedReceipt({}, byTycho), {
      type: "message.routed",
      messageId: "m1",
      seenBy: ["alya"],
      pickedBy: ["alya"],
    });
    expect(receiptView(s.m1).status).toEqual({ kind: "picked", agents: ["alya"] });
    // An agent's message that mentions nobody has no receipt.
    expect(seedReceipt({}, { ...byTycho, mentionedAgentIds: [] } as unknown as Message)).toEqual({});
  });

  test("seen by two, picked by nobody: 'Nenhum agente vai responder'", () => {
    let s = seedReceipt({}, person());
    expect(receiptView(s.m1).status).toBeNull();
    s = step(s, { type: "message.routed", messageId: "m1", seenBy: ["alya", "argo"], pickedBy: [] });
    expect(receiptView(s.m1)).toMatchObject({ seen: ["alya", "argo"], status: { kind: "nobody" } });
  });

  test("past the workspace's platform AI nobody is asked: the row says to mention an agent, live and from the list", () => {
    const live = step(seedReceipt({}, person()), {
      type: "message.routed",
      messageId: "m1",
      seenBy: [],
      pickedBy: [],
      strategy: "none",
      reason: "platform_cap",
    });
    expect(receiptView(live.m1)).toMatchObject({ seen: [], status: { kind: "platform_cap" } });
    const listed = seedReceipt(
      {},
      { ...person(), receipts: { seenBy: [], pickedBy: [], handled: [], platformCap: true } },
    );
    expect(receiptView(listed.m1).status).toEqual({ kind: "platform_cap" });
    // Routed again later (answer now), the new decision says what happens.
    const again = step(live, { type: "message.routed", messageId: "m1", seenBy: ["alya"], pickedBy: ["alya"] });
    expect(receiptView(again.m1).status).toEqual({ kind: "picked", agents: ["alya"] });
  });

  test("who picked: kept from the decision and from the list; a decision from before says nothing", () => {
    const plan = { step: "plan" as const, brand: "claude" as const, ownerId: "u" };
    let s = seedReceipt({}, person());
    s = step(s, { type: "message.routed", messageId: "m1", seenBy: ["alya"], pickedBy: ["alya"], decidedBy: plan });
    expect(receiptView(s.m1)).toMatchObject({ status: { kind: "picked", agents: ["alya"] }, decidedBy: plan });
    // The run's own events keep it.
    s = step(s, { type: "agent.run", threadId: "m1", runId: "r", agentId: "alya", status: "running" });
    expect(receiptView(s.m1).decidedBy).toEqual(plan);

    const reply = { step: "rule" as const, rule: "reply" as const };
    const listed = (receipts: NonNullable<Message["receipts"]>) => ({ ...person(), receipts }) as Message;
    const seeded = seedReceipt({}, listed({ seenBy: ["alya"], pickedBy: ["alya"], handled: [], decidedBy: reply }));
    expect(receiptView(seeded.m1).decidedBy).toEqual(reply);
    const old = seedReceipt({}, listed({ seenBy: ["alya"], pickedBy: ["alya"], handled: [] }));
    expect(receiptView(old.m1)).not.toHaveProperty("decidedBy");
  });

  test("nobody could read it: the reason, live and after a reload; another nobody has none", () => {
    let s = seedReceipt({}, person());
    s = step(s, {
      type: "message.routed",
      messageId: "m1",
      seenBy: ["alya"],
      pickedBy: [],
      strategy: "router",
      reason: "mention_needed",
    });
    expect(receiptView(s.m1).status).toEqual({ kind: "nobody", mentionNeeded: true });
    const reloaded = seedReceipt({}, {
      ...person(),
      receipts: { seenBy: ["alya"], pickedBy: [], handled: [], reason: "mention_needed" },
    } as Message);
    expect(receiptView(reloaded.m1).status).toEqual({ kind: "nobody", mentionNeeded: true });
    const gyro = step(seedReceipt({}, person()), {
      type: "message.routed",
      messageId: "m1",
      seenBy: ["alya"],
      pickedBy: [],
      decidedBy: { step: "gyro" },
    });
    expect(receiptView(gyro.m1)).toMatchObject({ status: { kind: "nobody" }, decidedBy: { step: "gyro" } });
    expect(receiptView(gyro.m1).status).not.toHaveProperty("mentionNeeded");
  });

  test("'Picking who answers' while the author's plan reads it, until the decision", () => {
    let s = seedReceipt({}, person());
    expect(receiptView(s.m1).picking).toBeUndefined();
    s = step(s, { type: "message.routing", messageId: "m1", step: "plan" });
    expect(receiptView(s.m1)).toEqual({ seen: [], status: null, done: false, referenced: [], picking: true });
    s = step(s, { type: "message.routed", messageId: "m1", seenBy: ["alya"], pickedBy: [], reason: "mention_needed" });
    expect(receiptView(s.m1).picking).toBeUndefined();
    expect(receiptView(s.m1).status).toEqual({ kind: "nobody", mentionNeeded: true });
    // A late "routing" after the decision changes nothing.
    expect(step(s, { type: "message.routing", messageId: "m1", step: "plan" })).toBe(s);
  });

  test("a list read before the decision keeps 'Picking who answers', whichever comes first", () => {
    const undecided = { ...person(), receipts: { seenBy: [], pickedBy: [], handled: [], blocked: [] } } as Message;
    const picking = { seen: [], status: null, done: false, referenced: [], picking: true as const };
    let s = step(seedReceipt({}, person()), { type: "message.routing", messageId: "m1", step: "plan" });
    s = seedReceipt(s, undecided);
    expect(receiptView(s.m1)).toEqual(picking);
    s = seedReceipt({}, undecided);
    s = step(s, { type: "message.routing", messageId: "m1", step: "plan" });
    expect(receiptView(s.m1)).toEqual(picking);
    s = step(s, { type: "message.routed", messageId: "m1", seenBy: ["alya"], pickedBy: ["alya"] });
    expect(receiptView(s.m1)).toMatchObject({ status: { kind: "picked", agents: ["alya"] } });
    expect(receiptView(s.m1).picking).toBeUndefined();
  });

  test("claimed and failed; server receipts seed the row", () => {
    let s = step({}, { type: "message.claimed", messageId: "m1", agentId: "argo" });
    expect(receiptView(s.m1).status).toEqual({ kind: "claimed", agents: ["argo"] });
    s = step(s, { type: "message.handled", messageId: "m1", agentId: "argo", status: "failed" });
    expect(receiptView(s.m1).status).toEqual({ kind: "failed", agents: ["argo"] });
    const seeded = seedReceipt(
      {},
      {
        ...person(),
        receipts: { seenBy: ["alya", "argo"], pickedBy: ["alya"], handled: [{ agentId: "alya", status: "done" }] },
      },
    );
    expect(receiptView(seeded.m1)).toMatchObject({ seen: ["alya", "argo"], status: { kind: "handled" } });
  });

  test("a question asked in the channel (no thread) reaches the message its run answers", () => {
    let s = step(seedReceipt({}, person(["alya"])), {
      type: "message.claimed",
      messageId: "m1",
      agentId: "alya",
      runId: "r",
    });
    const question = { id: "q", agentId: "alya", runId: "r" };
    s = step(s, { type: "question.asked", threadId: null, question } as never);
    expect(receiptView(s.m1).status).toEqual({ kind: "asking", agents: ["alya"] });
    s = step(s, { type: "question.answered", threadId: null, question } as never);
    expect(receiptView(s.m1).status?.kind).toBe("claimed");
  });

  /** A read of m1, as over HTTP: new objects each time. */
  const read = (handled: NonNullable<Message["receipts"]>["handled"]) =>
    ({ ...person(["alya"]), receipts: { seenBy: ["alya"], pickedBy: ["alya"], handled, blocked: [] } }) as Message;
  const running = () => read([{ agentId: "alya", runId: "r1", status: "running" }]);

  test("a later read shows how her run ended when its events were missed; an older one moves nothing, not even sideways", () => {
    // Read as her run started; it ended for want of an AI before the channel's events reached us.
    let s = seedReceipt({}, running());
    expect(receiptView(s.m1).status).toEqual({ kind: "claimed", agents: ["alya"] });
    s = seedReceipt(s, read([{ agentId: "alya", runId: "r1", status: "failed", reason: "no_ai" }]));
    expect(receiptView(s.m1).status).toEqual({ kind: "no_ai", agents: ["alya"] });
    s = seedReceipt(s, running());
    expect(receiptView(s.m1).status).toEqual({ kind: "no_ai", agents: ["alya"] });
    // She asks live; a read made before that lands after it.
    s = seedReceipt({}, running());
    s = step(s, {
      type: "question.asked",
      threadId: null,
      question: { id: "q", agentId: "alya", runId: "r1" },
    } as never);
    s = seedReceipt(s, running());
    expect(receiptView(s.m1).status).toEqual({ kind: "asking", agents: ["alya"] });
  });

  test("after 'Responder agora', a read of her old run's end never covers the new run", () => {
    const noAi = read([{ agentId: "alya", runId: "r1", status: "failed", reason: "no_ai" }]);
    let s = seedReceipt({}, noAi);
    s = step(s, { type: "message.claimed", messageId: "m1", agentId: "alya", runId: "r2" });
    s = step(s, { type: "agent.run", runId: "r2", agentId: "alya", status: "running" });
    expect(receiptView(s.m1).status).toEqual({ kind: "claimed", agents: ["alya"] });
    // The list seeding that read again, and a copy of it made before she started again (a refetch on its way).
    s = seedReceipt(s, noAi);
    s = seedReceipt(s, structuredClone(noAi));
    expect(receiptView(s.m1).status).toEqual({ kind: "claimed", agents: ["alya"] });
    s = step(s, { type: "message.handled", messageId: "m1", agentId: "alya", runId: "r2", status: "done" });
    s = seedReceipt(s, structuredClone(noAi));
    expect(receiptView(s.m1)).toMatchObject({ status: { kind: "handled", agents: ["alya"] }, done: true });
  });

  test("Tentar de novo: the new run's claim on the same message replaces the failure at once", () => {
    let s = seedReceipt({}, read([{ agentId: "alya", runId: "r1", status: "failed" }]));
    expect(receiptView(s.m1).status).toEqual({ kind: "failed", agents: ["alya"] });
    s = step(s, { type: "message.claimed", messageId: "m1", agentId: "alya", runId: "r2" });
    expect(receiptView(s.m1).status).toEqual({ kind: "claimed", agents: ["alya"] });
    // A late claim of the run it already follows never undoes its end.
    s = step(s, { type: "message.handled", messageId: "m1", agentId: "alya", runId: "r2", status: "done" });
    s = step(s, { type: "message.claimed", messageId: "m1", agentId: "alya", runId: "r2" });
    expect(receiptView(s.m1).status?.kind).toBe("handled");
  });

  test("Tentar de novo into her task already at work: going into it replaces the failure too, a late one undoes nothing", () => {
    let s = seedReceipt({}, read([{ agentId: "alya", runId: "r1", status: "failed" }]));
    s = step(s, { type: "agent.run.steered", messageId: "m1", agentId: "alya", runId: "t1" } as never);
    expect(receiptView(s.m1).status).toEqual({ kind: "claimed", agents: ["alya"] });
    s = step(s, { type: "message.handled", messageId: "m1", agentId: "alya", runId: "t1", status: "done" });
    s = step(s, { type: "agent.run.steered", messageId: "m1", agentId: "alya", runId: "t1" } as never);
    expect(receiptView(s.m1).status?.kind).toBe("handled");
  });

  test("a read nothing changed the receipt since it was asked for is taken as it is", () => {
    let s = seedReceipt({}, running());
    // She asked before the channel's events reached us.
    s = seedReceipt(s, read([{ agentId: "alya", runId: "r1", status: "waiting_input" }]), true);
    expect(receiptView(s.m1).status).toEqual({ kind: "asking", agents: ["alya"] });
  });
});

describe("server confirmation and the safety timeout", () => {
  test("message.routed is authoritative: a guessed 'picked' falls back to 'seen' and the provisional row goes", async () => {
    const { guessReceipt } = await import("@cyryx-orbit/client");
    let r = guessReceipt({}, "m1", ["tycho"]);
    expect(receiptView(r.m1).status?.kind).toBe("picked");
    expect(r.m1?.confirmed).toBe(false);
    r = applyReceiptEvent(r, {
      type: "message.routed",
      channelId: "c",
      messageId: "m1",
      seenBy: ["tycho"],
      pickedBy: [],
    });
    expect(receiptView(r.m1).status).toEqual({ kind: "nobody" });
    let s = expectReply(emptyStreams, { channelId: "c", threadId: "m1", agentId: "tycho" });
    s = applyChannelEvent(s, {
      type: "message.routed",
      channelId: "c",
      messageId: "m1",
      seenBy: ["tycho"],
      pickedBy: [],
    });
    expect(runsInChannel(s, "c")).toEqual([]);
  });

  test("an unconfirmed 'pensando…' is dropped after 20 s and its channel resyncs", async () => {
    const { createStreamsStore, PROVISIONAL_TTL_MS } = await import("@/realtime/context");
    let now = 1000;
    const store = createStreamsStore(undefined, () => now);
    store.expect("c1", "m1", ["tycho"]);
    expect(runsInChannel(store.get().streams, "c1")).toHaveLength(1);
    now += PROVISIONAL_TTL_MS - 1;
    expect(store.sweep()).toEqual([]);
    now += 2;
    expect(store.sweep()).toEqual(["c1"]);
    expect(runsInChannel(store.get().streams, "c1")).toEqual([]);
    expect(store.get().receipts.m1).toBeUndefined();
  });

  test("server receipts from a refetch replace the client's guess", () => {
    const guessed = applyReceiptEvent(
      {},
      { type: "agent.thinking", channelId: "c", threadId: "x", agentId: "a", runId: null },
    );
    expect(guessed.x?.confirmed).toBe(true);
    const local = seedReceipt({}, {
      id: "m1",
      author: { type: "person", id: "u" },
      mentionedAgentIds: ["tycho"],
    } as unknown as Message);
    expect(local.m1?.confirmed).toBe(false);
    const fromServer = seedReceipt(local, {
      id: "m1",
      author: { type: "person", id: "u" },
      mentionedAgentIds: ["tycho"],
      receipts: { seenBy: ["tycho"], pickedBy: [], handled: [], blocked: ["tycho"] },
    } as unknown as Message);
    // Only when the server says the mentioned agent can't answer this person.
    expect(receiptView(fromServer.m1).status).toEqual({ kind: "nobody" });
  });
});

describe("receipts when the mention doesn't start a new run", () => {
  const person = (id: string, mentioned: string[], extra: Partial<Message> = {}) =>
    ({ id, author: { type: "person", id: "u" }, mentionedAgentIds: mentioned, ...extra }) as unknown as Message;
  // Loose on purpose: some events (agent.run.steered) live in the client stream union, not ChannelEvent.
  const ev = (e: Record<string, unknown> & { type: string }) => ({ channelId: "c1", ...e }) as unknown as ChannelEvent;

  test("an agent the message only references: 'only mentioned', never 'will answer' nor 'nobody'", () => {
    // The sender's copy carries meta.referencedAgentIds: Argo will answer, Alya is only referenced.
    let s = seedReceipt({}, person("m5", ["argo", "alya"], { meta: { referencedAgentIds: ["alya"] } }));
    expect(s.m5?.agents).toEqual([
      ["argo", "picked"],
      ["alya", "seen"],
    ]);
    s = applyReceiptEvent(
      s,
      ev({
        type: "message.routed",
        messageId: "m5",
        seenBy: ["argo", "alya"],
        pickedBy: ["argo"],
        runs: [{ agentId: "argo", runId: "r5" }],
        referenced: ["alya"],
        strategy: "mention",
      }),
    );
    expect(receiptView(s.m5).status).toEqual({ kind: "picked", agents: ["argo"] });
    expect(receiptView(s.m5).referenced).toEqual(["alya"]);
    s = applyReceiptEvent(
      s,
      ev({ type: "run.finished", runId: "r5", threadId: "m5", agentId: "argo", status: "done" }),
    );
    expect(receiptView(s.m5)).toMatchObject({ status: { kind: "handled", agents: ["argo"] }, done: true });
    // From the list API: referenced, nothing blocked.
    const listed = seedReceipt(
      {},
      person("m6", ["argo", "alya"], {
        receipts: { seenBy: ["argo", "alya"], pickedBy: [], handled: [], blocked: [], referenced: ["alya", "argo"] },
      }),
    );
    // Everyone only referenced: the decision is final, nobody answers.
    expect(receiptView(listed.m6).status).toEqual({ kind: "nobody" });
  });

  test("a mention steered into the agent's task: never 'nobody'; picked from the list receipts", () => {
    // The old list receipts (no run of its own, nothing blocked): seen only, not "nobody".
    const old = seedReceipt(
      {},
      person("m2", ["tycho"], { receipts: { seenBy: ["tycho"], pickedBy: [], handled: [], blocked: [] } }),
    );
    expect(receiptView(old.m2).status).toBeNull();
    // Today's: the steered run is the one answering it.
    const s = seedReceipt(
      {},
      person("m2", ["tycho"], {
        receipts: {
          seenBy: ["tycho"],
          pickedBy: ["tycho"],
          handled: [{ agentId: "tycho", runId: "r1", status: "running" }],
          blocked: [],
        },
      }),
    );
    expect(receiptView(s.m2).status).toEqual({ kind: "claimed", agents: ["tycho"] });
  });

  test("live: agent.run.steered marks the agent on the message; the run's end settles it", () => {
    let s = seedReceipt({}, person("m2", ["tycho"]));
    s = applyReceiptEvent(s, ev({ type: "agent.run.steered", runId: "r1", agentId: "tycho", messageId: "m2" }));
    expect(receiptView(s.m2).status).toEqual({ kind: "claimed", agents: ["tycho"] });
    // A late "nobody picked it" decision without `blocked` doesn't hide a mention.
    s = applyReceiptEvent(s, ev({ type: "message.routed", messageId: "m2", seenBy: ["tycho"], pickedBy: [] }));
    expect(receiptView(s.m2).status?.kind).not.toBe("nobody");
    s = applyReceiptEvent(
      s,
      ev({ type: "run.finished", threadId: "m1", runId: "r1", agentId: "tycho", status: "done" }),
    );
    expect(receiptView(s.m2)).toMatchObject({ status: { kind: "handled", agents: ["tycho"] }, done: true });
  });

  test("a reply that answers the agent's question: message.routed with its run picks the agent", () => {
    let s = seedReceipt({}, person("m3", []));
    s = applyReceiptEvent(
      s,
      ev({
        type: "message.routed",
        messageId: "m3",
        seenBy: ["tycho"],
        pickedBy: ["tycho"],
        runs: [{ agentId: "tycho", runId: "r1" }],
        strategy: "mention",
      }),
    );
    expect(receiptView(s.m3).status).toEqual({ kind: "picked", agents: ["tycho"] });
    s = applyReceiptEvent(s, ev({ type: "agent.typing", threadId: "root", runId: "r1", agentId: "tycho" }));
    expect(receiptView(s.m3).status?.kind).toBe("claimed");
  });

  test("a mention the agent can't answer (blocked) says 'nobody'", () => {
    let s = seedReceipt({}, person("m4", ["tycho"]));
    s = applyReceiptEvent(
      s,
      ev({ type: "message.routed", messageId: "m4", seenBy: ["tycho"], pickedBy: [], blocked: ["tycho"] }),
    );
    expect(receiptView(s.m4).status).toEqual({ kind: "nobody" });
  });

  test("a thread reply's run events land on the reply, not on the thread's root", () => {
    // Root m1 was answered by alya; the reply m2 mentions tycho, whose run r2 has threadId = m1.
    let s = seedReceipt({}, person("m1", ["alya"]));
    s = applyReceiptEvent(s, ev({ type: "message.handled", messageId: "m1", agentId: "alya", runId: "r1" }));
    s = seedReceipt(s, person("m2", ["tycho"], { threadId: "m1" }));
    s = applyReceiptEvent(
      s,
      ev({
        type: "message.routed",
        messageId: "m2",
        seenBy: ["tycho"],
        pickedBy: ["tycho"],
        runs: [{ agentId: "tycho", runId: "r2" }],
      }),
    );
    s = applyReceiptEvent(s, ev({ type: "agent.thinking", threadId: "m1", runId: "r2", agentId: "tycho" }));
    s = applyReceiptEvent(
      s,
      ev({ type: "agent.run", threadId: "m1", runId: "r2", agentId: "tycho", status: "running" }),
    );
    expect(receiptView(s.m2).status).toEqual({ kind: "claimed", agents: ["tycho"] });
    expect(s.m1?.agents.map(([id]) => id)).toEqual(["alya"]);
    const reply = {
      id: "m5",
      threadId: "m1",
      agentRunId: "r2",
      author: { type: "agent", id: "tycho" },
      meta: {},
    } as unknown as Message;
    s = applyReceiptEvent(s, ev({ type: "message.created", messageId: "m5", message: reply }));
    expect(receiptView(s.m2).status).toEqual({ kind: "handled", agents: ["tycho"] });
    expect(s.m1?.agents).toEqual([["alya", "handled"]]);
  });
});

describe("a run waiting for its computer", () => {
  const person = {
    id: "m1",
    channelId: "c1",
    threadId: null,
    author: { type: "person", id: "u1" },
    body: "@nova @rio oi",
    mentionedAgentIds: ["nova", "rio"],
    mentionedUserIds: [],
    agentRunId: null,
    meta: {},
    createdAt: "2026-11-02T10:00:00.000Z",
  } as unknown as Message;
  const handled = (agentId: string, runId: string, computer: "queued" | "away") =>
    ({
      type: "message.handled",
      channelId: "c1",
      messageId: "m1",
      agentId,
      runId,
      status: "waiting_input",
      computer,
    }) as ChannelEvent;

  test("in line for room or for the computer to come back: never 'waiting for your answer'", () => {
    let s = seedReceipt({}, person);
    s = applyReceiptEvent(s, handled("nova", "r1", "queued"));
    expect(receiptView(s.m1).status).toEqual({ kind: "queued", agents: ["nova"] });
    s = applyReceiptEvent(s, handled("rio", "r2", "away"));
    expect(receiptView(s.m1).status).toEqual({ kind: "away", agents: ["rio"] });
  });

  test("the list's receipts say the same", () => {
    const s = seedReceipt({}, {
      ...person,
      receipts: {
        seenBy: ["nova"],
        pickedBy: ["nova"],
        handled: [{ agentId: "nova", runId: "r1", status: "waiting_input", computer: "queued" }],
        blocked: [],
      },
    } as Message);
    expect(receiptView(s.m1).status).toEqual({ kind: "queued", agents: ["nova"] });
  });

  test("it got the computer while nobody listened: a list asked since brings its row back, an older one doesn't", () => {
    const where = { channelId: "c1", threadId: "m1", agentId: "nova", runId: "r1" };
    let s = applyChannelEvent(emptyStreams, { type: "agent.thinking", ...where } as unknown as ChannelEvent);
    s = applyChannelEvent(s, {
      type: "agent.run",
      ...where,
      status: "waiting_input",
      computer: "queued",
    } as unknown as ChannelEvent);
    expect(s.runs.r1).toBeUndefined();
    const active = [
      { ...where, status: "running", triggerMessageId: "m1", startedAt: null, heartbeatAt: null, background: false },
    ] as unknown as ActiveRun[];
    const heard = Date.now();
    expect(reconcileRuns(s, "c1", active, heard, heard - 1_000).runs.r1).toBeUndefined();
    expect(reconcileRuns(s, "c1", active, heard + 1_000, heard + 1_000).runs.r1?.status).toBe("thinking");
  });

  test("a read asked before anything else moved says where a run went while nobody listened", () => {
    const listed = (status: string, computer?: string) =>
      ({
        ...person,
        receipts: {
          seenBy: ["nova"],
          pickedBy: ["nova"],
          handled: [{ agentId: "nova", runId: "r1", status, ...(computer ? { computer } : {}) }],
          blocked: [],
        },
      }) as Message;
    const inLine = seedReceipts({}, [listed("waiting_input", "queued")]);
    expect(receiptView(inLine.m1).status).toEqual({ kind: "queued", agents: ["nova"] });
    // The same read with no `before` only ends runs; with it, the run working now reads as working.
    expect(receiptView(seedReceipts(inLine, [listed("running")]).m1).status?.kind).toBe("queued");
    expect(receiptView(seedReceipts(inLine, [listed("running")], inLine).m1).status?.kind).toBe("claimed");
  });

  test("still in line after ten minutes in a thread: the note it posts is no answer, its wait stays", () => {
    let s = applyReceiptEvent(seedReceipt({}, person), {
      type: "message.claimed",
      channelId: "c1",
      messageId: "m1",
      agentId: "nova",
      runId: "r1",
    } as unknown as ChannelEvent);
    const parked = {
      type: "agent.run",
      channelId: "c1",
      threadId: "t1",
      agentId: "nova",
      runId: "r1",
      status: "waiting_input",
      computer: "queued",
    } as unknown as ChannelEvent;
    s = applyReceiptEvent(s, parked);
    s = applyReceiptEvent(s, {
      type: "message.created",
      channelId: "c1",
      message: {
        id: "note",
        channelId: "c1",
        threadId: "t1",
        agentRunId: "r1",
        author: { type: "agent", id: "nova" },
        meta: { brainUnavailable: { code: "busy" } },
      },
    } as unknown as ChannelEvent);
    s = applyReceiptEvent(s, parked);
    expect(s.m1?.agents).toContainEqual(["nova", "queued"]);
  });

  test('a message that joins a run in line has no "pensando…" of its own, even on the optimistic id', () => {
    let s = expectReply(emptyStreams, { channelId: "c1", threadId: "local-1", agentId: "nova" });
    s = applyChannelEvent(s, {
      type: "agent.run.steered",
      channelId: "c1",
      runId: "r1",
      agentId: "nova",
      messageId: "m2",
      computer: "queued",
    } as unknown as ChannelEvent);
    expect(Object.values(s.runs)).toEqual([]);
  });

  test("a message that went into a run in line says so live, as a reload would", () => {
    let s = seedReceipt({}, person);
    s = applyReceiptEvent(s, {
      type: "agent.run.steered",
      channelId: "c1",
      runId: "r1",
      agentId: "nova",
      messageId: "m1",
      computer: "queued",
    } as unknown as ChannelEvent);
    expect(receiptView(s.m1).status).toEqual({ kind: "queued", agents: ["nova"] });
  });
});

describe("live memory cards", () => {
  const update = { action: "proposed", itemId: "i1", text: "Prefere respostas curtas", requestedByUserId: "u1" };
  const reply = {
    id: "a1",
    channelId: "c1",
    threadId: "m1",
    author: { type: "agent", id: "nova" },
    body: "Anotado.",
    mentionedAgentIds: [],
    mentionedUserIds: [],
    agentRunId: "r1",
    meta: { memoryUpdates: [update] },
    createdAt: "2026-11-02T10:00:00.000Z",
  } as unknown as Message;

  test("a big message's event comes without it: the card stays until the read that has the message", () => {
    const store = createStreamsStore();
    store.apply({
      type: "memory.updated",
      channelId: "c1",
      threadId: "m1",
      agentId: "nova",
      runId: "r1",
      update,
    } as ChannelEvent);
    // Another card of the same run, not on this message, stays.
    store.apply({
      type: "memory.updated",
      channelId: "c1",
      threadId: "m1",
      agentId: "nova",
      runId: "r1",
      update: { ...update, itemId: "i2" },
    } as ChannelEvent);
    store.apply({ type: "message.created", channelId: "c1", messageId: "a1" } as ChannelEvent);
    expect(store.get().memory.c1?.map((c) => c.key)).toEqual(["r1:i1", "r1:i2"]);
    store.seed([reply]);
    expect(store.get().memory.c1?.map((c) => c.key)).toEqual(["r1:i2"]);
    const memory = store.get().memory;
    store.seed([reply]);
    expect(store.get().memory).toBe(memory);
  });

  test("an event that carries the message drops its cards at once", () => {
    const store = createStreamsStore();
    store.apply({
      type: "memory.updated",
      channelId: "c1",
      threadId: "m1",
      agentId: "nova",
      runId: "r1",
      update,
    } as ChannelEvent);
    store.apply({ type: "message.created", channelId: "c1", messageId: "a1", message: reply } as ChannelEvent);
    expect(store.get().memory.c1).toEqual([]);
  });
});

describe("receipt ticks: clock, one, two", () => {
  const ev = (e: Record<string, unknown>) => e as unknown as ChannelEvent;
  const routed = (pickedBy: string[], seenBy = ["alya", "argo"]) =>
    applyReceiptEvent({}, ev({ type: "message.routed", channelId: "c1", messageId: "m1", seenBy, pickedBy }));

  test("clock until an agent takes it; one tick while anyone it was for is on it; two once all of them acted", () => {
    expect(receiptTicks(undefined)).toBe("clock");
    expect(receiptTicks(applyReceiptEvent({}, ev({ type: "message.routing", messageId: "m1", step: "plan" })).m1)).toBe(
      "clock",
    );
    let s = routed(["alya", "argo"]);
    // Picked, both still in line: nobody picked it up yet.
    expect(receiptTicks(s.m1)).toBe("clock");
    s = applyReceiptEvent(s, ev({ type: "message.claimed", messageId: "m1", agentId: "alya", runId: "r1" }));
    expect(receiptTicks(s.m1)).toBe("check");
    s = applyReceiptEvent(
      s,
      ev({ type: "message.handled", messageId: "m1", agentId: "alya", runId: "r1", status: "done" }),
    );
    // Alya answered, Argo hasn't yet: still one.
    expect(receiptTicks(s.m1)).toBe("check");
    s = applyReceiptEvent(s, ev({ type: "message.claimed", messageId: "m1", agentId: "argo", runId: "r2" }));
    s = applyReceiptEvent(
      s,
      ev({ type: "run.finished", ...base, runId: "r2", agentId: "argo", status: "waiting_approval" }),
    );
    expect(receiptTicks(s.m1)).toBe("check");
    s = applyReceiptEvent(
      s,
      ev({ type: "message.handled", messageId: "m1", agentId: "argo", runId: "r2", status: "done" }),
    );
    expect(receiptTicks(s.m1)).toBe("checks");
  });

  test("routed to nobody: everyone it reached decided not to answer, two ticks", () => {
    expect(receiptTicks(routed([]).m1)).toBe("checks");
  });

  test("a mention guessed before the server confirms is still the clock", () => {
    const s = seedReceipt({}, {
      id: "m1",
      channelId: "c1",
      threadId: null,
      author: { type: "person", id: "u1" },
      body: "@alya oi",
      mentionedAgentIds: ["alya"],
      agentRunId: null,
      createdAt: new Date().toISOString(),
    } as Message);
    expect(receiptTicks(s.m1)).toBe("clock");
  });
});
