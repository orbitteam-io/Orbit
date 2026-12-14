import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { ComputerUse } from "../src/features/master/ComputerUse";

setupDom();
const win = () => window as { __orbitDesktop?: unknown; __TAURI_INTERNALS__?: unknown };
afterEach(() => {
  cleanup();
  delete win().__orbitDesktop;
  delete win().__TAURI_INTERNALS__;
});
const props = { orgId: "test", agent: { id: "one", name: "Luna" }, back: () => {}, pt: false };
test("A browser has no control or simulated permission", () => {
  const ui = render(<ComputerUse {...props} />);
  expect(ui.getByText("Orbit Desktop required")).toBeTruthy();
  expect(ui.queryByText("Allow")).toBeNull();
  expect(ui.queryByText("Start task")).toBeNull();
});
for (const platform of ["windows", "mac", "linux"]) {
  test(`Workspace requests one task, Stop and revoke via the native bridge on ${platform}`, async () => {
    const calls: Record<string, unknown>[] = [];
    let allowed = false;
    let running = false;
    win().__orbitDesktop = { platform };
    win().__TAURI_INTERNALS__ = {
      invoke: async (cmd: string, { request }: { request: Record<string, unknown> }) => {
        expect(cmd).toBe("this_mac");
        calls.push(request);
        if (request.op === "allow") allowed = true;
        if (request.op === "start") running = true;
        if (request.op === "stop") running = false;
        if (request.op === "off") allowed = false;
        return { state: running ? "select" : "idle", allowed, running, available: true, result: "", steps: 0 };
      },
    };
    const ui = render(<ComputerUse {...props} text="Private reply" />);
    await waitFor(() => expect(ui.queryByText("Allow")).toBeTruthy(), { container: ui.container });
    expect(ui.queryByRole("textbox")).toBeNull();
    fireEvent.click(ui.getByText("Allow"));
    await waitFor(() => expect(ui.queryByText("Turn off")).toBeTruthy(), { container: ui.container });
    fireEvent.click(ui.getByText(/New task with/));
    fireEvent.change(ui.getByRole("textbox"), { target: { value: "  Fill in the title  " } });
    fireEvent.click(ui.getByText("Start task"));
    await waitFor(() => expect(ui.queryByText("Stop")).toBeTruthy(), { container: ui.container });
    expect(calls.find((c) => c.op === "start")).toEqual({
      kind: "computerUse",
      orgId: "test",
      agentId: "one",
      op: "start",
      pt: false,
      goal: "Fill in the title",
    });
    fireEvent.click(ui.getByText("Stop"));
    await waitFor(() => expect(ui.queryByText("Start task")).toBeTruthy(), { container: ui.container });
    fireEvent.click(ui.getByText("Access settings"));
    fireEvent.click(ui.getByText("Turn off"));
    await waitFor(() => expect(ui.queryByText("Allow")).toBeTruthy(), { container: ui.container });
    expect(calls.filter((c) => c.op !== "status").map((c) => c.op)).toEqual(["allow", "start", "stop", "off"]);
    expect(JSON.stringify(calls)).not.toContain("Private reply");
  });
}

test("Leaving an active workspace requests a stop and never replays another Orbi's result", async () => {
  win().__orbitDesktop = { platform: "windows" };
  const calls: string[] = [];
  win().__TAURI_INTERNALS__ = {
    invoke: async (_cmd: string, { request }: { request: { op: string } }) => {
      calls.push(request.op);
      return {
        agentId: "different",
        running: true,
        available: true,
        allowed: true,
        state: "review",
        result: "prior private result",
        actions: ["double_click"],
        steps: 3,
      };
    },
  };
  const ui = render(<ComputerUse {...props} />);
  await waitFor(() => expect(ui.queryByText("Stop")).toBeTruthy(), { container: ui.container });
  expect(ui.queryByText("prior private result")).toBeNull();
  expect(ui.queryByText("Double-click")).toBeNull();
  ui.unmount();
  expect(calls).toEqual(["status", "stop"]);
});

