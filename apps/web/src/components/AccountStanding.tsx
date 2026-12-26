import { useAuthConfig, useClosingMe, useRestoreAccount } from "@cyryx-orbit/client";
import { accountDeletingText } from "@cyryx-orbit/client/lib/deletion";
import { errorText, sessionEnded } from "@cyryx-orbit/client/lib/errors";
import { Button, InfoHint } from "@cyryx-orbit/ui";
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AuthShell } from "@/components/AuthLayout";
import { OrbitHost } from "@/components/launch/OrbitHost";
import { useSignOut } from "@/hooks/useSignOut";
import { useToast } from "@/lib/toast";

/**
 * A screen in place of the app, in the sign-in's look: the host says what's going on (`title`, `lead`, and `hint`
 * behind an ⓘ), then the screen's buttons at the column's width, and `foot` apart under them. Signed in: no language
 * to pick there.
 */
export function ClosedScreen({
  title,
  lead,
  hint,
  foot,
  children,
}: {
  title: string;
  lead: string;
  hint?: ReactNode;
  foot?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <AuthShell languages={false}>
      <div className="auth__form">
        <header className="auth__ask">
          <OrbitHost name="Orbit" size="lg" />
          <div className="auth__bubble">
            <h1 className="auth__title">{title}</h1>
            <p className="auth__lead">
              {hint ? (
                <span className="ac-hintline">
                  <span>{lead}</span>
                  <InfoHint name={t("common.about", { label: title })}>{hint}</InfoHint>
                </span>
              ) : (
                lead
              )}
            </p>
          </div>
        </header>
        {children}
        {foot}
      </div>
    </AuthShell>
  );
}

/**
 * The account was deleted and waits for its date: this screen in place of the whole app (`__root.tsx`), since no
 * workspace answers it. When it goes (what happens until then behind its ⓘ), Restaurar, and Sair. Past the date only
 * the wait is left.
 */
export function AccountDeletingScreen({ dueAt }: { dueAt: string | null }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  const restore = useRestoreAccount();
  const leave = useSignOut();
  const billing = Boolean(useAuthConfig().data?.billingUrl);
  useClosingMe();
  const due = !!dueAt && Date.parse(dueAt) > Date.now();
  return (
    <ClosedScreen
      title={t("accountDeleting.title")}
      lead={accountDeletingText(t, i18n.language, dueAt)}
      hint={
        due ? [t("accountDeleting.what"), billing && t("accountDeleting.plans")].filter(Boolean).join(" ") : undefined
      }
    >
      {due && (
        <Button
          variant="primary"
          size="lg"
          block
          loading={restore.isPending}
          disabled={restore.isPending || leave.pending}
          onClick={() =>
            restore.mutate(undefined, {
              onSuccess: async () => {
                toast.show(t("accountDeleting.restored"));
                await navigate({ to: "/" });
              },
              onError: (error) => {
                if (!sessionEnded(error)) return toast.show(errorText(t, error), "error");
                // Deleting the account ended its sessions, and this screen can outlast the one it was drawn with.
                // The app takes an ended session to the sign-in and says why, except at the sign-in's own address,
                // where it does nothing: there the screen yields (`useRestoreAccount`) and these words say why.
                toast.show(t("common.signedOut"));
              },
            })
          }
        >
          {t("accountDeleting.restore")}
        </Button>
      )}
      <SignOutButton leave={leave} disabled={restore.isPending} />
    </ClosedScreen>
  );
}

/** Sair, from a screen in place of the app: out of the account, to the sign-in. Working while it runs. */
export function SignOutButton({ leave, disabled }: { leave: ReturnType<typeof useSignOut>; disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <Button size="lg" block loading={leave.pending} disabled={disabled} onClick={() => void leave.signOut()}>
      {t("auth.signOut")}
    </Button>
  );
}
