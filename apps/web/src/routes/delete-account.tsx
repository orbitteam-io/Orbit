import { createFileRoute } from "@tanstack/react-router";
import { legalPage } from "@/app/guards";
import { LegalPage, NoLegalPage } from "@/pages/LegalPage";

/**
 * How to delete an Orbit account, public: the page Google Play and the App Store ask for besides the in-app option.
 * Orbit Cloud's on the Cloud; elsewhere this server's own Privacy Policy, which says how (`legalPage`).
 */
export const Route = createFileRoute("/delete-account")({
  loader: ({ context }) => legalPage(context, "privacy"),
  component: function DeleteAccount() {
    return Route.useLoaderData() ? <LegalPage kind="deletion" /> : <NoLegalPage kind="privacy" />;
  },
});
