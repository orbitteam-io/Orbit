import { afterAll, afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { schema } from "@cyryx-orbit/db";
import {
  claimLink,
  confirmLink,
  deliveryFile,
  insertMessage,
  keplerFor,
  listSurfaceDeliveries,
  mintLinkCode,
  openPersonAgentDm,
  queueSurfaceDelivery,
  setSurface,
} from "../src";
import { enableSvgRasterizer, setSvgRasterizer } from "../src/live";
import { chartFileId, chartLines, chartsFor, readChart, SURFACE_CHARTS_MAX } from "../src/surfaces/charts";
import { type Fixture, setup } from "./fixtures";

/** A reply's charts on an outside chat: pictures, or their numbers as lines (ADR 0187 addendum of 2026-12-10). */

setDefaultTimeout(30_000);
afterAll(() => setSvgRasterizer(null));

const sales = (title = "Sales by month") =>
  JSON.stringify({
    type: "bar",
    title,
    unit: "R$",
    labels: ["Jan", "Feb", "Mar"],
    series: [
      { name: "2025", values: [1200, 1500, 900] },
      { name: "2026", values: [1400, 1800, 1300] },
    ],
  });
const block = (json: string) => `\`\`\`chart\n${json}\n\`\`\``;

test("a chart block reads only when it can be drawn honestly", () => {
  expect(readChart(sales())?.series).toHaveLength(2);
  expect(readChart(JSON.stringify({ type: "kpi", title: "Churn", value: 2.5, unit: "%" }))?.type).toBe("number");
  for (const bad of [
    "not json",
    JSON.stringify({ type: "bar", title: "x", labels: ["a", "b"], series: [{ values: [1] }] }),
    JSON.stringify({ type: "pie", title: "x", labels: ["a", "b"], series: [{ values: [1, -1] }] }),
    JSON.stringify({ type: "radar", title: "x", labels: ["a", "b"], series: [{ values: [1, 2] }] }),
    JSON.stringify({ type: "line", labels: ["a", "b"], series: [{ values: [1, 2] }] }),
  ]) {
    expect(readChart(bad)).toBeNull();
  }
});

test("as lines: its title, then one line per point with every series' value", () => {
  const chart = readChart(sales());
  if (!chart) throw new Error("no chart");
  expect(chartLines(chart, "pt-BR")).toBe(
    "**Sales by month**\n2025 · 2026\nJan: R$ 1.200 · R$ 1.400\nFeb: R$ 1.500 · R$ 1.800\nMar: R$ 900 · R$ 1.300",
  );
});

test("without pictures, every chart goes as lines and a broken block stays as written", async () => {
  const body = `Here it is.\n\n${block(sales())}\n\n${block("{oops")}`;
  const out = await chartsFor("m-1", body, "en", false);
  expect(out.files).toEqual([]);
  expect(out.text).toStartWith("Here it is.\n\n**Sales by month**\n2025 · 2026\nJan: R$ 1,200");
  expect(out.text).toEndWith("```chart\n{oops\n```");
});

test(`drawn as PNGs, at most ${SURFACE_CHARTS_MAX} a reply, each in its place by its title; the rest as lines`, async () => {
  expect(await enableSvgRasterizer()).toBe(true);
  const charts = [
    sales("One"),
    JSON.stringify({ type: "line", title: "Two", labels: ["a", "b", "c"], series: [{ name: "x", values: [3, 1, 4] }] }),
    JSON.stringify({ type: "pie", title: "Three", labels: ["Web", "Phone"], series: [{ name: "", values: [70, 30] }] }),
    JSON.stringify({ type: "number", title: "Four", value: 12.5, unit: "%", delta: "+2 pp" }),
  ];
  const out = await chartsFor("m-2", charts.map(block).join("\n\n"), "en", true);
  expect(out.files.map((f) => [f.id, f.name, f.contentType])).toEqual([
    [chartFileId("m-2", 0), "chart-1.png", "image/png"],
    [chartFileId("m-2", 1), "chart-2.png", "image/png"],
    [chartFileId("m-2", 2), "chart-3.png", "image/png"],
  ]);
  expect(out.files.every((f) => f.size > 1000)).toBe(true);
  expect(out.text).toBe("**One**\n\n**Two**\n\n**Three**\n\n**Four**\n12.5%\n+2 pp");
  expect(chartFileId("m-2", 0)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
});

let f: Fixture;
beforeEach(async () => {
  f = await setup({ rightHand: true });
  setSurface({
    id: "example chat",
    name: "Example Chat",
    openUrl: "https://chat.example.com/open?text={text}",
    only: null,
  });
});
afterEach(async () => {
  setSurface(null);
  await f.close();
});

test("a reply's chart is listed as one more file, and its bytes are served like a file's", async () => {
  expect(await enableSvgRasterizer()).toBe(true);
  const { code } = await mintLinkCode(f.db, f.owner.id, f.org.id);
  const { link } = await claimLink(
    { db: f.db },
    { externalId: "s-5", display: "+1 555 0100", profileName: "Ana", code },
  );
  await confirmLink({ db: f.db }, f.owner.id, link.id);
  await f.db.delete(schema.surfaceDeliveries);
  const kepler = await keplerFor(f.db, f.org.id);
  if (!kepler) throw new Error("no right hand");
  const dm = await openPersonAgentDm(f.db, f.org.id, f.owner.id, kepler.id);
  const asked = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId: dm.id,
    author: { type: "person", userId: f.owner.id },
    body: "how are sales?",
    meta: { via: { kind: "surface", surface: "example chat", linkId: link.id } },
  });
  const [run] = await f.db
    .insert(schema.agentRuns)
    .values({
      orgId: f.org.id,
      agentId: kepler.id,
      channelId: dm.id,
      threadRootId: asked.id,
      triggerMessageId: asked.id,
      trigger: "dm",
      hop: 1,
      status: "done",
    })
    .returning();
  if (!run) throw new Error("no run");
  const reply = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId: dm.id,
    author: { type: "agent", agentId: kepler.id, runId: run.id, hop: 1 },
    body: `Up again.\n\n${block(sales())}`,
  });
  expect(await queueSurfaceDelivery(f.db, f.org.id, reply.id)).toBe(true);
  const deps = { db: f.db, pubsub: f.pubsub, artifacts: f.artifactDeps };
  const [listed] = await listSurfaceDeliveries(deps, 10);
  const id = chartFileId(reply.id, 0);
  expect(listed?.text).toBe("Up again.\n\n**Sales by month**");
  expect(listed?.files.map((x) => x.id)).toEqual([id]);
  if (!listed) throw new Error("not listed");
  const file = await deliveryFile(deps, listed.id, id);
  expect(file.contentType).toBe("image/png");
  expect([...file.body.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  if (process.env.CHART_PREVIEW) writeFileSync(process.env.CHART_PREVIEW, file.body);
  await expect(deliveryFile(deps, listed.id, chartFileId(reply.id, 1))).rejects.toThrow();
});
