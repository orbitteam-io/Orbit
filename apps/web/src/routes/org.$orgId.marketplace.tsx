import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { Marketplace } from "@/features/marketplace/Marketplace";
export const Route = createFileRoute("/org/$orgId/marketplace")({
  component: function MarketplaceRoute() {
    return (
      <Main>
        <Marketplace />
      </Main>
    );
  },
});
