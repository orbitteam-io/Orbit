import { useNotifications } from "@cyryx-orbit/client";
import { groupAlike, HOME_ROWS, homeMentions, homeWaiting, homeWidgetFailures } from "@cyryx-orbit/client/lib/home";
import { waitingParts } from "@cyryx-orbit/client/lib/missions";
import { allItems, widgetNoticeOf } from "@cyryx-orbit/client/lib/notifications";
import { Icon } from "@cyryx-orbit/ui";
import { Link, useRouterState } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMissionsWaitingYou } from "@/components/missions/MissionWaiting";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { useNow } from "@/hooks/useNow";
import { storage } from "@/lib/storage";
import { InboxRow, MissionRow, WidgetNoticeRow } from "@/pages/HomePage";
import "@/pages/home.css";
import "@/pages/notifications.css";

/**
 * "Needs you": the column at the workspace's right edge, beside every page but Overview (which leads with the same
 * list). What waits on the person (approvals, answers, decisions, widgets that stopped, mentions), from the lists the
 * inbox already reads (ADR 0218), the first few with their action and a way to the rest.
 */
export function NeedsYou() {
  const { t, i18n } = useTranslation();
  const { org, me } = useOrg();
  const pt = i18n.language.startsWith("pt");
  const path = useRouterState({ select: (s) => s.location.pathname });
  const area = path.split("/")[3] ?? "";
  const wideCanvas = [
    "issues",
    "drive",
    "dashboards",
    "notifications",
    "wiki",
    "calendar",
    "code",
    "settings",
    "team",
    "task-manager",
    "routines",
    "pilot",
    "master",
    "missions",
  ].includes(area);
  const key = `orbit.attention.${me.user.id}.${org.id}.${wideCanvas ? "canvas" : "chat"}`;
  const [preferences, remember] = useState<Record<string, string>>({});
  const dir = useDirectory(org.id);
  const now = useNow(60_000);
  const waitingList = useNotifications(org.id, "waiting");
  const inbox = useNotifications(org.id, "all");
  const { list: missionList, missions: mine } = useMissionsWaitingYou();
  // Repeats of one notice from one author are one row (`groupAlike`).
  const waiting = groupAlike(homeWaiting(allItems(waitingList.data), now));
  const failures = homeWidgetFailures(allItems(inbox.data), now);
  const missions = mine.filter((m) => waitingParts(m).length > 0);
  const mentions = homeMentions(allItems(inbox.data), now);
  const count = waiting.length + failures.length + missions.length + mentions.length;
  const failed = [waitingList, inbox, missionList].filter((q) => q.isLoadingError);
  const loaded = waitingList.isSuccess && inbox.isSuccess && missionList.isSuccess;
  const pref = preferences[key] ?? storage.get(key);
  // Reserve the conversation column from the first paint (ADR 0269 §3).
  // Incoming data changes its contents, never the width of the messages beside it.
  const compact = pref ? pref === "folded" : wideCanvas;
  const toggle = () => {
    const next = compact ? "open" : "folded";
    remember((previous) => ({ ...previous, [key]: next }));
    storage.set(key, next);
  };
  const toggleText = compact
    ? pt
      ? "Mostrar pendências"
      : "Show pending items"
    : pt
      ? "Recolher pendências"
      : "Collapse pending items";
  const rows = [
    ...waiting.map(({ n, alike }) =>
      widgetNoticeOf(n) ? (
        <WidgetNoticeRow key={n.id} n={n} dir={dir} now={now} />
      ) : (
        <InboxRow key={n.id} n={n} dir={dir} now={now} alike={alike.length} />
      ),
    ),
    ...failures.map((n) => <WidgetNoticeRow key={n.id} n={n} dir={dir} now={now} />),
    ...missions.map((m) => <MissionRow key={m.id} m={m} dir={dir} />),
    ...mentions.map((n) => <InboxRow key={n.id} n={n} dir={dir} now={now} />),
  ];
  return (
    <aside className="needs" data-folded={compact || undefined} aria-label={t("home.waiting.title")}>
      <button
        type="button"
        className="orb-attention-toggle"
        aria-expanded={!compact}
        onClick={toggle}
        title={toggleText}
        aria-label={`${toggleText} · ${failed.length ? (pt ? "Erro ao carregar" : "Unable to load") : loaded ? count : (pt ? "Carregando" : "Loading")}`}
      >
        <Icon name={compact ? "chevronLeft" : "chevronRight"} size={16} />
        {compact && (
          <>
            <span aria-hidden="true" className="orb-num" data-alert={count > 0 || undefined}>
              {failed.length > 0 ? "!" : loaded ? count : "…"}
            </span>
            <span aria-hidden="true" className="orb-caption">
              {t("home.waiting.title")}
            </span>
          </>
        )}
      </button>
      {!compact && (
        <>
          <h2 className="needs__head">
            <span className="needs__dot" data-on={count > 0 || undefined} aria-hidden="true" />
            {t("home.waiting.title")}
            {count > 0 && <span className="needs__count">{count}</span>}
          </h2>
          {count > 0 ? (
            <ul className="home-list needs__list">{rows.slice(0, HOME_ROWS * 2)}</ul>
          ) : (
            loaded && <p className="needs__empty">{t("home.summary.calm")}</p>
          )}
          {failed.length > 0 && (
            <button
              className="orb-retry"
              type="button"
              onClick={() => {
                for (const q of failed) void q.refetch();
              }}
            >
              {pt ? "Falha ao carregar. Tentar novamente" : "Couldn't load. Try again"}
            </button>
          )}
          {count > HOME_ROWS * 2 && (
            <Link className="needs__more" to="/org/$orgId/notifications" params={{ orgId: org.id }}>
              {t("home.seeAll")}
            </Link>
          )}
        </>
      )}
    </aside>
  );
}
