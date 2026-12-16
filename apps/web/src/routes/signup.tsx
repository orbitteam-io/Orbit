import { meQuery } from "@cyryx-orbit/client";
import { safeRedirect } from "@cyryx-orbit/client/lib/guards";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { AuthPage } from "@/pages/AuthPage";

/**
 * Use the same email lookup as /login and prefill the address from older links.
 */
export const Route = createFileRoute("/signup")({
  validateSearch: (search: Record<string, unknown>): { redirect?: string; email?: string } => ({
    redirect: safeRedirect(search.redirect),
    email: typeof search.email === "string" ? search.email : undefined,
  }),
  beforeLoad: async ({ context, search }) => {
    const me = await context.queryClient.ensureQueryData(meQuery(context.api));
    if (me) throw redirect({ href: search.redirect ?? "/" });
  },
  component: function Signup() {
    const search = Route.useSearch();
    return <AuthPage start="up" redirect={search.redirect} email={search.email} />;
  },
});
