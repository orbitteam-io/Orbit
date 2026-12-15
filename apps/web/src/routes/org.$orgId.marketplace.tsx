import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { Marketplace } from "@/features/marketplace/Marketplace";
export const Route = createFileRoute("/org/$orgId/marketplace")({
  component: function MarketplaceRoute() {
    const search = Route.useSearch() as { profile?: unknown };
    const profile = typeof search.profile === "string" && search.profile.length <= 128 ? search.profile : undefined;
    return (
      <Main>
        <Marketplace profileId={profile} />
      </Main>
    );
  },
});
