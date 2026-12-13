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

function panel() {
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
  const ui = render(<LensPanel locale="en" connection={connection} />);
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
  expect(JSON.parse(p.posts[0]!).items).toEqual([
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
