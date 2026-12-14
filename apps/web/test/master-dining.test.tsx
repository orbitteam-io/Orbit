import { expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { type DiningSearch, type DiningVenue, dinnerFromText } from "@cyryx-orbit/client/lib/dining";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { Dining } from "@/features/master/Dining";
import { DiningInventory } from "@/features/master/DiningInventory";

test("Lens handoff stays local, only approved fields reach availability, and a lost response is never submitted twice", async () => {
  const old = globalThis.fetch;
  const calls: { path: string; body: unknown }[] = [];
  let pending = false;
  const at = Date.now() + 8 * 86400000;
  const offer = {
    name: "Luna · Harbor",
    address: "1 Demo Pier",
    at,
    time: "19:00",
    party: 6,
    occasion: "birthday",
    zone: "America/Los_Angeles",
    cancelBefore: at - 1800000,
    dueCents: 0,
    guaranteeCents: 0,
    penaltyCents: 0,
    policy: "simulator-v1",
  };
  const action = { actionId: "one", bookingId: "two", operation: "book", offer };
  const state = { receipts: [], pending: null, review: null, writes: true };
  const venue = {
    id: "harbor",
    name: "Luna",
    branch: "Harbor",
    cuisine: "Italian",
    rating: 4.8,
    reviews: 16,
    price: 2,
    miles: 0.4,
    open: true,
    accessible: true,
    patio: true,
    address: offer.address,
    coords: [40, 50],
    slots: [
      { id: "a", time: "19:00", conditions: "standard", busy: null },
      { id: "b", time: "19:30", conditions: "card", busy: null },
    ],
  };
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url).split("/").at(-1) ?? "";
    if (String(url).includes("/organizations/other/")) return Response.json(state);
    if (!init?.body) return Response.json({ ...state, pending: pending ? action : null });
    const body = JSON.parse(String(init.body));
    calls.push({ path, body });
    if (path === "search")
      return Response.json({
        id: "search",
        checkedAt: Date.now(),
        expiresAt: Date.now() + 180000,
        zone: offer.zone,
        query: body,
        venues: [venue],
      });
    if (path === "holds")
      return Response.json({ ...state, review: { ...action, expiresAt: Date.now() + 120000, hash: "reviewed" } });
    if (path === "bookings") {
      pending = true;
      throw new Error("Response interrupted");
    }
    if (path === "verify") {
      pending = false;
      return Response.json({
        ...state,
        receipts: [{ id: "two", version: 1, verifiedAt: Date.now(), code: "SIM-1", offer, state: "confirmed" }],
      });
    }
    return Response.json(state);
  }) as typeof fetch;
  try {
    const ui = render(
      <Dining
        orgId="demo"
        locale="en-US"
        initialRequest="Birthday dinner for six in SF on Friday at 7 pm. Secret note. Send to someone@example.com."
      />,
    );
    async function click(name: string | RegExp) {
      await act(async () => {
        fireEvent.click(ui.getByRole("button", { name }));
      });
    }
    await ui.findByLabelText("City");
    expect(calls).toHaveLength(0);
    expect((ui.getByLabelText("Guests") as HTMLInputElement).value).toBe("6");
    await click("Check times");
    expect(calls[0]).toMatchObject({
      path: "search",
      body: { city: "San Francisco", time: "19:00", party: 6, occasion: "birthday", checkCalendar: false },
    });
    expect(JSON.stringify(calls)).not.toContain("someone@example.com");
    expect(JSON.stringify(calls)).not.toContain("Secret note");
    await click("Show map");
    expect(ui.getByRole("button", { name: /Card required/ }).hasAttribute("disabled")).toBe(true);
    await click(/Luna Harbor 19:00/);
    expect(calls[1]).toMatchObject({ path: "holds", body: { searchId: "search", slotId: "a", operation: "book" } });
    expect(ui.getByText("Test guest", { exact: false })).toBeTruthy();
    await click("Book test table");
    expect(calls[2]).toEqual({
      path: "bookings",
      body: { actionId: "one", hash: "reviewed", termsAccepted: true, click: "CONFIRM" },
    });
    expect(ui.queryByRole("button", { name: "Book test table" })).toBeNull();
    await click("Verify original request");
    expect(calls.filter((call) => call.path === "bookings")).toHaveLength(1);
    expect(ui.getByText("SIM-1")).toBeTruthy();
    ui.rerender(<Dining orgId="other" locale="pt-BR" />);
    expect(ui.queryByText("SIM-1")).toBeNull();
    expect(await ui.findByText("Consultar horários")).toBeTruthy();
  } finally {
    cleanup();
    globalThis.fetch = old;
  }
}, 20000);
test("dining follow-up requires the team flag, deliberate Orbi choice, write permission and final review without carrying the receipt", async () => {
  const previous = globalThis.fetch;
  const posts: { path: string; body: unknown }[] = [];
  const paths: string[] = [];
  const at = Date.parse("2032-04-12T02:30:00Z");
  const offer = {
    name: "Reserved Private Place",
    address: "771 Private Avenue",
    zone: "America/Los_Angeles",
    at,
    party: 6,
    occasion: "birthday",
    cancelBefore: at - 1800000,
  };
  const receipt = {
    id: "private-booking-id",
    version: 3,
    protocol: "private-request",
    guest: "guest@example.com",
    verifiedAt: at - 3600000,
    code: "SIM-PRIVATE",
    offer,
    state: "confirmed",
  };
  let authorized = false;
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url);
    paths.push(path);
    if (init?.body) {
      posts.push({ path, body: JSON.parse(String(init.body)) });
      return Response.json({ version: 1 });
    }
    if (path.endsWith("/team"))
      return Response.json({
        agents: [
          { id: "alpha", name: "Alya", role: "Coordinator", audience: "everyone" },
          { id: "beta", name: "Rin", role: "Reporter", audience: "people" },
        ],
      });
    if (path.includes("/team/")) return Response.json({ rights: { write: authorized } });
    return Response.json({ receipts: [receipt], pending: null, review: null, writes: true });
  }) as typeof fetch;
  try {
    const props = { orgId: "test", locale: "en-US", initialRequest: "Private Lens material for Alice" };
    const ui = render(<Dining {...props} />);
    await ui.findByText("SIM-PRIVATE");
    const action = "Plan a team follow-up";
    const click = async (name: string) =>
      act(async () => {
        fireEvent.click(ui.getByRole("button", { name }));
      });
    expect(ui.queryByRole("button", { name: action })).toBeNull();
    ui.rerender(<Dining {...props} teamEnabled />);
    expect(paths.some((p) => p.includes("/team"))).toBe(false);
    await click(action);
    expect((ui.getByLabelText("Destination Orbi") as HTMLSelectElement).value).toBe("");
    expect(ui.queryByRole("button", { name: /Prepare a separate/ })).toBeNull();
    const choose = async (id: string) => {
      fireEvent.change(ui.getByLabelText("Destination Orbi"), { target: { value: id } });
      await click("Prepare a separate team brief");
    };
    await choose("alpha");
    fireEvent.change(ui.getByLabelText("Title"), { target: { value: "Discarded draft" } });
    await choose("beta");
    for (const key of ["Title", "Next step", "Approved excerpt", "Due date"])
      expect((ui.getByLabelText(key) as HTMLInputElement).value).toBe("");
    for (const [key, value] of [
      ["Title", "Check preparation"],
      ["Approved excerpt", "Simulated follow-up"],
      ["Next step", "Prepare checklist"],
    ] as const)
      fireEvent.change(ui.getByLabelText(key), { target: { value } });
    await click("Review brief");
    expect(ui.queryByRole("button", { name: "Create team work" })).toBeNull();
    expect(ui.getByRole("alert").textContent).toContain("permission");
    authorized = true;
    await click("Review brief");
    expect(posts).toHaveLength(0);
    expect(ui.getByText(/Reviewed simulated dinner brief/)).toBeTruthy();
    await click("Create team work");
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      path: "/api/app/organizations/test/master/team/beta",
      body: {
        op: "create",
        fields: {
          objective: "Check preparation",
          source: "Reviewed simulated dinner brief",
          due: "",
          content: "Simulated follow-up",
          next: "Prepare checklist",
        },
      },
    });
    for (const secret of [
      receipt.id,
      receipt.protocol,
      receipt.guest,
      receipt.code,
      offer.name,
      offer.address,
      offer.zone,
      String(at),
      "2032-04",
      "birthday",
      props.initialRequest,
      "Discarded draft",
    ])
      expect(JSON.stringify({ posts, paths })).not.toContain(secret);
  } finally {
    globalThis.fetch = previous;
    cleanup();
  }
}, 20000);

