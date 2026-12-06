import { type EarlyInvites, useApi } from "@cyryx-orbit/client";
import { errorText } from "@cyryx-orbit/client/lib/errors";
import { Button, Dialog, DialogBody, DialogFooter, Field, GroupHeading, Input } from "@cyryx-orbit/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

const INVITES = ["account", "invites"] as const;
const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

/**
 * "Invite people" (ADR 0078 addendum of 2026-12-01): while sign-up is by invitation, a person sends their own
 * early-access invitations, one address each, from a set number. The count on top, the address and Send, then the
 * ones sent with where each stands. Closed (no workspace of theirs active yet, or sign-up open): one sentence why.
 */
export function InvitesDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const invites = useQuery({ queryKey: INVITES, queryFn: () => api.account.invites(), enabled: open });
  const [value, setValue] = useState("");
  const [said, setSaid] = useState<{ email: string; outcome: "sent" | "already_invited" } | null>(null);
  const send = useMutation({
    mutationFn: (email: string) => api.account.sendInvite(email),
    meta: { silent: true },
    onSuccess: (r, email) => {
      setSaid({ email, outcome: r.outcome });
      setValue("");
      qc.setQueryData<EarlyInvites>(INVITES, (old) => (old ? { ...old, left: r.left } : old));
      void qc.invalidateQueries({ queryKey: INVITES });
    },
  });
  const { reset } = send;
  useEffect(() => {
    if (!open) return;
    setValue("");
    setSaid(null);
    reset();
  }, [open, reset]);

  const data = invites.data;
  const email = value.trim();
  const date = (iso: string) => new Date(iso).toLocaleDateString(i18n.language, { day: "numeric", month: "short" });
  const closedWhy =
    data?.closed === "not_eligible"
      ? t("earlyInvites.notEligible")
      : data?.closed === "open"
        ? t("earlyInvites.signupOpen")
        : data?.closed === "off"
          ? t("earlyInvites.off")
          : null;
  const none = data !== undefined && !closedWhy && data.left === 0;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={t("earlyInvites.title")}
      closeLabel={t("common.close")}
      width={480}
    >
      <form
        style={{ display: "contents" }}
        onSubmit={(e) => {
          e.preventDefault();
          if (isEmail(email) && !send.isPending && !none && !closedWhy) send.mutate(email);
        }}
      >
        <DialogBody>
          {invites.isError ? (
            <p role="alert">{errorText(t, invites.error)}</p>
          ) : !data ? (
            <p className="ac-muted">{t("earlyInvites.loading")}</p>
          ) : closedWhy ? (
            <p>{closedWhy}</p>
          ) : (
            <>
              <p>{t("earlyInvites.left", { left: data.left, quota: data.quota, days: data.days })}</p>
              {!none && (
                <Field
                  label={t("earlyInvites.email")}
                  id="invite-email"
                  error={send.isError ? errorText(t, send.error) : undefined}
                >
                  <Input
                    type="email"
                    autoComplete="off"
                    placeholder={t("earlyInvites.placeholder")}
                    value={value}
                    onChange={(e) => {
                      setValue(e.target.value);
                      setSaid(null);
                      reset();
                    }}
                    autoFocus
                  />
                </Field>
              )}
              {said && (
                <p aria-live="polite">
                  {t(said.outcome === "sent" ? "earlyInvites.sent" : "earlyInvites.alreadyInvited", {
                    email: said.email,
                  })}
                </p>
              )}
            </>
          )}
          {data && data.invites.length > 0 && (
            <section>
              <GroupHeading title={t("earlyInvites.sentTitle")} count={data.invites.length} level={3} />
              <ul className="ac-list">
                {data.invites.map((i) => (
                  <li key={i.id} className="ac-list__row">
                    <span style={{ flex: "1 1 12rem", overflowWrap: "anywhere" }}>{i.email}</span>
                    <span className="ac-muted small">
                      {i.state === "signed_up"
                        ? t("earlyInvites.state.signedUp")
                        : i.state === "expired"
                          ? t("earlyInvites.state.expired")
                          : t("earlyInvites.state.sent", { date: date(i.expiresAt) })}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            {t("common.close")}
          </Button>
          {data && !closedWhy && !none && (
            <Button variant="primary" type="submit" disabled={!isEmail(email)} loading={send.isPending}>
              {t("earlyInvites.send")}
            </Button>
          )}
        </DialogFooter>
      </form>
    </Dialog>
  );
}
