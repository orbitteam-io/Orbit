import type { MachineAccountKind } from "@cyryx-orbit/client";
import { Button } from "@cyryx-orbit/ui";
import { useTranslation } from "react-i18next";
import { AuthShell } from "@/components/AuthLayout";
import { OrbitHost } from "@/components/launch/OrbitHost";

/**
 * The sign-in's tab while the computer looks up the provider's page: the opener sends it there (`sendSignInTab`), or
 * closes it and says why in the dialog. Fechar is the way out if the opener never does.
 */
export function ConnectingPage({ kind }: { kind?: MachineAccountKind }) {
  const { t } = useTranslation();
  return (
    <AuthShell>
      <div className="auth__form">
        <header className="auth__ask">
          <OrbitHost name="Orbit" size="lg" state="writing" />
          <div className="auth__bubble" aria-live="polite">
            <h1 className="auth__title">
              {kind ? t("connectAi.popup.title", { name: t(`aiAccounts.connect.${kind}`) }) : t("connectAi.popup.any")}
            </h1>
            <p className="auth__lead">{t("connectAi.popup.text")}</p>
          </div>
        </header>
        <Button onClick={() => window.close()}>{t("common.close")}</Button>
      </div>
    </AuthShell>
  );
}
