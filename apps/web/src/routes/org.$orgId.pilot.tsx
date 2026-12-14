import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { PilotPage } from "@/features/master/PilotPage";

export const Route = createFileRoute("/org/$orgId/pilot")({
  validateSearch: (s: Record<string, unknown>): { tool?: "lens" } => (s.tool === "lens" ? { tool: "lens" } : {}),
  component: PilotRoute,
});
function PilotRoute() {
  const { tool } = Route.useSearch();
  return (
    <Main>
      <PilotPage requested={tool} />
    </Main>
  );
}
