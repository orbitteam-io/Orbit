import { meQuery } from "@cyryx-orbit/client";
import { landingFor } from "@cyryx-orbit/client/lib/guards";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { NotFoundScreen } from "@/components/ErrorScreen";
import { appStartOutside, authPageOutside, workspacePageOutside } from "@/lib/moved-paths";
import { STORAGE_KEYS, storage } from "@/lib/storage";

/**
 * Any address outside a workspace that no page answers. A workspace page's name typed without its workspace
 * (`/team`, `/settings`, `/inbox`) opens it in the person's workspace, the last one this browser showed, where
 * `org.$orgId.$` takes the name to its page; sign-in and sign-up under the names people type for them go there.
 * Anything else: the not-found notice, with its way back.
 */
export const Route = createFileRoute("/$")({
  beforeLoad: async ({ context, params, location }) => {
    const splat = params._splat ?? "";
    const auth = authPageOutside(splat);
    if (auth) throw redirect({ to: auth, replace: true });
    // The app's own address under the names people try for it: the start, which opens their workspace.
    if (appStartOutside(splat)) throw redirect({ to: "/", replace: true });
    if (!workspacePageOutside(splat)) return;
    const me = await context.queryClient.ensureQueryData(meQuery(context.api)).catch(() => null);
    if (!me) throw redirect({ to: "/login", search: { redirect: location.href } });
    const landing = landingFor(me, storage.get(STORAGE_KEYS.lastOrg));
    if (!("orgId" in landing)) throw redirect({ to: "/", replace: true });
    throw redirect({ href: `/org/${landing.orgId}/${splat}${location.searchStr}`, replace: true });
  },
  component: NotFoundScreen,
});
