import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { PilotPage } from "@/features/master/PilotPage";

export const Route = createFileRoute("/org/$orgId/pilot")({
  component: () => (
    <Main>
      <PilotPage />
    </Main>
  ),
});
