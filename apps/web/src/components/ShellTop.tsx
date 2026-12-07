import { useOverview } from "@cyryx-orbit/client";
import { isPersonal } from "@cyryx-orbit/client/lib/workspace-mode";
import { Icon, Kbd, LogoMark, modKey, SpaceSky } from "@cyryx-orbit/ui";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { COMPACT_QUERY, useMediaQuery } from "./NavDrawer";
import { useOrg } from "./org-context";
import { openPalette } from "./palette";
import { AccountMenu, WorkspaceMenu } from "./Sidebar";

/**
 * The workspace's top bar: Orbit's mark (to Overview), the workspace and its menu, the command field in the middle
 * (Go to, or ask an agent: the palette, also ⌘K) and the person's menu at the end. A personal workspace keeps its
 * person in the sidebar's head (ADR 0159), so the bar holds only the mark and the command field there.
 */
export function ShellTop() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const personal = isPersonal(org);
  const overview = useOverview(org.id);
  // A phone has its own bar (ShellBar) and the person's menu in the drawer.
  const compact = useMediaQuery(COMPACT_QUERY);
  // The workspace's line under its name. Each count with its own plural.
  const summary = overview.data
    ? [
        t("settings.tileState.members", { count: overview.data.people }),
        t("sidebarAgents.count", { count: overview.data.agents }),
      ].join(" · ")
    : null;
  if (compact) return null;
  return (
    <header className="shell__top shell__top--sky">
      <SpaceSky className="shell__sky" />
      <Link to="/org/$orgId/home" params={{ orgId: org.id }} className="shell__brand" aria-label={t("shell.home")}>
        <LogoMark size={22} />
        <span className="shell__wordmark" aria-hidden="true">
          orbit
        </span>
      </Link>
      {!personal && (
        <div className="shell__org">
          <WorkspaceMenu summary={summary} />
        </div>
      )}
      <button type="button" className="shell__command" aria-keyshortcuts="Control+K Meta+K" onClick={openPalette}>
        <Icon name="search" size={16} />
        <span className="shell__command-text">{t("palette.placeholder")}</span>
        <span className="shell__command-keys" aria-hidden="true">
          <Kbd>{modKey()}</Kbd>
          <Kbd>K</Kbd>
        </span>
      </button>
      <div className="shell__top-end">{!personal && <AccountMenu />}</div>
    </header>
  );
}
