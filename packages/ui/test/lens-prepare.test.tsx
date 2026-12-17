import { afterEach, expect, test } from "bun:test";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { LensPanel } from "../src/lens/LensPanel";
import { setupDom } from "../testing/dom";

setupDom();
afterEach(cleanup);
function fixture(opts: { image?: boolean; work?: boolean; swap?: boolean; fail?: boolean } = {}) {
  const calls: Record<string, unknown>[] = [];
  let lookups = 0;
  const ui = render(
    <LensPanel
      locale="en"
      connection={{
        origin: "Orbit QA",
        selectRegion: opts.image ? async () => "iVBORw0KGgoQA" : undefined,
        async request(_, body) {
          if (!body)
            return {
              org: "Sample",
              account: ++lookups > 1 && opts.swap ? "other" : "owner",
              work: opts.work !== false,
              links: [],
              agents: [
                { target: "first", name: "Argo", model: "M", provider: "P" },
                { target: "next", name: "Luna", model: "M", provider: "P" },
              ],
            };
          const data = JSON.parse(body);
          calls.push(data);
          if (data.mode === "delegate") {
            if (opts.fail && calls.filter((x) => x.mode === "delegate").length === 1) throw new Error("network");
            return { status: "sent" };
          }
          if (data.mode === "progress") return { status: "done", answer: "duration" };
          return { answer: "Reviewed 10 to 11" };
        },
      }}
    />,
  );
  return { ui, calls };
}
test("Plain text stays local until the reviewed task is confirmed, and cancel preserves the request", async () => {
  const { ui, calls } = fixture();
  fireEvent.click(ui.getByText("+ Text"));
  fireEvent.change(ui.getByLabelText("Text A"), { target: { value: "Draft content" } });
  fireEvent.change(ui.getByLabelText("What would you like to check?"), { target: { value: "Summarize" } });
  fireEvent.click(ui.getByText("Choose an Orbi"));
  fireEvent.click(await ui.findByText("Prepare task"));
  expect((ui.getByLabelText("Context to share") as HTMLTextAreaElement).value).toBe("Draft content");
  fireEvent.change(ui.getByLabelText("Task"), { target: { value: "Schedule a review" } });
  fireEvent.click(ui.getByText("Cancel"));
  expect((ui.getByLabelText("What would you like to check?") as HTMLTextAreaElement).value).toBe("Schedule a review");
  fireEvent.click(ui.getByText("Prepare task"));
  expect(calls.length).toBe(0);
  fireEvent.change(ui.getByLabelText("Context to share"), { target: { value: "Redacted" } });
  fireEvent.click(ui.getByText("Start task"));
  await waitFor(() => expect(ui.getByText("Completed")).toBeTruthy(), { timeout: 2600 });
  expect(calls).toEqual([
    {
      mode: "delegate",
      target: "first",
      instruction: "Schedule a review",
      evidence: "Redacted",
      requestId: calls[0]?.requestId,
    },
    { mode: "progress", target: "first", requestId: calls[0]?.requestId },
  ]);
  fireEvent.click(ui.getByText("Back to selection"));
  expect((ui.getByLabelText("What would you like to check?") as HTMLTextAreaElement).value).toBe("");
});
test("Prepare with a crop sends only a read-only review, then uses one id for a retried private task", async () => {
  const { ui, calls } = fixture({ image: true, fail: true });
  fireEvent.click(await ui.findByText("Prepare task"));
  expect(((await ui.findByLabelText("Context to share")) as HTMLTextAreaElement).value).toBe("Reviewed 10 to 11");
  expect(calls.length).toBe(1);
  expect(calls[0]?.history).toEqual([]);
  expect(calls[0]?.mode).toBeUndefined();
  expect((ui.getByText("Start task") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(ui.getByLabelText("Task"), { target: { value: "Calculate duration" } });
  fireEvent.click(ui.getByText("Start task"));
  fireEvent.click(await ui.findByText("Retry safely"));
  await waitFor(() => expect(ui.getByText("Completed")).toBeTruthy(), { timeout: 2600 });
  expect(calls[1]).toEqual(calls[2]);
  expect(Object.keys(calls[1] ?? {}).sort()).toEqual(["evidence", "instruction", "mode", "requestId", "target"]);
});
test("Switching Orbi discards the reviewed draft", async () => {
  const { ui, calls } = fixture({ image: true });
  fireEvent.click(await ui.findByText("Prepare task"));
  await ui.findByLabelText("Context to share");
  fireEvent.change(ui.getByLabelText("Choose an Orbi"), { target: { value: "next" } });
  expect(ui.queryByLabelText("Context to share")).toBeNull();
  expect(calls.length).toBe(1);
});
test("A different account stops the selection before data leaves", async () => {
  const { ui, calls } = fixture({ image: true, swap: true });
  fireEvent.click(await ui.findByText("Prepare task"));
  await ui.findByText("Destination changed. Review again.");
  expect(calls.length).toBe(0);
});
test("Read-only workspaces cannot open a task from the selection", async () => {
  const { ui } = fixture({ image: true, work: false });
  await ui.findByText("Send to Argo");
  expect(ui.queryByText("Prepare task")).toBeNull();
});

test("An API-only workspace requires a deliberate choice before sharing a crop", async () => {
  const posts: string[] = [];
  const ui = render(
    <LensPanel
      locale="en"
      connection={{
        origin: "Personal",
        selectRegion: async () => ({ png: "iVBORw0KGgoQA", source: "Local notes" }),
        async request(_, body) {
          if (!body)
            return {
              org: "Demo",
              account: "owner",
              links: [],
              agents: [{ target: "api", name: "Argo", provider: "openai", model: "vision", billing: "api" }],
            };
          posts.push(body);
          return { answer: "Visible text" };
        },
      }}
    />,
  );
  const choice = (await ui.findByLabelText("Choose an Orbi")) as HTMLSelectElement;
  expect(choice.value).toBe("");
  expect(posts).toHaveLength(0);
  fireEvent.change(choice, { target: { value: "api" } });
  const input = await ui.findByLabelText("What would you like to check?");
  fireEvent.change(input, { target: { value: "Read this" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await ui.findByText("Visible text");
  expect(posts).toHaveLength(1);
  expect(JSON.parse(posts[0]!).target).toBe("api");
  expect(posts[0]).not.toContain("Local notes");
});
