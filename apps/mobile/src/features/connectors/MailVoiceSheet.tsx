import { ApiError, useMailAccounts, useMailAction } from "@cyryx-orbit/client";
import { relativeTime } from "@cyryx-orbit/client/lib/format";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, EmptyState, GroupedFooter, GroupedList, GroupedRow, Text, useToast } from "@/ui";
import { useOrgId } from "../shared/hooks";
import { SheetTitle } from "../shared/PromptForm";
import { errorHaptic, successHaptic } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { Problem } from "./Problem";

/**
 * "Jeito de escrever" on the phone (ADR 0284): how the mailbox's person writes, as the web's dialog says it, learned
 * from their sent mail when they ask, learned again or forgotten here. Only its person opens it.
 */
export function MailVoiceSheet({ accountId }: { accountId: string }) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const sheet = useSheet();
  const toast = useToast();
  const accounts = useMailAccounts(orgId);
  const { learnVoice, forgetVoice } = useMailAction(orgId);
  const account = accounts.data?.find((a) => a.id === accountId);
  if (!account) return <EmptyState size="inline" title={t("common.gone")} />;
  const voice = account.voice ?? null;
  const busy = learnVoice.isPending || forgetVoice.isPending;
  const error = learnVoice.isError
    ? learnVoice.error instanceof ApiError && learnVoice.error.code === "mail.voice_too_few"
      ? t("mail.voice.tooFew")
      : learnVoice.error instanceof ApiError && learnVoice.error.code === "mail.voice_unavailable"
        ? t("mail.voice.unavailable")
        : t("mail.voice.failed")
    : null;
  const learn = () =>
    learnVoice.mutate(account.id, {
      onSuccess: () => {
        successHaptic();
        toast({ title: t("mail.voice.learned", { address: account.address }) });
      },
      onError: errorHaptic,
    });
  const forget = () =>
    forgetVoice.mutate(account.id, {
      onSuccess: () => {
        successHaptic();
        toast({ title: t("mail.voice.forgotten") });
        sheet.back();
      },
    });
  const lines = (voice?.text ?? "")
    .split("\n")
    .map((l) => l.replace(/^-\s*/, "").trim())
    .filter(Boolean);
  return (
    <View style={styles.body}>
      <SheetTitle title={t("mail.voice.title")} subtitle={account.address} />
      {voice ? (
        <View>
          <GroupedList>
            {lines.map((line, i) => (
              // The model's lines, in order, read once.
              // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list
              <GroupedRow key={i} label={line} labelLines={4} />
            ))}
          </GroupedList>
          <GroupedFooter>
            {t("mail.voice.learnedLine", {
              count: voice.samples,
              when: relativeTime(t, i18n.language, voice.learnedAt),
            })}
          </GroupedFooter>
        </View>
      ) : (
        <Text variant="body" tone="muted">
          {t("mail.voice.how")}
        </Text>
      )}
      <Text variant="footnote" tone="muted">
        {learnVoice.isPending ? t("mail.voice.reading") : t("mail.voice.privacy")}
      </Text>
      <Button
        variant="primary"
        wide
        label={voice ? t("mail.voice.again") : t("mail.voice.learn")}
        loading={learnVoice.isPending}
        disabled={busy}
        onPress={learn}
      />
      {voice ? (
        <GroupedList>
          <GroupedRow label={t("mail.voice.forget")} danger disabled={busy} onPress={forget} />
        </GroupedList>
      ) : null}
      {error ? <Problem key={error} text={error} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 20 },
});
