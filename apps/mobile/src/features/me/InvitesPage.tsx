import { type EarlyInvites, useApi } from "@cyryx-orbit/client";
import { errorText } from "@cyryx-orbit/client/lib/errors";
import { isEmail } from "@cyryx-orbit/client/lib/text";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, TextInput } from "react-native";
import { fieldText, GroupedField, GroupedFooter, GroupedHeader, GroupedList, GroupedRow, Text } from "@/ui";
import { useColors } from "../shared/hooks";
import { Page } from "./parts";

const INVITES = ["account", "invites"] as const;

/**
 * Convidar pessoas (ADR 0078 addendum of 2026-12-01), pushed from Você: how many are left, the address and Send in
 * the bar, then the ones sent with where each stands. Closed (no workspace of theirs active yet, or sign-up open): one
 * sentence why, as the web's dialog says it.
 */
export function InvitesPage() {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const c = useColors();
  const invites = useQuery({ queryKey: INVITES, queryFn: () => api.account.invites() });
  const [value, setValue] = useState("");
  const [sending, setSending] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const data: EarlyInvites | undefined = invites.data;
  const email = value.trim();
  const closedWhy =
    data?.closed === "not_eligible"
      ? t("earlyInvites.notEligible")
      : data?.closed === "open"
        ? t("earlyInvites.signupOpen")
        : data?.closed === "off"
          ? t("earlyInvites.off")
          : null;
  const canSend = data !== undefined && !closedWhy && data.left > 0;
  const date = (iso: string) => new Date(iso).toLocaleDateString(i18n.language, { day: "numeric", month: "short" });
  const send = async () => {
    if (sending || !isEmail(email)) return;
    setSending(true);
    setError(null);
    setSaid(null);
    try {
      const r = await api.account.sendInvite(email);
      setSaid(t(r.outcome === "sent" ? "earlyInvites.sent" : "earlyInvites.alreadyInvited", { email }));
      setValue("");
      await qc.invalidateQueries({ queryKey: INVITES });
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setSending(false);
    }
  };
  return (
    <Page
      title={t("earlyInvites.title")}
      {...(canSend
        ? {
            action: { label: t("earlyInvites.send"), disabled: sending || !isEmail(email), onPress: () => void send() },
          }
        : {})}
      locked={sending}
      onRefresh={() => invites.refetch()}
    >
      {invites.isError ? (
        <Text variant="callout" style={styles.line}>
          {errorText(t, invites.error)}
        </Text>
      ) : !data ? (
        <Text variant="callout" tone="faint" style={styles.line}>
          {t("earlyInvites.loading")}
        </Text>
      ) : closedWhy ? (
        <Text variant="callout" style={styles.line}>
          {closedWhy}
        </Text>
      ) : (
        <GroupedList>
          {canSend ? (
            <GroupedField label={t("earlyInvites.email")}>
              <TextInput
                value={value}
                onChangeText={(v) => {
                  setValue(v);
                  setError(null);
                  setSaid(null);
                }}
                placeholder={t("earlyInvites.placeholder")}
                placeholderTextColor={c.faint}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                keyboardType="email-address"
                textContentType="emailAddress"
                returnKeyType="send"
                onSubmitEditing={() => void send()}
                accessibilityLabel={t("earlyInvites.email")}
                style={[fieldText("callout"), styles.input, { color: c.ink }]}
              />
            </GroupedField>
          ) : null}
          <GroupedFooter>
            {error ?? said ?? t("earlyInvites.left", { left: data.left, quota: data.quota, days: data.days })}
          </GroupedFooter>
        </GroupedList>
      )}
      {data && data.invites.length > 0 ? (
        <GroupedList>
          <GroupedHeader>{t("earlyInvites.sentTitle")}</GroupedHeader>
          {data.invites.map((i) => (
            <GroupedRow
              key={i.id}
              label={i.email}
              sub={
                i.state === "signed_up"
                  ? t("earlyInvites.state.signedUp")
                  : i.state === "expired"
                    ? t("earlyInvites.state.expired")
                    : t("earlyInvites.state.sent", { date: date(i.expiresAt) })
              }
            />
          ))}
        </GroupedList>
      ) : null}
    </Page>
  );
}

const styles = StyleSheet.create({
  input: { flex: 1, paddingVertical: 12, paddingHorizontal: 0 },
  line: { paddingTop: 8, paddingHorizontal: 16 },
});
