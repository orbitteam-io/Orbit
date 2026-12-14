import type { Dashboard, TableWidgetSpec, Widget } from "@cyryx-orbit/client";
import { type ReportState, useApi, useBuildOnceAi, useRefreshWidget, widgetCardStatus } from "@cyryx-orbit/client";
import { errorText } from "@cyryx-orbit/client/lib/errors";
import { Button, Input, WidgetCard } from "@cyryx-orbit/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useNow } from "@/hooks/useNow";
import { renderInline } from "@/lib/markdown";
import { useOpenParam } from "@/lib/open-param";
import { useToast } from "@/lib/toast";
import { useWidgetAgent, WidgetFace, WidgetFoot, widgetBodyText, widgetTitle } from "../widgets/parts";
import { Publication, SectionActions } from "./ReportActions";
import "./report.css";

/** Sorting and filtering are local to this view. Never write the user's selection back to the widget. */
function ReportTable({ table, title }: { table: TableWidgetSpec; title: string }) {
  const { t, i18n } = useTranslation();
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<{ column: number; direction: 1 | -1 } | null>(null);
  const locale = i18n.language;
  const numbers = new Intl.NumberFormat(locale, { maximumSignificantDigits: 17 });
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const display = (value: number | string | null) =>
    typeof value === "number" ? numbers.format(value) : (value ?? "—");
  const search = filter.trim().toLocaleLowerCase(locale);
  const rows = table.rows.filter(
    (row) => !search || row.some((cell) => display(cell).toLocaleLowerCase(locale).includes(search)),
  );
  if (sort) {
    const { column, direction } = sort;
    rows.sort((a, b) => {
      const x = a[column],
        y = b[column];
      if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
      return (
        direction * (typeof x === "number" && typeof y === "number" ? x - y : collator.compare(String(x), String(y)))
      );
    });
  }
  return (
    <div className="db-data">
      <div className="db-data__tools">
        <Input
          type="search"
          value={filter}
          aria-label={t("dashboards.filterRows")}
          placeholder={t("dashboards.filterRows")}
          onChange={(e) => setFilter(e.target.value)}
        />
        <span role="status">
          {t("common.tableRowCount", { count: rows.length })}
          {search && ` / ${table.rows.length}`}
        </span>
      </div>
      <div className="db-data__scroll">
        <table aria-label={title}>
          <thead>
            <tr>
              {table.columns.map((name, column) => {
                const current = sort?.column === column ? sort.direction : null;
                return (
                  <th
                    key={name}
                    scope="col"
                    aria-sort={current === 1 ? "ascending" : current === -1 ? "descending" : "none"}
                  >
                    <button
                      type="button"
                      onClick={() => setSort(current === -1 ? null : { column, direction: current === 1 ? -1 : 1 })}
                    >
                      {name} <span aria-hidden="true">{current === 1 ? "↑" : current === -1 ? "↓" : "↕"}</span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a table may have identical rows, cells have no state
              <tr key={index}>
                {row.map((value, i) => (
                  <td key={table.columns[i]} data-number={typeof value === "number" || undefined}>
                    {display(value)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {table.note && <p className="wk-note">{table.note}</p>}
    </div>
  );
}

export function WidgetDetailBody({ widget }: { widget: Widget }) {
  const { t } = useTranslation();
  const spec = widget.spec;
  if (spec?.kind === "table")
    return <ReportTable key={JSON.stringify(spec.columns)} table={spec} title={widgetTitle(t, widget)} />;
  if (spec?.kind === "text")
    return (
      <ul className="wk-text">
        {spec.items.map((line, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: ordered, read-only text
          <li key={i}>{renderInline(line)}</li>
        ))}
      </ul>
    );
  return null;
}

export function hasDetail(widget: Widget) {
  return widget.status !== "building" && (widget.spec?.kind === "table" || widget.spec?.kind === "text");
}

function ReportSection({
  discussion,
  widget,
  onOpen,
  now,
  editable,
}: {
  widget: Widget;
  onOpen: () => void;
  now: number;
  editable: boolean;
  discussion: { board: Dashboard; state: ReportState | undefined; reload: () => void };
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const refresh = useRefreshWidget(org.id);
  useBuildOnceAi(org.id, widget, editable);
  const update = () =>
    refresh.mutate(widget.id, { onError: (e) => toast.show(errorText(t, e, i18n.language), "error") });
  const { color, name } = useWidgetAgent(widget.agentId);
  const title = widgetTitle(t, widget);
  const status = widgetCardStatus(widget, now);
  const spec = widget.spec;
  const chart = spec?.kind === "line" || spec?.kind === "bars" ? spec : null;
  return (
    <div className="db-report__section" data-kind={spec?.kind}>
      <WidgetCard
        title={title}
        spec={spec}
        status={status}
        color={color}
        size={{ w: 2, h: 2 }}
        locale={i18n.language}
        onOpen={onOpen}
        buildingText={status === widget.status ? widgetBodyText(t, widget, name) : undefined}
        detail={hasDetail(widget) ? <WidgetDetailBody widget={widget} /> : undefined}
        face={<WidgetFace agentId={widget.agentId} name={name} />}
        footer={
          <WidgetFoot
            widget={widget}
            name={name}
            color={color}
            now={now}
            resolving={refresh.isPending}
            onResolve={editable ? update : undefined}
          />
        }
      />
      {chart && (
        <details className="db-report__values">
          <summary>
            {t("dashboards.viewData")} ({chart.labels.length})
          </summary>
          <dl>
            {chart.labels.map((label, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: dates or labels may repeat
              <div key={i}>
                <dt>{label}</dt>
                <dd>
                  {chart.values[i]?.toLocaleString(i18n.language, { maximumSignificantDigits: 17 })} {chart.unit}
                </dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      <SectionActions {...discussion} widget={widget} />
    </div>
  );
}

/** A live view of the same authorized dashboard. Recovery follows the board's existing edit policy. */
export function DashboardReport({ board, onOpen }: { board: Dashboard; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const now = useNow(60_000);
  const { org } = useOrg();
  const api = useApi();
  const [section, setSection] = useOpenParam("section");
  const state = useQuery({
    queryKey: ["dashboard-report", org.id, board.id],
    queryFn: () => api.dashboards.report(org.id, board.id),
    refetchInterval: 30_000,
    retry: false,
  });
  const discussion = {
    board,
    state: state.isError ? undefined : state.data,
    reload: () => {
      void state.refetch();
    },
  };
  const items = board.widgets.filter((w) => !section || section === w.id);
  return (
    <section className="db-report" aria-label={t("dashboards.report")}>
      <div className="db-report__intro">
        <h2>{board.title}</h2>
        {board.about && <p>{board.about}</p>}
      </div>
      <div className="db-report__print">
        {section && (
          <Button size="sm" onClick={() => setSection(null)}>
            {t("dashboards.allSections")}
          </Button>
        )}
        {state.isError && (
          <Button size="sm" onClick={discussion.reload}>
            {t("dashboards.retryNotes")}
          </Button>
        )}
        {!section && <Publication {...discussion} />}
        <Button size="sm" onClick={() => window.print()}>
          {t("dashboards.printReport")}
        </Button>
      </div>
      {items.length === 0 && <p role="status">{t("dashboards.errors.widgetNotFound")}</p>}
      {items
        .sort((a, b) => a.layout.position - b.layout.position)
        .map((widget) => (
          <ReportSection
            key={widget.id}
            discussion={discussion}
            widget={widget}
            editable={board.canEdit}
            now={now}
            onOpen={() => onOpen(widget.id)}
          />
        ))}
    </section>
  );
}
