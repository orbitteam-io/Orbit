import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  appStartOutside,
  authPageOutside,
  movedPlace,
  PAGE_ALIASES,
  WORKSPACE_PAGES,
  workspacePageOutside,
} from "@/lib/moved-paths";

// Old, renamed and typed addresses inside a workspace lead to a page that exists, never to "Page not found".

const tree = readFileSync(join(import.meta.dir, "../src/routeTree.gen.ts"), "utf8");
const routes = [...tree.matchAll(/fullPath: '([^']+)'/g)].map((m) => m[1] as string);
/** Whether a path under `/org/<id>/` is answered by a page of its own (not the catch-all). */
const answered = (path: string) =>
  routes.some(
    (r) =>
      r !== "/org/$orgId/$" &&
      new RegExp(`^${r.replace(/\/$/, "").replace(/\$[A-Za-z_]+/g, "[^/]+")}/?$`).test(`/org/o1/${path}`),
  );

test("every page name and every other name leads to a page that exists", () => {
  for (const page of WORKSPACE_PAGES) expect([page, answered(page)]).toEqual([page, true]);
  for (const [name, target] of Object.entries(PAGE_ALIASES)) expect([name, answered(target)]).toEqual([name, true]);
});

test("the names on screen, the earlier ones and the Portuguese ones", () => {
  expect(movedPlace("overview")).toEqual({ path: "home" });
  expect(movedPlace("Início")).toEqual({ path: "home" });
  expect(movedPlace("crew")).toEqual({ path: "team" });
  expect(movedPlace("agents")).toEqual({ path: "team" });
  expect(movedPlace("autopilot")).toEqual({ path: "routines" });
  expect(movedPlace("telemetry")).toEqual({ path: "dashboards" });
  expect(movedPlace("squads")).toEqual({ path: "team" });
  expect(movedPlace("handbook")).toEqual({ path: "wiki" });
  expect(movedPlace("knowledge")).toEqual({ path: "wiki" });
  expect(movedPlace("files")).toEqual({ path: "drive" });
  expect(movedPlace("inbox")).toEqual({ path: "notifications" });
  expect(movedPlace("monitor")).toEqual({ path: "task-manager" });
  expect(movedPlace("usage")).toEqual({ path: "settings/usage" });
  expect(movedPlace("kepler")).toEqual({ rightHand: true });
  expect(movedPlace("c")).toEqual({ path: "home" });
});

test("the Second Brain's page opens the Handbook, at Ask or My notes", () => {
  expect(movedPlace("brain")).toEqual({ path: "wiki" });
  expect(movedPlace("brain", { tab: "ask" })).toEqual({ path: "wiki", search: { view: "ask" } });
  expect(movedPlace("brain/notes")).toEqual({ path: "wiki", search: { view: "notes" } });
});

test("a page with more after it opens the page; an agent's tab as a part of the address opens that tab", () => {
  expect(movedPlace("team/x/y")).toEqual({ path: "team" });
  expect(movedPlace("settings/usage/extra")).toEqual({ path: "settings/usage" });
  expect(movedPlace("agents/a1/settings")).toEqual({ path: "agents/a1", search: { tab: "settings" } });
  expect(movedPlace("agents/a1/whatever")).toEqual({ path: "agents/a1" });
  expect(answered("agents/a1")).toBe(true);
});

test("nothing that fits stays a not-found", () => {
  expect(movedPlace("")).toBeNull();
  expect(movedPlace("qwerty")).toBeNull();
  expect(movedPlace("%E0%A4%A")).toBeNull();
});

test("outside a workspace: its pages, sign-in and the app's start", () => {
  expect(workspacePageOutside("team")).toBe(true);
  expect(workspacePageOutside("settings/usage")).toBe(true);
  expect(workspacePageOutside("pricing")).toBe(false);
  expect(authPageOutside("sign-in")).toBe("/login");
  expect(authPageOutside("register")).toBe("/signup");
  expect(authPageOutside("team")).toBeNull();
  expect(appStartOutside("org")).toBe(true);
  expect(appStartOutside("org/x/y")).toBe(false);
});