test("An unsaved task asks the native app once and never enables persistent access", async () => {
  const calls: Record<string, unknown>[] = [];
  win().__orbitDesktop = { platform: "windows" };
  win().__TAURI_INTERNALS__ = {
    invoke: async (_cmd: string, { request }: { request: Record<string, unknown> }) => {
      calls.push(request);
      return {
        available: true,
        allowed: false,
        running: request.op === "start",
        state: request.op === "start" ? "select" : "idle",
        steps: 0,
        result: "",
      };
    },
  };
  const ui = render(<ComputerUse {...props} initialGoal="Check this field" />);
  fireEvent.click(await ui.findByText("Allow for this task"));
  fireEvent.click(await ui.findByText("Stop"));
  expect(await ui.findByText("Allow for this task")).toBeTruthy();
  expect(calls.find((c) => c.op === "start")).toMatchObject({ once: true, goal: "Check this field" });
  expect(calls.some((c) => c.op === "allow")).toBe(false);
});

test("The activity list labels known actions without displaying arbitrary data", async () => {
  win().__orbitDesktop = { platform: "linux" };
  win().__TAURI_INTERNALS__ = {
    invoke: async () => ({
      agentId: "one",
      running: true,
      available: true,
      allowed: true,
      state: "working",
      result: "",
      steps: 2,
      actions: ["right_click", "private data", "double_click"],
    }),
  };
  const ui = render(<ComputerUse {...props} pt={true} />);
  const list = await ui.findByRole("list", { name: "Ações realizadas" });
  expect(list.textContent).toContain("Clique direito");
  expect(list.textContent).toContain("Clique duplo");
  expect(list.textContent).not.toContain("private data");
});

test("Access checks fail closed while loading, on bridge failure and on Wayland", async () => {
  win().__orbitDesktop = { platform: "linux" };
  let rejectCheck!: (error: Error) => void;
  win().__TAURI_INTERNALS__ = {
    invoke: () =>
      new Promise((_, reject) => {
        rejectCheck = reject;
      }),
  };
  const ui = render(<ComputerUse {...props} />);
  expect(ui.getByText("Checking access…")).toBeTruthy();
  expect(ui.queryByText("Allow")).toBeNull();
  rejectCheck(new Error("native private details"));
  await waitFor(() => expect(ui.queryByRole("alert")).toBeTruthy(), { container: ui.container });
  expect(ui.queryByText("native private details")).toBeNull();
  expect(ui.queryByText("Start task")).toBeNull();
  ui.unmount();
  win().__TAURI_INTERNALS__ = {
    invoke: async () => ({ available: false, allowed: false, running: false, wayland: true }),
  };
  const unavailable = render(<ComputerUse {...props} initialGoal="Example" />);
  await waitFor(() => expect(unavailable.queryByText("Switch to an X11 session")).toBeTruthy(), {
    container: unavailable.container,
  });
  expect(unavailable.queryByText("Allow for this task")).toBeNull();
});

test("A blank goal cannot start a session and a lost bridge disables launch", async () => {
  win().__orbitDesktop = { platform: "windows" };
  win().__TAURI_INTERNALS__ = {
    invoke: async (_: string, { request }: { request: { op: string } }) => {
      if (request.op !== "status") throw Error("lost");
      return { available: true, allowed: true, running: false, state: "idle" };
    },
  };
  const ui = render(<ComputerUse {...props} initialGoal="  " />);
  await waitFor(() => expect(ui.queryByText("Start task")).toBeTruthy(), { container: ui.container });
  const start = ui.getByText("Start task") as HTMLButtonElement;
  expect(start.disabled).toBe(true);
  fireEvent.change(ui.getByRole("textbox"), { target: { value: "Example" } });
  expect(start.disabled).toBe(false);
  fireEvent.click(start);
  await waitFor(() => expect(ui.queryByRole("alert")).toBeTruthy(), { container: ui.container });
  expect(start.disabled).toBe(true);
});

test("A Wayland session explains the local screen grant and manual review", async () => {
  win().__orbitDesktop = { platform: "linux" };
  win().__TAURI_INTERNALS__ = {
    invoke: async () => ({
      wayland: true,
      available: true,
      running: false,
      allowed: false,
      state: "idle",
    }),
  };
  const ui = render(<ComputerUse {...props} initialGoal="Test" />);
  await waitFor(() => expect(ui.queryByText(/Wayland pilot/)).toBeTruthy(), { container: ui.container });
  expect(ui.getByText("Allow for this task")).toBeTruthy();
  expect(ui.queryByText(/4-second/)).toBeNull();
});
