import { useNotifications } from "@cyryx-orbit/client";
import { groupAlike, HOME_ROWS, homeMentions, homeWaiting, homeWidgetFailures } from "@cyryx-orbit/client/lib/home";
import { waitingParts } from "@cyryx-orbit/client/lib/missions";
import { allItems, widgetNoticeOf } from "@cyryx-orbit/client/lib/notifications";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useMissionsWaitingYou } from "@/components/missions/MissionWaiting";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { useNow } from "@/hooks/useNow";
import { InboxRow, MissionRow, WidgetNoticeRow } from "@/pages/HomePage";
import "@/pages/home.css";
import "@/pages/notifications.css";

/**
 * "Needs you": the column at the workspace's right edge, beside every page but Overview (which leads with the same
 * list). What waits on the person (approvals, answers, decisions, widgets that stopped, mentions), from the lists the
 * inbox already reads (ADR 0218), the first few with their action and a way to the rest.
 */
export function NeedsYou() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const now = useNow(60_000);
  const waitingList = useNotifications(org.id, "waiting");
  const inbox = useNotifications(org.id, "all");
  const { missions: mine } = useMissionsWaitingYou();
  // Repeats of one notice from one author are one row (`groupAlike`).
  const waiting = groupAlike(homeWaiting(allItems(waitingList.data), now));
  const failures = homeWidgetFailures(allItems(inbox.data), now);
  const missions = mine.filter((m) => waitingParts(m).length > 0);
  const mentions = homeMentions(allItems(inbox.data), now);
  const count = waiting.length + failures.length + missions.length + mentions.length;
  const loaded = waitingList.isSuccess && inbox.isSuccess;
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
    <aside className="needs" aria-label={t("home.waiting.title")}>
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
      {count > HOME_ROWS * 2 && (
        <Link className="needs__more" to="/org/$orgId/notifications" params={{ orgId: org.id }}>
          {t("home.seeAll")}
        </Link>
      )}
    </aside>
  );
}
