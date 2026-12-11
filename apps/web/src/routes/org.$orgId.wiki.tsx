import { createFileRoute } from "@tanstack/react-router";
import { WikiPage } from "@/pages/WikiPage";

const OPENED_VIEWS = ["ask", "notes"] as const;
type OpenedView = (typeof OPENED_VIEWS)[number];

/**
 * The wiki's home; `?new=Título` opens "Nova página" (a missing `[[link]]`), `?view=ask|notes` opens Ask or My notes
 * (the Handbook as the second brain, ADR 0310 addendum of 2026-12-09).
 */
export const Route = createFileRoute("/org/$orgId/wiki")({
  validateSearch: (search: Record<string, unknown>): { new?: string; view?: OpenedView } => ({
    ...(typeof search.new === "string" ? { new: search.new } : {}),
    ...(OPENED_VIEWS.includes(search.view as OpenedView) ? { view: search.view as OpenedView } : {}),
  }),
  component: function Page() {
    const { new: newTitle, view } = Route.useSearch();
    return (
      <main className="shell__main shell__main--wiki">
        <WikiPage key={view ?? "home"} newTitle={newTitle} initialView={view} />
      </main>
    );
  },
});
