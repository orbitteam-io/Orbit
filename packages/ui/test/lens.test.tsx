import { afterEach, expect, test } from "bun:test";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { csvRange, csvRows } from "../src/lens/csv";
import { LensPanel } from "../src/lens/LensPanel";
import { lensRect, moveItem, selectionFits } from "../src/lens/selection";
import { setupDom } from "../testing/dom";

setupDom();
afterEach(cleanup);
test("CSV review preserves coordinates, quotes and newlines and excludes neighboring values", () => {
  const rows = csvRows('Private,SKU,Price\r\nSECRET,"x, ""new""\ny",=100+2\r\nHIDE,z,9\r\n');
  expect(csvRange(rows, "B2:C3")).toEqual(
    "CSV B2:C3\n" +
      JSON.stringify([
        ['x, "new"\ny', "=100+2"],
        ["z", "9"],
      ]),
  );
  expect(csvRange(rows, "C2")).toBe('CSV C2\n[["=100+2"]]');
  for (const range of ["A0", "B2:A1", "C2:D3", "A1:B100", "B2+1"]) expect(csvRange(rows, range)).toBeNull();
  expect(() => csvRows("a,b\nsecret")).toThrow();
  expect(() => csvRows('"open')).toThrow();
});

test("Crop and masks scale in opposite directions with negative monitor origin", () => {
  const view = { x: -100, y: 20, w: 200, h: 100 };
  const a = { x: -99.8, y: 21.4 },
    b = { x: -40.2, y: 60.8 };
  expect(lensRect(a, b, view, 400, 200)).toEqual({ x: 1, y: 3, w: 118, h: 78 });
  expect(lensRect(b, a, view, 400, 200, true)).toEqual({ x: 0, y: 2, w: 120, h: 80 });
  expect(lensRect(a, b, { ...view, w: 0 }, 400, 200)).toBeNull();
  expect(lensRect(a, a, view, 400, 200)).toBeNull();
  expect(lensRect(a, { x: Infinity, y: 12 }, view, 400, 200, true)).toBeNull();
});
test("Only bounded selections can be submitted, in the order previewed", () => {
  expect(moveItem(["A", "B", "C"], 2, -1)).toEqual(["A", "C", "B"]);
  expect(selectionFits([])).toBe(false);
  expect(selectionFits([{ kind: "text", data: " ".repeat(40) }])).toBe(false);
  expect(selectionFits([{ kind: "crop", data: "a".repeat(4000001) }])).toBe(false);
  expect(selectionFits(Array(7).fill({ kind: "text", data: "ok" }))).toBe(false);
});

function panel(onExport?: (orbi: string, text: string) => void, onBrief?: (text: string) => void) {
  const posts: string[] = [];
  let count = 0;
  let target = "current";
  const connection = {
    origin: "https://orbit.example",
    async request(_: AbortSignal, post?: string) {
      count++;
      if (post) {
        posts.push(post);
        return { answer: "answer" };
      }
      return {
        account: "demo@example.com",
        org: "Demo",
        links: [],
        agents: [{ target, name: "Elara", model: "opt-in", provider: "fake" }],
      };
    },
  };
  const ui = render(<LensPanel locale="en" connection={connection} onExport={onExport} onBrief={onBrief} />);
  const text = (letter: string, data: string) => {
    fireEvent.click(ui.getByText("+ Text"));
    fireEvent.change(ui.getByLabelText("Text " + letter), { target: { value: data } });
  };
  const ask = async () => {
    fireEvent.change(ui.getByLabelText("What would you like to check?"), { target: { value: "Compare" } });
    fireEvent.click(ui.getByText("Choose an Orbi"));
    await waitFor(() => expect(ui.getByText("Send to Elara")).toBeTruthy());
  };
  return {
    posts,
    ui,
    text,
    ask,
    count: () => count,
    change: () => {
      target = "changed";
    },
  };
}
test("No traffic before destination choice or selected content before Send. Removing or editing text erases it from the next request.", async () => {
  const p = panel();
  p.text("A", "first");
  p.text("B", "SECRET");
  p.text("C", "second");
  fireEvent.click(p.ui.getByLabelText("Remove B"));
  fireEvent.click(p.ui.getByLabelText("Move up B"));
  expect(p.count()).toBe(0);
  await p.ask();
  expect(p.posts).toEqual([]);
  fireEvent.click(p.ui.getByText("Send to Elara"));
  await waitFor(() => expect(p.ui.getByText("answer")).toBeTruthy());
  expect(p.posts[0]).not.toContain("SECRET");
  expect(JSON.parse(p.posts[0] ?? "{}").items).toEqual([
    { kind: "text", data: "second" },
    { kind: "text", data: "first" },
  ]);
  fireEvent.change(p.ui.getByLabelText("Text A"), { target: { value: "edited" } });
  expect(p.ui.queryByText("answer")).toBeNull();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(p.ui.queryByLabelText("Text A")).toBeNull();
});
test("Destination drift discards the entire draft before any POST", async () => {
  const p = panel();
  p.text("A", "private");
  await p.ask();
  p.change();
  fireEvent.click(p.ui.getByText("Send to Elara"));
  await waitFor(() => expect(p.ui.getByText("Destination changed. Review again.")).toBeTruthy());
  expect(p.posts).toEqual([]);
  expect(p.ui.queryByLabelText("Text A")).toBeNull();
});

