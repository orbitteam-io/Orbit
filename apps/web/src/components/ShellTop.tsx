import { useAuthConfig, useOverview } from "@cyryx-orbit/client";
import { assistantName, isRightHand } from "@cyryx-orbit/client/lib/right-hand";
import { helpUrl } from "@cyryx-orbit/client/lib/server";
import { badgeCount } from "@cyryx-orbit/client/lib/unread";
import { isPersonal } from "@cyryx-orbit/client/lib/workspace-mode";
import { CountBadge, Icon, Kbd, LogoMark, Menu, MenuItem, modKey, SpaceSky } from "@cyryx-orbit/ui";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useDirectory } from "@/hooks/useDirectory";
import { useInboxWaiting } from "@/hooks/useInboxWaiting";
import { openFeedback } from "@/lib/feedback";
import { useNewShellLook } from "@/lib/shell-look";
import { AgentAvatar } from "./AgentAvatar";
import { COMPACT_QUERY, useMediaQuery } from "./NavDrawer";
import { useOrg } from "./org-context";
import { openPalette } from "./palette";
import { AccountMenu, WorkspaceMenu } from "./Sidebar";
// The new look's sheet (ADR 0311): the top bar is in every workspace page, so it comes with it.
import "../shell-look.css";

/**
 * The workspace's top bar: Orbit's mark (to Overview), the workspace and its menu, the command field in the middle
 * (Go to, or ask an agent: the palette, also ⌘K) and the person's menu at the end. A personal workspace keeps its
 * person in the sidebar's head (ADR 0159), so the bar holds only the mark and the command field there. In the new look
 * (ADR 0311) Kepler's face leads the command field and the inbox, help and settings sit before the person's menu.
 */
export function ShellTop() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const personal = isPersonal(org);
  const overview = useOverview(org.id);
  const assistant = assistantName(useDirectory(org.id).agents);
  const newLook = useNewShellLook();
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
  const v2 = newLook && !personal;
  return (
    <header className="shell__top shell__top--sky" data-look={v2 ? "v2" : undefined}>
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
        {v2 ? <KeplerMark /> : <Icon name="search" size={16} />}
        <span className="shell__command-text">
          {v2 ? t("shellLook.command", { assistant }) : t("palette.placeholder")}
        </span>
        <span className="shell__command-keys" aria-hidden="true">
          <Kbd>{modKey()}</Kbd>
          <Kbd>K</Kbd>
        </span>
      </button>
      <div className="shell__top-end">
        {v2 && <TopTools />}
        {!personal && <AccountMenu />}
      </div>
    </header>
  );
}

/** Kepler's face in the command field, where the workspace has one I may talk to; the search glass otherwise. */
function KeplerMark() {
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const kepler = dir.agents.find((a) => isRightHand(a) && a.canTalk !== false);
  if (!kepler) return <Icon name="search" size={16} />;
  return <AgentAvatar agentId={kepler.id} name={kepler.name} size="xs" className="shell__command-face" />;
}

/**
 * The new look's tools in the top bar (ADR 0311): the inbox with what waits on me, help (the help pages and, where
 * this server takes it, the feedback form) and settings. Glyph boxes of 32, 8 apart, no plate: only the icon's colour
 * changes on hover.
 */
function TopTools() {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const waiting = useInboxWaiting(org.id);
  const feedback = useAuthConfig().data?.feedback === true;
  const inboxLabel = waiting > 0 ? t("notifications.summaryWaiting", { count: waiting }) : t("shell.waiting");
  return (
    <div className="shell__tools">
      <Link
        to="/org/$orgId/notifications"
        params={{ orgId: org.id }}
        className="shell__tool"
        aria-label={inboxLabel}
        title={inboxLabel}
      >
        <Icon name="bell" />
        {waiting > 0 && (
          <CountBadge className="shell__tool-count" aria-hidden="true">
            {badgeCount(waiting)}
          </CountBadge>
        )}
      </Link>
      <Menu
        side="bottom"
        align="end"
        trigger={
          <button type="button" className="shell__tool" aria-label={t("shellLook.help")} title={t("shellLook.help")}>
            <Icon name="question" />
          </button>
        }
      >
        <MenuItem icon="book" onSelect={() => window.open(helpUrl("", i18n.language), "_blank", "noopener,noreferrer")}>
          {t("shellLook.helpPages")}
        </MenuItem>
        {feedback && (
          <MenuItem icon="message" onSelect={() => openFeedback()}>
            {t("feedback.open")}
          </MenuItem>
        )}
        <MenuItem icon="search" onSelect={openPalette}>
          {t("palette.jump")}
        </MenuItem>
      </Menu>
      <Link
        to="/org/$orgId/settings"
        params={{ orgId: org.id }}
        className="shell__tool"
        aria-label={t("shell.settings")}
        title={t("shell.settings")}
      >
        <Icon name="cog" />
      </Link>
    </div>
  );
}
