import { ApiError, type MailAccount, useMailAction } from "@cyryx-orbit/client";
import { relativeTime } from "@cyryx-orbit/client/lib/format";
import { Alert, Button, Dialog, DialogBody, DialogFooter, Locked } from "@cyryx-orbit/ui";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import "./mail-voice.css";

/**
 * "Jeito de escrever" on a connected mailbox (ADR 0284): what the agents writing from it know of how its person
 * writes, learned from their sent mail when they ask, learned again or forgotten here. Only its person opens it.
 */
export function MailVoiceDialog({ account, onClose }: { account: MailAccount | null; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Dialog
      open={account !== null}
      onOpenChange={(o) => !o && onClose()}
      title={t("mail.voice.title")}
      description={t("mail.voice.lead", { address: account?.address ?? "" })}
      closeLabel={t("common.close")}
      width={520}
    >
      {account && <VoiceBody key={account.id} account={account} onClose={onClose} />}
    </Dialog>
  );
}

/** The line on the mailbox's card: learned from how many emails and when, or that it isn't yet. */
export function voiceLine(t: TFunction, locale: string, account: MailAccount) {
  return account.voice
    ? t("mail.voice.learnedLine", {
        count: account.voice.samples,
        when: relativeTime(t, locale, account.voice.learnedAt),
      })
    : t("mail.voice.notYet");
}

function voiceError(t: TFunction, error: unknown) {
  if (!(error instanceof ApiError)) return t("mail.voice.failed");
  if (error.code === "mail.voice_too_few") return t("mail.voice.tooFew");
  if (error.code === "mail.voice_unavailable") return t("mail.voice.unavailable");
  return t("mail.voice.failed");
}

function VoiceBody({ account, onClose }: { account: MailAccount; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { learnVoice, forgetVoice } = useMailAction(org.id);
  const busy = learnVoice.isPending || forgetVoice.isPending;
  const voice = account.voice ?? null;
  const learn = () =>
    learnVoice.mutate(account.id, {
      onSuccess: () => toast.show(t("mail.voice.learned", { address: account.address })),
    });
  const forget = () =>
    forgetVoice.mutate(account.id, {
      onSuccess: () => {
        toast.show(t("mail.voice.forgotten"));
        onClose();
      },
    });
  return (
    <>
      <Locked when={busy}>
        <DialogBody className="mail-voice">
          {voice ? (
            <>
              <ul className="mail-voice__lines">
                {voice.text
                  .split("\n")
                  .map((line) => line.replace(/^-\s*/, "").trim())
                  .filter(Boolean)
                  .map((line, i) => (
                    // The lines are the model's, in order; none repeats.
                    // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list read once
                    <li key={i}>{line}</li>
                  ))}
              </ul>
              <p className="mail-voice__meta">{voiceLine(t, i18n.language, account)}</p>
            </>
          ) : (
            <p className="mail-voice__empty">{t("mail.voice.how")}</p>
          )}
          <p className="mail-voice__note">{t("mail.voice.privacy")}</p>
          {learnVoice.isPending && <p className="mail-voice__meta">{t("mail.voice.reading")}</p>}
          {learnVoice.isError && <Alert>{voiceError(t, learnVoice.error)}</Alert>}
        </DialogBody>
      </Locked>
      <DialogFooter>
        {voice && (
          <Button onClick={forget} disabled={busy} loading={forgetVoice.isPending}>
            {t("mail.voice.forget")}
          </Button>
        )}
        <Button variant="primary" onClick={learn} disabled={busy} loading={learnVoice.isPending}>
          {voice ? t("mail.voice.again") : t("mail.voice.learn")}
        </Button>
      </DialogFooter>
    </>
  );
}
