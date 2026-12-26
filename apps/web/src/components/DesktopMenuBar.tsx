import { useNotificationCount } from "@cyryx-orbit/client";
import { workspaceLabel, workspaceNotes } from "@cyryx-orbit/client/lib/deletion";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { NEW_AGENT_EVENT } from "@/components/new-agent/events";
import { inDesktopApp, thisMac } from "@/lib/desktop";
import { useNavDrawer } from "./NavDrawer";
import { useOrg } from "./org-context";
import { openPalette } from "./palette";
import { NEW_CHANNEL_EVENT, toggleSidebar } from "./sidebar-state";

/** The site's own keys for menu bar items: when both fire, the menu's echo is dropped. */
const OWN_KEYS: Record<string, string> = { k: "search", "[": "back", "]": "forward" };
const ECHO_MS = 400;

/**
 * The person's organizations, for the app: its Go menu lists them, and on the server the app runs here a new one has
 * this computer join it within seconds (main_window.rs `orgs` → `host_sync::trigger`), not at the app's next sync
 * minutes later. The workspace sends them, and so does the onboarding, which creates a workspace before any of its
 * pages open.
 */
export function useDesktopOrgs(organizations: Parameters<typeof workspaceNotes>[2] | undefined) {
  const { t, i18n } = useTranslation();
  const notes = organizations ? workspaceNotes(t, i18n.language, organizations) : null;
  const list = organizations?.map((o) => ({ id: o.id, name: workspaceLabel(o.name, notes?.get(o.id)) }));
  const key = list ? JSON.stringify(list) : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the list is sent when its content changes
  useEffect(() => {
    if (list && inDesktopApp()) void thisMac.orgs(list).catch(() => {});
  }, [key]);
}

/**
 * The Mac's menu bar choices that are the site's (menus.rs `SITE_ACTIONS`): the app calls
 * `window.__orbitMenu(action)`. Mounted in the workspace, where they make sense.
 */
export function MenuBarActions({ orgId }: { orgId: string }) {
  const router = useRouter();
  // A window narrow enough for the drawer: View → sidebar opens and closes it, as the title bar's button does.
  const navDrawer = useNavDrawer();
  const drawer = useRef(navDrawer);
  drawer.current = navDrawer;
  useEffect(() => {
    const keyed = new Map<string, number>();
    const onKey = (e: KeyboardEvent) => {
      const action = e.metaKey ? OWN_KEYS[e.key.toLowerCase()] : undefined;
      if (action) keyed.set(action, performance.now());
    };
    const to = (path: string) => () => router.history.push(path);
    const org = `/org/${orgId}`;
    const actions: Record<string, () => void> = {
      newChannel: () => window.dispatchEvent(new Event(NEW_CHANNEL_EVENT)),
      // The new agent's dialog, over whatever is open (ADR 0164).
      newAgent: () => window.dispatchEvent(new Event(NEW_AGENT_EVENT)),
      search: openPalette,
      back: () => router.history.back(),
      forward: () => router.history.forward(),
      toggleSidebar: () => (drawer.current?.compact ? drawer.current.toggle() : toggleSidebar()),
      goHome: to(org),
      goWaiting: to(`${org}/notifications`),
      goTasks: to(`${org}/issues`),
      goWiki: to(`${org}/wiki`),
      goDrive: to(`${org}/drive`),
      orgSettings: to(`${org}/settings`),
    };
    const w = window as { __orbitMenu?: (action: string, arg?: string) => void };
    w.__orbitMenu = (action, arg) => {
      // Go → an organization (⌘⌥1–9).
      if (action === "org" && arg) return router.history.push(`/org/${encodeURIComponent(arg)}`);
      if (performance.now() - (keyed.get(action) ?? -Infinity) < ECHO_MS) return;
      actions[action]?.();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      delete w.__orbitMenu;
      window.removeEventListener("keydown", onKey, true);
    };
  }, [router, orgId]);

  const { me } = useOrg();
  useDesktopOrgs(me.organizations);

  // The Dock's badge: what waits on the person in this organization (a dot for unread only).
  const counts = useNotificationCount(orgId).data;
  const waiting = counts?.waiting ?? 0;
  const unread = counts?.unread ?? 0;
  useEffect(() => {
    void thisMac.badge(waiting, unread).catch(() => {});
  }, [waiting, unread]);
  useEffect(() => () => void thisMac.badge(0, 0).catch(() => {}), []);
  return null;
}
