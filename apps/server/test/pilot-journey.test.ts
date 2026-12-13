import { expect, test } from "bun:test";
import { type DiningSearch, type DiningWorkspace, dinnerFromText } from "@cyryx-orbit/client/lib/dining";
import { type Browser, browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

test("one workspace can review a Lens request, reconcile a dinner, schedule privately and hand off a separate brief", async () => {
  const server = await createTestServer({
    env: { ORBIT_PILOT_FEATURES: "lens,dining,dining-write,team" },
    reply: () => ({ chunks: ["Review the date."] }),
  });
  try {
    const owner = browser(server);
    await signUp(owner, "demo-owner@pilot.example");
    const { orgId, agentId } = await seedOrg(owner);
    const colleague = await joinByInvitation(server, owner, orgId, "demo-colleague@pilot.example");
    const root = "/api/app/organizations/" + orgId + "/";
    const request = async <T>(path: string, body?: unknown, client: Browser = owner): Promise<T> => {
      const res = await client(root + path, body ? { json: body } : undefined);
      if (!res.ok) throw new Error(path + " returned " + res.status + " " + (await res.text()));
      return (await res.json()) as T;
    };
    const setupCalls = server.provider.calls.length;
    const ask = "Dinner for six in SF on Friday at 7 pm. PRIVATE_NOTE_HERE";
    const { agents } = await request<{ agents: { target: string; name: string }[] }>("lens");
    const target = agents.find((a) => a.name === "Deimos")?.target;
    expect(target).toBeTruthy();
    const answer = await request<{ answer: string }>("lens", {
      target,
      question: "What needs review?",
      items: [{ kind: "text", data: ask }],
      history: [],
    });
    expect(answer.answer).toBe("Review the date.");
    expect(server.provider.calls).toHaveLength(setupCalls + 1);
    const dining = "master/dining/";
    const initial = await request<DiningWorkspace>(dining + "bookings");
    expect(initial.receipts).toHaveLength(0);
    expect(initial.review).toBeNull();
    const query = dinnerFromText(ask);
    expect(JSON.stringify(query)).not.toContain("PRIVATE_NOTE_HERE");
    const result = await request<DiningSearch>(dining + "search", query);
    expect(result.provider).toBe("orbit-simulator");
    const slot = result.venues[0]?.slots.find((s) => s.conditions === "standard");
    if (!slot) throw new Error("missing sample slot");
    const { review } = await request<DiningWorkspace>(dining + "holds", {
      operation: "book",
      searchId: result.id,
      slotId: slot.id,
      simulateTimeout: true,
    });
    if (!review) throw new Error("missing review");
    const { actionId, hash } = review;
    const pending = await request<DiningWorkspace>(dining + "bookings", {
      actionId,
      hash,
      click: "CONFIRM",
      termsAccepted: true,
    });
    expect(pending.receipts).toHaveLength(0);
    expect(pending.pending?.actionId).toBe(actionId);
    await request(dining + "verify", { actionId });
    const { receipts } = await request<DiningWorkspace>(dining + "bookings");
    expect(receipts).toHaveLength(1);
    const receipt = receipts[0];
    if (!receipt) throw new Error("missing receipt");
    expect(receipt.state).toBe("confirmed");
    await request(dining + "calendar", { id: receipt.id, version: receipt.version, click: "ADD_PRIVATE_TEST_EVENT" });
    const scheduled = await request<DiningWorkspace>(dining + "bookings");
    expect(scheduled.receipts[0]?.calendarVersion).toBe(receipt.version);
    const team = "master/team/" + agentId;
    const { userId } = await request<{ userId: string }>("master/team");
    expect((await request<{ works: unknown[] }>(team)).works).toHaveLength(0);
    const id = crypto.randomUUID();
    const fields = {
      objective: "Team dinner follow-up",
      next: "Check the event agenda",
      content: "Review the plan",
      source: "Rehearsal",
      format: "text",
      due: "",
      pending: "",
      notes: "",
      variants: [],
      agreement: "",
      restricted: [],
    };
    await request(team, { op: "create", id, fields });
    await request(team, { op: "claim", id, previous: userId, version: 1 }, colleague);
    const view = await request<{ works: { id: string; version: number }[] }>(team, undefined, colleague);
    expect(view.works[0]).toMatchObject({ id, version: 2 });
    for (const privateDatum of [receipt.code, receipt.id, receipt.protocol, receipt.offer.address, "PRIVATE_NOTE_HERE"])
      expect(JSON.stringify(view)).not.toContain(privateDatum);
    expect((await request<DiningWorkspace>(dining + "bookings", undefined, colleague)).receipts).toHaveLength(0);
    expect((await owner(root + team, { json: { op: "edit", id, fields, version: 2 } })).status).toBe(403);
    expect(server.provider.calls).toHaveLength(setupCalls + 1);
  } finally {
    await server.close();
  }
}, 90000);