test("Workspace lookups require an explicit search, separate selection and Send. No source text gets echoed in the request", async () => {
  const posted: string[] = [];
  const sample = {
    title: "Orion",
    version: "v2",
    excerpt: "150 units approved",
    ref: { source: "wiki", id: "record", proof: "proof", until: Date.now() + 120000, occurrence: "", offset: 0 },
  };
  let finish: () => void = () => {};
  const connection = {
    origin: "https://orbit.example",
    request: async (_: AbortSignal, body?: string, delta?: (text: string) => void) => {
      if (!body)
        return {
          account: "owner@example.test",
          org: "Orbit",
          links: [],
          agents: ["Elara", "Tycho"].map((name) => ({ name, target: name, model: "fake", provider: "fake" })),
        };
      posted.push(body);
      if (JSON.parse(body).mode === "lookup")
        return {
          results: [
            sample,
            {
              ...sample,
              title: "Other Orion",
              excerpt: "DO NOT SHARE",
              ref: { ...sample.ref, id: "other", proof: "another" },
            },
          ],
        };
      delta?.("Preparing response");
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return { answer: "Verified [A]" };
    },
  };
  const ui = render(<LensPanel locale="en" connection={connection} />);
  fireEvent.click(ui.getByText("Choose an Orbi"));
  const open = await ui.findByText("Find a workspace source");
  fireEvent.click(open);
  fireEvent.change(ui.getByLabelText("Search term"), { target: { value: "Orion" } });
  fireEvent.change(ui.getByLabelText("What would you like to check?"), { target: { value: "What changed?" } });
  expect(posted).toHaveLength(0);
  fireEvent.click(ui.getByText("Search workspace"));
  await ui.findByText("150 units approved");
  expect(posted.map((p) => JSON.parse(p))).toEqual([
    { mode: "lookup", source: "wiki", target: "Elara", query: "Orion" },
  ]);
  expect(ui.getByText("Several records match. Choose the exact excerpt you mean.")).toBeTruthy();
  const first = ui.getAllByText("Add this excerpt")[0];
  if (!first) throw new Error();
  fireEvent.click(first);
  expect(ui.queryByText("DO NOT SHARE")).toBeNull();
  expect(posted).toHaveLength(1);
  fireEvent.click(ui.getByText("Send to Elara"));
  await ui.findByText("Preparing response");
  expect(posted).toHaveLength(2);
  expect(JSON.parse(posted[1] ?? "{}").items).toEqual([{ kind: "record", ref: sample.ref }]);
  expect(posted[1]).not.toContain("150 units approved");
  finish();
  await ui.findByText("Verified [A]");
  expect(ui.getByText("[A] Orion")).toBeTruthy();
  fireEvent.change(ui.getByLabelText("Orbi"), { target: { value: "Tycho" } });
  expect(ui.queryByText("150 units approved")).toBeNull();
  expect(ui.queryByText("Verified [A]")).toBeNull();
  expect(ui.queryByText("Workspace evidence sent")).toBeNull();
});

