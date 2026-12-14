import { expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { Commerce } from "@/features/master/Commerce";

const offer = {
  kind: "product",
  merchant: "Trail Demo",
  item: "Trail / 24L",
  sku: "TRAIL",
  itinerary: "48 h",
  currency: "USD",
  units: 1,
  quantity: 1,
  unitCents: 5000,
  feeCents: 500,
  taxCents: 400,
  totalCents: 5900,
  cancellationFeeCents: 0,
  available: 2,
};
const initial = {
  version: 0,
  simulated: true,
  writes: true,
  offers: [],
  expiresAt: 0,
  review: null,
  pending: null,
  receipts: [],
  request: null,
  notice: null,
};
const receipt = {
  id: "adjusted",
  code: "SIM-EXAMPLE",
  verifiedAt: 123,
  selected: offer,
  cancelledAt: null,
  refundedAt: null,
  refundCode: null,
  refundedCents: 0,
};

test("revised offer needs a fresh review and an interrupted response can only be reconciled with the original protocol", async () => {
  const original = globalThis.fetch;
  const commands: Record<string, unknown>[] = [];
  const expiresAt = Date.now() + 180000;
  const list = {
    ...initial,
    version: 1,
    expiresAt,
    offers: [offer, { ...offer, sku: "SOLD", item: "Small", available: 0 }],
    request: { scenario: "price" },
  };
  const first = {
    ...list,
    version: 2,
    review: { id: "first", token: "private-one", selected: offer, previous: null, expiresAt },
  };
  const latest = {
    ...list,
    version: 3,
    review: {
      id: "adjusted",
      token: "private-two",
      selected: { ...offer, unitCents: 5100, totalCents: 6000 },
      previous: offer,
      expiresAt,
    },
  };
  let pending = false;
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url).includes("/organizations/new-workspace/")) return Response.json({ ...initial, writes: false });
    if (!init?.body)
      return Response.json(
        pending ? { ...initial, version: 4, pending: { id: "adjusted", selected: latest.review.selected } } : initial,
      );
    const body = JSON.parse(String(init.body));
    commands.push(body);
    if (body.op === "quote") return Response.json(list);
    if (body.op === "select") return Response.json(first);
    if (body.op === "confirm" && body.id === "first") return Response.json(latest);
    if (body.op === "confirm") {
      pending = true;
      throw new Error("Response interrupted");
    }
    if (body.op === "verify")
      return Response.json({ ...initial, version: 5, receipts: [{ ...receipt, selected: latest.review.selected }] });
    throw new Error("Unexpected action");
  }) as typeof fetch;
  try {
    const ui = render(<Commerce orgId="demo" locale="en" />);
    const button = (name: string | RegExp) => ui.getByRole("button", { name }) as HTMLButtonElement;
    const click = async (name: string | RegExp) => {
      await act(async () => {
        fireEvent.click(button(name));
      });
    };
    await ui.findByText("Compare offers");
    await click("Shopping");
    fireEvent.change(ui.getByLabelText("Test condition"), { target: { value: "price" } });
    await click("Compare offers");
    expect(commands[0]).toEqual({
      op: "quote",
      version: 0,
      request: { selection: { kind: "product", quantity: 1 }, scenario: "price" },
    });
    expect(button(/Insufficient inventory/).disabled).toBe(true);
    await click(/Review.*Trail/);
    expect(button(/Confirm simulation/).disabled).toBe(true);
    expect(ui.container.textContent).not.toContain("private-one");
    fireEvent.click(ui.getByRole("checkbox"));
    await click(/Confirm simulation/);
    expect(commands[2]).toEqual({
      op: "confirm",
      version: 2,
      id: "first",
      token: "private-one",
      approve: "CONFIRM_SIMULATION",
    });
    expect(ui.getByText("New offer")).toBeTruthy();
    expect(button(/Confirm simulation/).disabled).toBe(true);
    fireEvent.click(ui.getByRole("checkbox"));
    await click(/Confirm simulation/);
    expect(commands[3]).toMatchObject({ op: "confirm", id: "adjusted", token: "private-two" });
    expect(ui.getByRole("alert").textContent).toContain("Refresh status");
    expect(ui.queryByText("Compare offers")).toBeNull();
    await click("Refresh status");
    expect(ui.getByText("Awaiting verification")).toBeTruthy();
    await click("Check original order");
    expect(commands[4]).toEqual({ op: "verify", version: 4, id: "adjusted" });
    expect(commands).toHaveLength(5);
    expect(ui.getByText("SIM-EXAMPLE")).toBeTruthy();
    ui.rerender(<Commerce orgId="new-workspace" locale="pt-BR" />);
    expect(ui.queryByText("SIM-EXAMPLE")).toBeNull();
    expect(await ui.findByText(/Somente leitura/)).toBeTruthy();
    expect(ui.queryByText("Comparar ofertas")).toBeNull();
  } finally {
    cleanup();
    globalThis.fetch = original;
  }
});

test("the user can back out of a cancellation and an additional confirmation is required to refund", async () => {
  const original = globalThis.fetch;
  const commands: Record<string, unknown>[] = [];
  globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    const cmd = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (cmd) commands.push(cmd);
    const row = cmd
      ? {
          ...receipt,
          cancelledAt: 234,
          ...(cmd.op === "refund" ? { refundedAt: 456, refundCode: "SIM-REF-X", refundedCents: 5900 } : {}),
        }
      : receipt;
    return Response.json({ ...initial, version: commands.length, receipts: [row] });
  }) as typeof fetch;
  try {
    const ui = render(<Commerce orgId="demo" locale="en" />);
    async function click(name: string) {
      await act(async () => {
        fireEvent.click(ui.getByRole("button", { name }));
      });
    }
    await ui.findByText("SIM-EXAMPLE");
    await click("Cancel test order");
    await click("Back");
    expect(commands).toHaveLength(0);
    await click("Cancel test order");
    await click("Confirm cancellation");
    expect(commands[0]).toEqual({ op: "cancel", version: 0, id: receipt.id, approve: "CANCEL_SIMULATION" });
    expect(ui.getByText(/refund outstanding/)).toBeTruthy();
    await click("Issue simulated refund");
    expect(commands).toHaveLength(1);
    await click("Confirm refund");
    expect(commands[1]).toEqual({ op: "refund", version: 1, id: receipt.id, approve: "REFUND_SIMULATION" });
    expect(ui.getByText("SIM-REF-X")).toBeTruthy();
    expect(ui.queryByText("Issue simulated refund")).toBeNull();
  } finally {
    cleanup();
    globalThis.fetch = original;
  }
});
