import { expect, test } from "bun:test";
import { and, eq, schema } from "@cyryx-orbit/db";
import {
  activeLesson,
  checkFields,
  command,
  decide,
  type Fields,
  type Lesson,
  sanitize,
} from "../src/routes/app/master-team-domain";
import { type Browser, browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

const fields: Fields = {
  objective: "Campaign",
  agreement: "Review the offer",
  pending: "Confirm the channel",
  next: "Start writing",
  source: "Team report",
  due: new Date().toISOString().slice(0, 10),
  format: "slides",
  content: ["Ready", "Two", "Three", "Four", "Keep this out", "Budget $12,000", "Next month"].join("\n---\n"),
  notes: "MARKER_ONLY_FOR_THE_TEAM",
  restricted: [5],
  variants: [],
};

test("an independent plain-text copy excludes notes, private sections, finance and non-allowlisted content", () => {
  const copy = sanitize(fields);
  expect(copy.omitted).toEqual([5, 6]);
  expect(copy.text).toBe(["Ready", "Two", "Three", "Four", "Next month"].join("\n\n---\n\n"));
  expect(() => sanitize({ ...fields, restricted: [], content: "Confidential" })).toThrow();
  const submit = (source: string) =>
    command.safeParse({ op: "create", id: crypto.randomUUID(), fields: { ...fields, source } });
  for (const leak of ["api_key = xyz", "\u202ETest", "https://private.invalid/abc"])
    expect(submit(leak).success).toBe(false);
  const table = {
    ...fields,
    format: "table" as const,
    restricted: [],
    content: Array.from({ length: 80 }, (_, i) => `Group ${i},1`).join("\n"),
  };
  expect(() => checkFields(table)).not.toThrow();
  expect(() => checkFields({ ...table, content: "One,1.1" })).toThrow();
  expect(() => checkFields({ ...table, content: "One,=SUM(A5)" })).toThrow();
  const lesson: Lesson = {
    id: "one",
    created: "",
    before: "",
    after: "Test",
    origin: "",
    by: "u",
    decision: "proposed",
    history: [],
    expires: new Date(1000).toISOString(),
  };
  decide(lesson, "m", "approve", 10);
  expect(activeLesson(lesson, 999)).toBe(true);
  expect(activeLesson(lesson, 1000)).toBe(false);
  expect(() => decide(lesson, "m", "approve", 1001)).toThrow();
});

test("private Orbi access, versioned team decisions, atomic claim, reviewed guest inbox and revocation", async () => {
  const t = await createTestServer({ env: { ALLOW_SIGNUP: "true", ORBIT_PILOT_FEATURES: "team,send" } });
  try {
    const owner = browser(t);
    await signUp(owner, "owner@example.com");
    const { orgId, agentId, credentialId } = await seedOrg(owner);
    const base = `/api/app/organizations/${orgId}`;
    const home = `${base}/master/team`;
    const path = `${home}/${agentId}`;
    const person = async (b: Browser) => ((await (await b(home)).json()) as { userId: string }).userId;
    const guest = await joinByInvitation(t, owner, orgId, "guest@example.com");
    const guestId = await person(guest);
    const userId = await person(owner);
    const one = await joinByInvitation(t, owner, orgId, "one@example.com");
    const two = await joinByInvitation(t, owner, orgId, "two@example.com");
    const stranger = browser(t);
    await signUp(stranger, "other@example.com");
    const { orgId: elsewhere } = await seedOrg(stranger);
    const m = schema.organizationMembers;
    await t.db
      .update(m)
      .set({ outsideOf: "Agency" })
      .where(and(eq(m.userId, guestId), eq(m.orgId, orgId)));
    expect((await browser(t)(home)).status).toBe(401);
    expect((await guest(path)).status).toBe(403);
    expect((await stranger(path)).status).toBe(403);
    expect((await stranger(path.replace(orgId, elsewhere))).status).toBe(404);
    const post = async (json: unknown, b = owner, status = 200) => {
      const r = await b(path, { json });
      if (r.status !== status)
        throw new Error(`${JSON.stringify(json)}: expected ${status}, got ${r.status} ${await r.text()}`);
      return (await r.json()) as {
        id: string;
        version: number;
        preview: { token: string; digest: string; text: string; omitted: number[] };
      };
    };
    const id = crypto.randomUUID();
    const proposal = await post(
      {
        op: "propose",
        before: "Passive",
        after: "Use active voice",
        origin: "Team copy review",
        shared: true,
        days: 14,
      },
      one,
    );
    const approve = { op: "rule", id: proposal.id, version: 1, choice: "approve" };
    await post(approve, one, 403);
    await post(approve);
    await post({ op: "create", id, fields });
    await post({ op: "create", id, fields }, one, 409);
    const board = await (await one(path)).text();
    expect(board).not.toContain(credentialId);
    expect(JSON.parse(board).works[0].rules).toEqual([proposal.id]);
    await post({ ...approve, version: 2, choice: "revert" });
    const second = crypto.randomUUID();
    await post({ op: "create", id: second, fields });
    const team = (await (await one(path)).json()) as { works: { id: string; rules: string[] }[] };
    expect(team.works.find((w) => w.id === second)?.rules).toEqual([]);
    const plan = { op: "prompt", choice: "plan", version: 1, id };
    await post(plan);
    await post(plan, owner, 409);
    await post({ op: "advance", id, version: 2 });
    const review = await post({ op: "review", version: 3, id, recipient: guestId });
    expect(review.preview.omitted).toEqual([5, 6]);
    const send = {
      op: "deliver",
      id,
      version: 4,
      recipient: guestId,
      token: review.preview.token,
      digest: review.preview.digest,
      approved: true,
    };
    await post({ ...send, recipient: await person(one) }, owner, 409);
    await post({ ...send, digest: "b".repeat(64) }, owner, 409);
    await post(send);
    await post(send, owner, 409);
    expect(((await (await one(home)).json()) as { inbox: unknown[] }).inbox).toHaveLength(0);
    const receipt = await (await guest(home)).text();
    expect(JSON.parse(receipt).inbox).toHaveLength(1);
    expect(JSON.parse(receipt).inbox[0].text).toEqual(review.preview.text);
    for (const mark of [id, agentId, "Keep this out", "$12,000", fields.notes, "Team report", credentialId])
      expect(receipt).not.toContain(mark);
    await post({ op: "edit", id, version: 5, fields: { ...fields, content: `${fields.content} revision` } });
    await post({ op: "restore", id, version: 6, revision: 1 });
    const ticket = await post({ op: "review", id, version: 7, recipient: await person(one) });
    const claim = { op: "claim", id, version: 8, previous: userId };
    const actions = await Promise.all([one, two].map((b) => b(path, { json: claim })));
    expect(actions.map((r) => r.status).sort()).toEqual([200, 409]);
    await post({ ...send, version: 9, token: ticket.preview.token, recipient: await person(one) }, owner, 403);
    await post({ op: "edit", id, version: 9, fields }, owner, 403);
    await post({ op: "edit", id, version: 9, fields }, actions[0]?.status === 200 ? one : two);
    expect(
      (
        await owner(`${base}/agents/${agentId}`, {
          method: "PATCH",
          json: { audience: { mode: "owner", userIds: [] } },
        })
      ).status,
    ).toBe(200);
    expect((await one(path)).status).toBe(404);
    expect((await two(path)).status).toBe(404);
  } finally {
    await t.close();
  }
}, 90000);