test("Stop aborts the live preview and late data never becomes history", async () => {
  let signal: AbortSignal | undefined;
  let finish: () => void = () => {};
  const ui = render(
    <LensPanel
      locale="en"
      connection={{
        origin: "https://orbit.example",
        request: async (s, body, delta) => {
          if (!body)
            return {
              org: "Demo",
              links: [],
              account: "a@b.example",
              agents: [{ target: "current", name: "Elara", provider: "fake", model: "fake" }],
            };
          signal = s;
          delta?.("Draft 1");
          await new Promise<void>((resolve) => {
            finish = resolve;
          });
          delta?.("Late");
          return { answer: "Do not keep" };
        },
      }}
    />,
  );
  fireEvent.click(ui.getByText("+ Text"));
  fireEvent.change(ui.getByLabelText("Text A"), { target: { value: "Sample" } });
  fireEvent.change(ui.getByLabelText("What would you like to check?"), { target: { value: "Read?" } });
  fireEvent.click(ui.getByText("Choose an Orbi"));
  fireEvent.click(await ui.findByText("Send to Elara"));
  await ui.findByText("Draft 1");
  fireEvent.click(ui.getByText("Stop"));
  expect(signal?.aborted).toBe(true);
  finish();
  await new Promise((resolve) => setTimeout(resolve, 10));
  for (const text of ["Draft 1", "Late", "Do not keep", "Edit as draft"]) expect(ui.queryByText(text)).toBeNull();
});
test("only the explicitly edited Lens answer enters a local computer handoff, never the crop or history", async () => {
  const exported: string[][] = [];
  const briefs: string[] = [];
  const p = panel(
    (agent, text) => exported.push([agent, text]),
    (text) => briefs.push(text),
  );
  p.text("A", "private evidence");
  await p.ask();
  fireEvent.click(p.ui.getByText("Send to Elara"));
  const edit = await p.ui.findByText("Edit as draft");
  const action = "Save reviewed draft for Orbit Computer";
  expect(p.ui.queryByText(action)).toBeNull();
  fireEvent.click(edit);
  fireEvent.change(p.ui.getByLabelText("Private draft"), { target: { value: "Reviewed copy" } });
  fireEvent.click(p.ui.getByText(action));
  expect(exported).toEqual([["Elara", "Reviewed copy"]]);
  expect(briefs).toEqual([]);
  fireEvent.click(p.ui.getByText("Prepare Orbi tasks"));
  expect(briefs).toEqual(["Reviewed copy"]);
  fireEvent.keyDown(window, { key: "Escape" });
  expect(p.ui.queryByText(action)).toBeNull();
});

test("explicit preference is isolated by account and workspace and never falls through after permission loss", async () => {
  const a = "a".repeat(64),
    b = "b".repeat(64);
  const mount = async (org: string, account: string, targets = [a, b]) => {
    const ui = render(
      <LensPanel
        locale="en"
        connection={{
          origin: "local",
          preferenceScope: ["local", org, account],
          request: async (_signal, body) => {
            if (body) throw new Error("unexpected send");
            return {
              org,
              account,
              links: [],
              agents: targets.map((target) => ({
                target,
                name: target === a ? "Io" : "Vega",
                model: "test",
                provider: "local",
              })),
            };
          },
        }}
      />,
    );
    fireEvent.click(ui.getByText("Choose an Orbi"));
    const field = (await ui.findByLabelText("Orbi")) as HTMLSelectElement;
    return { field, ui };
  };
  const first = await mount("one", "ana");
  fireEvent.change(first.field, { target: { value: b } });
  fireEvent.click(first.ui.getByText("Remember for this workspace"));
  first.ui.unmount();
  for (const [workspace, user, expected] of [
    ["one", "ana", b],
    ["two", "ana", a],
    ["one", "maria", a],
  ] as const) {
    const { ui, field } = await mount(workspace, user);
    expect(field.value).toBe(expected);
    ui.unmount();
  }
  const stale = await mount("one", "ana", [a]);
  expect(stale.field.value).toBe("");
  expect(stale.ui.getByText(/Preferred Orbi unavailable/)).toBeTruthy();
  fireEvent.click(stale.ui.getByText("Forget preferred Orbi"));
  stale.ui.unmount();
  expect((await mount("one", "ana")).field.value).toBe(a);
});

test("local range comparison checks dimensions, preserves original addresses and never transmits selections", async () => {
  const p = panel();
  p.text("A", csvRange(csvRows("not selected,Price\nsecret,10\nsecret,20"), "B2:B3")!);
  p.text("B", csvRange(csvRows("10\n21"), "A1:A2")!);
  expect(p.ui.getByText("2 cells compared · 1 difference")).toBeTruthy();
  const table = p.ui.getByRole("table").textContent;
  expect(table).toContain("B3");
  expect(table).toContain("A2");
  expect(table).not.toContain("secret");
  fireEvent.change(p.ui.getByLabelText("Text B"), { target: { value: 'CSV A1\n[["21"]]' } });
  expect(p.ui.getByText(/matching row and column counts/)).toBeTruthy();
  expect(p.ui.queryByRole("table")).toBeNull();
  fireEvent.change(p.ui.getByLabelText("Text B"), { target: { value: 'CSV A1\n[["21"],["22"]]' } });
  expect(p.ui.queryByRole("table")).toBeNull();
  expect(p.posts).toEqual([]);
});