test("dining map, keyboard list and distance filter preserve the same authorized branch and slot", async () => {
  const params = dinnerFromText("");
  const venues: DiningVenue[] = ["Harbor", "Heights", "Demo"].map((branch, i) => ({
    id: branch,
    name: "Luna",
    branch,
    address: "Fictional Lane " + i,
    cuisine: "Italian",
    price: 2,
    miles: 0.25 + i * 0.75,
    rating: 4.5,
    reviews: 10,
    coords: [20 + i * 20, 20],
    accessible: true,
    patio: false,
    open: true,
    status: "available",
    slots: [
      {
        id: branch + "-a",
        at: Date.now() + 86400_000,
        time: "19:00",
        conditions: i === 0 ? "enquiry" : "standard",
        busy: null,
      },
    ],
  }));
  const search: DiningSearch = {
    id: "search",
    provider: "orbit-simulator",
    checkedAt: Date.now(),
    expiresAt: Date.now() + 60000,
    zone: "America/Los_Angeles",
    query: params,
    venues,
  };
  const clicks: string[] = [];
  const ui = render(
    <DiningInventory search={search} pt={false} reservable expired={false} select={(id) => clicks.push(id)} />,
  );
  try {
    const click = async (name: string | RegExp) =>
      act(async () => {
        fireEvent.click(ui.getByRole("button", { name }));
      });
    await click("Compare");
    expect(ui.getAllByRole("row")).toHaveLength(4);
    await click(/2 · Luna · Heights/);
    expect(clicks).toHaveLength(0);
    expect(ui.getByRole("article", { name: "Luna · Heights" }).getAttribute("data-chosen")).toBe("true");
    await click("Hide comparison");
    await click("Show map");
    await click("Luna · Heights");
    expect(ui.getByRole("button", { name: "Luna · Heights" }).getAttribute("aria-pressed")).toBe("true");
    await click("Show list");
    expect(ui.getAllByRole("article").map((el) => el.getAttribute("aria-label"))).toEqual([
      "Luna · Harbor",
      "Luna · Heights",
      "Luna · Demo",
    ]);
    expect(ui.getByRole("article", { name: "Luna · Heights" }).getAttribute("data-chosen")).toBe("true");
    fireEvent.click(ui.getByLabelText("Within 1 mile"));
    fireEvent.click(ui.getByLabelText("With a standard slot"));
    expect(ui.getAllByRole("article")).toHaveLength(1);
    expect(ui.queryByRole("button", { name: "Luna · Demo" })).toBeNull();
    expect(ui.queryByRole("button", { name: "Luna · Harbor" })).toBeNull();
    expect(clicks).toHaveLength(0);
    await click(/Luna Heights 19:00/);
    expect(clicks).toEqual(["Heights-a"]);
  } finally {
    cleanup();
  }
});
