import { Button, EmptyState } from "@cyryx-orbit/ui";
import { Link, useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Main } from "@/components/Main";
import { useOrg } from "@/components/org-context";

/**
 * An address inside a workspace that leads to no page (`org.$orgId.$`, and a page's own not-found): said in the
 * workspace, with its sidebar still there, the Orbi wondering, Home as the way out, and Back to where the person came
 * from when this tab has somewhere to go back to.
 */
export function WorkspaceNotFound() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const router = useRouter();
  const canGoBack = typeof window !== "undefined" && window.history.length > 1;
  return (
    <Main>
      <EmptyState
        size="page"
        agent
        mood="thinking"
        title={t("empty.notFoundTitle")}
        actions={
          <>
            <Button asChild variant="primary" icon="home">
              <Link to="/org/$orgId/home" params={{ orgId: org.id }}>
                {t("empty.openHome")}
              </Link>
            </Button>
            {canGoBack && (
              <Button icon="chevronLeft" onClick={() => router.history.back()}>
                {t("common.back")}
              </Button>
            )}
          </>
        }
      >
        {t("empty.notFoundWorkspaceText")}
      </EmptyState>
    </Main>
  );
}
