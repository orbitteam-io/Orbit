import { meQuery } from "@cyryx-orbit/client";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { ChromeConnectPage } from "@/pages/ChromeConnectPage";

/** Orbit's browser extension opens this to link the person's own browser (ADR 0277 §2); signed out, the sign-in first. */
export const Route = createFileRoute("/chrome/connect")({
  beforeLoad: async ({ context }) => {
    const me = await context.queryClient.ensureQueryData(meQuery(context.api));
    if (!me) throw redirect({ to: "/login", search: { redirect: "/chrome/connect" } });
  },
  component: ChromeConnectPage,
});
