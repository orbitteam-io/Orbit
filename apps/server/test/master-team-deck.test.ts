import { expect, test } from "bun:test";
import { and, eq, schema } from "@cyryx-orbit/db";
import { readPptx, readZip } from "@cyryx-orbit/engine";
import { byteDigest, pptxType, reviewedDeck } from "../src/routes/app/master-team-deck";
import type { Fields } from "../src/routes/app/master-team-domain";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

const work: Fields = {
  objective: "Internal_launch_title",
  source: "Internal campaign draft",
  agreement: "Contract document",
  pending: "Only for our team",
  next: "Prep call",
  due: "2027-01-01",
  format: "slides",
  content: [
    "Ready & steady\nSee you in the morning",
    "Two",
    "Three",
    "Four",
    "Marked private block",
    "Budget $12,000",
    "Next month",
    "Cash forecast",
    "OUTSIDE@EXAMPLE.COM",
  ].join("\n---\n"),
  variants: [],
  notes: "Private notes for executives",
  restricted: [5],
};
const privateItems = [
  work.objective,
  work.source,
  work.agreement,
  work.pending,
  work.next,
  work.due,
  work.notes,
  "Marked private block",
  "$12,000",
  "Cash forecast",
  "OUTSIDE@EXAMPLE.COM",
];

test("a slide copy contains only the reviewed editable text and fixed shapes, and is stable against excluded changes", async () => {
  const verified = await reviewedDeck(work);
  expect(verified.omitted).toEqual([5, 6, 8, 9]);
  expect(verified.text).toBe(
    ["Ready & steady\nSee you in the morning", "Two", "Three", "Four", "Next month"].join("\n\n---\n\n"),
  );
  expect(
    (
      await reviewedDeck({
        ...work,
        objective: "Other",
        notes: "Warning",
        content: work.content.replace("12,000", "6500"),
      })
    ).digest,
  ).toBe(verified.digest);
  expect((await reviewedDeck({ ...work, content: "Approved alternative", restricted: [] })).digest).not.toBe(
    verified.digest,
  );
  await expect(reviewedDeck({ ...work, content: "Operating cost", restricted: [] })).rejects.toThrow("eligible text");
  await expect(reviewedDeck({ ...work, format: "text", restricted: [] })).rejects.toThrow("slide presentation");
  await expect(reviewedDeck({ ...work, content: "One headline\n" + "W".repeat(240), restricted: [] })).rejects.toThrow(
    "Split long paragraphs",
  );
  const file = readPptx(verified.bytes);
  expect(file.slides).toHaveLength(5);
  expect(file.slides[0]?.elements.filter((e) => e.type === "text")).toHaveLength(2);
  expect(file.slides.some((p) => p.hidden || p.notes)).toBe(false);
  expect(Object.keys(file.media)).toHaveLength(0);
  const parts = readZip(verified.bytes, { maxFiles: 40, maxBytes: 2000000 });
  const xml = parts.map(({ data }) => new TextDecoder().decode(data)).join("\n");
  for (const value of privateItems) expect(xml).not.toContain(value);
  expect(xml).not.toMatch(/TargetMode=|hlinkClick|dcterms:created|creator>|comments\/|<p:oleObj|<p:pic/);
  expect(parts.map((x) => x.path).join("\n")).not.toMatch(/notesSlides|media\/|embeddings\/|customXml/);
});

