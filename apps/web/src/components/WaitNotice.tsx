import { SlowLoadNotice } from "@cyryx-orbit/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

/**
 * The app's one line for a wait that lasts (the kit's `SlowLoadNotice`): what loads past a few seconds says it is still
 * loading, and past that offers Try again, which asks again for every read on screen that has nothing yet.
 */
export function WaitNotice() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  return (
    <SlowLoadNotice
      slow={t("common.slowLoad")}
      stuck={t("common.stuckLoad")}
      retryLabel={t("common.retry")}
      onRetry={() => void qc.refetchQueries({ type: "active", predicate: (q) => q.state.data === undefined })}
    />
  );
}
