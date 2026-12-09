import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { BrainPage, type BrainTab } from "@/pages/BrainPage";

const TABS: BrainTab[] = ["notes", "ask", "map", "import"];

/** The Second Brain (ADR 0310). `?tab=ask|map|import` opens that tab. */
export const Route = createFileRoute("/org/$orgId/brain")({
  validateSearch: (search: Record<string, unknown>): { tab?: BrainTab } =>
    TABS.includes(search.tab as BrainTab) ? { tab: search.tab as BrainTab } : {},
  component: function Page() {
    const { tab } = Route.useSearch();
    return (
      <Main>
        <BrainPage tab={tab} />
      </Main>
    );
  },
});
