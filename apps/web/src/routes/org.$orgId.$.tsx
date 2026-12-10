import { keys } from "@cyryx-orbit/client";
import { rightHandOf } from "@cyryx-orbit/client/lib/right-hand";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { WorkspaceNotFound } from "@/components/WorkspaceNotFound";
import { movedPlace } from "@/lib/moved-paths";

/**
 * Any address inside a workspace that no page answers: an old link, a bookmark from before a page changed its name,
 * or a page's name typed by hand (`/team`, `/inbox`, `/handbook`) goes to that page (`movedPlace`); Kepler's names to
 * its conversation. Nothing that fits: the page says so inside the workspace, with the sidebar and a way back, instead
 * of the sign-in's full-screen notice.
 */
export const Route = createFileRoute("/org/$orgId/$")({
  beforeLoad: async ({ context, params, search }) => {
    const { orgId } = params;
    const place = movedPlace(params._splat ?? "", search as Record<string, unknown>);
    if (!place) return;
    if ("rightHand" in place) {
      const agents = await context.queryClient
        .ensureQueryData({
          queryKey: keys.agents(orgId),
          queryFn: () => context.api.agents.list(orgId),
          staleTime: 30_000,
        })
        .catch(() => []);
      const kepler = rightHandOf(agents);
      throw kepler
        ? redirect({ to: "/org/$orgId/dm/agent/$agentId", params: { orgId, agentId: kepler.id }, replace: true })
        : redirect({ to: "/org/$orgId/home", params: { orgId }, replace: true });
    }
    const query = new URLSearchParams(
      place.search ??
        Object.fromEntries(
          Object.entries(search as Record<string, unknown>).flatMap(([k, v]) =>
            typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? [[k, String(v)]] : [],
          ),
        ),
    ).toString();
    throw redirect({ href: `/org/${orgId}/${place.path}${query ? `?${query}` : ""}`, replace: true });
  },
  component: WorkspaceNotFound,
});