test("PPTX approval rechecks source, membership and exact bytes. A guest downloads only their approved copy.", async () => {
  const server = await createTestServer({ env: { ORBIT_PILOT_FEATURES: "team,send", ALLOW_SIGNUP: "true" } });
  try {
    const owner = browser(server);
    await signUp(owner, "author@pilot.example");
    const { orgId, agentId } = await seedOrg(owner);
    const root = "/api/app/organizations/" + orgId + "/master/team";
    const detail = root + "/" + agentId;
    const guest = await joinByInvitation(server, owner, orgId, "guest@pilot.example");
    const member = await joinByInvitation(server, owner, orgId, "teammate@pilot.example");
    const other = browser(server);
    await signUp(other, "different@pilot.example");
    const { orgId: elsewhere } = await seedOrg(other);
    const directory = async (client: typeof owner) =>
      (await (await client(root)).json()) as {
        userId: string;
        inbox: { id: string; digest: string; fileDigest: string; text: string }[];
      };
    const guestId = (await directory(guest)).userId;
    const ownerId = (await directory(owner)).userId;
    const m = schema.organizationMembers;
    const change = async (value: string) =>
      server.db
        .update(m)
        .set({ outsideOf: value })
        .where(and(eq(m.userId, guestId), eq(m.orgId, orgId)));
    await change("Agency");
    const id = crypto.randomUUID();
    const post = async (json: unknown, status = 200) => {
      const res = await owner(detail, { json });
      if (res.status !== status)
        throw new Error("Expected " + status + " received " + res.status + " " + (await res.text()));
      return (await res.json()) as {
        version: number;
        preview: { format: string; text: string; digest: string; token: string; omitted: number[] };
      };
    };
    await post({ id, op: "create", fields: work });
    const review = { op: "review", id, version: 1, recipient: guestId, format: "pptx" };
    const ticket = await post(review);
    const approve = (t: typeof ticket) => ({
      op: "deliver",
      id,
      version: t.version,
      recipient: guestId,
      format: "pptx",
      digest: t.preview.digest,
      token: t.preview.token,
      approved: true,
    });
    expect(ticket.preview.format).toBe("pptx");
    expect(ticket.preview.omitted).toEqual([5, 6, 8, 9]);
    expect(JSON.stringify(ticket)).not.toContain("base64");
    expect((await directory(guest)).inbox).toHaveLength(0);
    await post({ ...approve(ticket), recipient: ownerId }, 409);
    await post({ ...approve(ticket), format: undefined }, 409);
    await post({ ...approve(ticket), digest: "0".repeat(64) }, 409);
    await change("Changed agency");
    await post(approve(ticket), 409);
    const updated = await post({ ...review, version: 2 });
    await post({ op: "edit", id, version: updated.version, fields: { ...work, notes: "Different notes" } });
    await post(approve(updated), 409);
    const current = await post({ ...review, version: 4 });
    const race = await Promise.all([1, 2].map(() => owner(detail, { json: approve(current) })));
    expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
    await post({ ...review, version: 6 }, 409);
    const own = await post({ ...review, version: 6, recipient: ownerId });
    await post({ ...approve(own), recipient: ownerId });
    const mine = (await directory(owner)).inbox[0];
    const copy = (await directory(guest)).inbox[0];
    if (!mine || !copy) throw new Error("Missing copy");
    expect(copy.fileDigest).toBe(current.preview.digest);
    expect(copy.text).toBe(current.preview.text);
    expect((await guest(detail)).status).toBe(403);
    const body = { op: "download", id: copy.id, digest: copy.fileDigest };
    expect((await browser(server)(root, { json: body })).status).toBe(401);
    expect((await owner(root, { json: body })).status).toBe(404);
    expect((await member(root, { json: body })).status).toBe(404);
    expect((await other(root, { json: body })).status).toBe(404);
    expect((await other(root.replace(orgId, elsewhere), { json: body })).status).toBe(404);
    expect((await guest(root, { json: { ...body, id: mine.id } })).status).toBe(404);
    expect((await guest(root, { json: { ...body, digest: copy.digest } })).status).toBe(404);
    expect((await guest(root, { json: { ...body, recipient: ownerId } })).status).toBe(400);
    const result = await guest(root, { json: body });
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toContain("no-store");
    expect(result.headers.get("content-type")).toBe(pptxType);
    expect(result.headers.get("content-disposition")).toContain("attachment");
    const bytes = new Uint8Array(await result.arrayBuffer());
    expect(byteDigest(bytes)).toEqual(copy.fileDigest);
    expect(readPptx(bytes).slides).toHaveLength(5);
    for (const marker of [...privateItems, id, agentId, orgId]) expect(JSON.stringify(copy)).not.toContain(marker);
    await change("Reassigned");
    expect((await directory(guest)).inbox).toHaveLength(0);
    expect((await guest(root, { json: body })).status).toBe(404);
    const r = schema.orbitRecords;
    await server.db
      .update(r)
      .set({ data: { base64: "QQ==" } })
      .where(and(eq(r.orgId, orgId), eq(r.area, "team"), eq(r.key, "deck:" + mine.id)));
    expect((await owner(root, { json: { ...body, id: mine.id, digest: mine.fileDigest } })).status).toBe(404);
  } finally {
    await server.close();
  }
}, 90000);
