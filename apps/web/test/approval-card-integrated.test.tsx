import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { type Approval, createHttpApi, keys } from "@cyryx-orbit/client";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { renderApp, settle } from "./render";

// As in live-real-server.test.tsx, keep the server outside the web TypeScript project.
// Here HTTP stays inside app.request and the socket never opens, simulating a missed decision event.
type Fixture = {
  orgId: string;
  agentId: string;
  otherId: string;
  fetch: (path: string, init: RequestInit) => Promise<Response>;
  refuse: (id: string) => Promise<Response>;
  persisted: (id: string) => Promise<{
    status: string;
    decidedByUserId: string | null;
    executedAt: Date | null;
    executions: number;
  }>;
  close: () => Promise<void>;
};
const HARNESS = "../../server/test/approval-card-harness";
const { approvalCardFixture } = (await import(HARNESS)) as { approvalCardFixture: () => Promise<Fixture> };

let fixture: Fixture;
beforeAll(async () => {
  fixture = await approvalCardFixture();
}, 60_000);
setupDom();
afterEach(() => cleanup());
afterAll(async () => fixture?.close());

test("a stale approval card reconciles a refusal from another session, without executing the action", async () => {
  const { orgId, agentId, otherId } = fixture;
  const attempts: number[] = [];
  const api = createHttpApi({
    fetch: async (path, init) => {
      const response = await fixture.fetch(path, init);
      if (path.endsWith("/approve") && init.method === "POST") attempts.push(response.status);
      return response;
    },
  });
  const pending = await api.approvals.list(orgId, { status: "pending" });
  expect(pending).toHaveLength(1);
  const approval = pending[0];
  if (!approval) throw new Error("No pending request");
  const { id } = approval;
  expect(approval).toMatchObject({ agentId, canDecide: true, scope: "github:pr.merge", params: { pr: 42 } });
  const inbox = await api.notifications.list(orgId);
  const notice = inbox.items.find((n) => n.source.approvalId === id);
  if (!notice) throw new Error("Missing request in the owner's inbox");
  const { services } = await renderApp(`/org/${orgId}/notifications`, { api });
  const row = () => document.querySelector<HTMLElement>(`.ib-row[data-n="${notice.id}"]`);
  await settle(5);
  await waitFor(() => expect(row()).not.toBeNull(), { timeout: 10_000 });
  await act(async () => fireEvent.click(row()!));
  const card = () => document.querySelector<HTMLElement>(`.ib-read [data-ask-id="${id}"]`);
  const button = () => card()?.querySelector<HTMLButtonElement>(`[data-approve="${id}"]`);
  await settle(5);
  await waitFor(() => expect(button()?.disabled).toBe(false), { timeout: 10_000 });
  const text = card()?.textContent ?? "";
  expect(text).toContain("Deimos");
  expect(text).toContain("PR #42");
  expect(text).toContain("main");
  expect(text).toContain("Fazer um merge");

  const refusal = await act(async () => fixture.refuse(id));
  expect(refusal.status).toBe(200);
  expect(await refusal.json()).toMatchObject({ id, status: "refused", decidedByUserId: otherId });
  // No socket replay or manual refresh. The original pending action is still clickable here.
  expect(button()?.disabled).toBe(false);
  await act(async () => fireEvent.click(within(card()!).getByRole("button", { name: "Aprovar merge" })));
  await settle(5);
  await waitFor(() => expect(attempts).toEqual([409]), { timeout: 10_000 });
  await settle(5);
  expect(await act(async () => fixture.persisted(id))).toEqual({
    status: "refused",
    decidedByUserId: otherId,
    executedAt: null,
    executions: 0,
  });
  expect(await api.approvals.get(orgId, id)).toMatchObject({ status: "refused", canDecide: false });
  await waitFor(
    () => {
      const cache = services.queryClient.getQueryData<Approval[]>(keys.approvals(orgId));
      expect(cache?.find((a) => a.id === id)).toMatchObject({ status: "refused", canDecide: false });
      expect(document.querySelector(`[data-approve="${id}"]`)).toBeNull();
    },
    { timeout: 5_000 },
  );
  expect(attempts).toEqual([409]);
  expect(text).toContain("github:pr.merge");
  expect(text).toContain("Risco normal");
}, 30_000);
