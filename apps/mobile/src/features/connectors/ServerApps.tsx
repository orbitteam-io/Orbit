import {
  type ConnectorDef,
  type ServerAppRow,
  useRemoveServerApp,
  useSaveServerApp,
  useServerApps,
} from "@cyryx-orbit/client";
import { knownErrorText } from "@cyryx-orbit/client/lib/errors";
import {
  publicUrlOf,
  SERVER_APP_GUIDES,
  type ServerAppGuide,
  serverAppAddress,
  serverAppReady,
} from "@cyryx-orbit/client/lib/server-apps";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, TextInput, View } from "react-native";
import {
  Button,
  fieldText,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Locked,
  Text,
  useToast,
  weights,
} from "@/ui";
import { chooseAction, confirmAction } from "../settings/parts";
import { useColors } from "../shared/hooks";
import { SheetTitle } from "../shared/PromptForm";
import { copyText, errorHaptic, successHaptic } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { ConnectorIcon } from "./ConnectorIcon";
import { Problem } from "./Problem";

/**
 * The guide for one service, as on the web (ADR 0271): the vendor's page for a new app in the phone's browser, the
 * callback address to copy, then the values the vendor hands back.
 */
function TurnOnSheet({
  row,
  guide,
  def,
  redirectUri,
}: {
  row: ServerAppRow;
  guide: ServerAppGuide;
  def: ConnectorDef | null;
  redirectUri: string;
}) {
  const { t } = useTranslation();
  const c = useColors();
  const sheet = useSheet();
  const toast = useToast();
  const save = useSaveServerApp();
  const [draft, setDraft] = useState({ clientId: "", clientSecret: "", configId: "" });
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof draft) => (value: string) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setError(null);
  };
  const ready = serverAppReady(guide, draft);
  const name = guide.name;
  const submit = () => {
    if (!ready || save.isPending) return;
    save.mutate(
      {
        id: row.id,
        app: {
          clientId: draft.clientId.trim(),
          clientSecret: draft.clientSecret.trim(),
          ...(guide.configId ? { configId: draft.configId.trim() } : {}),
        },
      },
      {
        onSuccess: () => {
          successHaptic();
          sheet.close();
        },
        onError: (e) => {
          errorHaptic();
          setError(knownErrorText(t, e) ?? t("mobile.connectors.failed"));
        },
      },
    );
  };
  const field = [styles.field, { backgroundColor: c.raised, color: c.ink, borderColor: c.line }];
  const input = (key: keyof typeof draft, label: string, secret = false) => (
    <View style={styles.box}>
      <Text variant="footnote" tone="faint">
        {label}
      </Text>
      <TextInput
        value={draft[key]}
        onChangeText={set(key)}
        secureTextEntry={secret}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel={label}
        style={field}
      />
    </View>
  );
  const step = (n: number, title: string) => (
    <Text variant="body" style={styles.step}>
      {`${n}. ${title}`}
    </Text>
  );
  return (
    <View style={styles.body}>
      <SheetTitle
        leading={<ConnectorIcon def={def} label={name} size={40} />}
        title={t(row.source ? "settings.serverApps.dialog.replace" : "settings.serverApps.dialog.title", { name })}
      />
      <View style={styles.box}>
        {step(1, t(guide.keyed ? "settings.serverApps.step.key" : "settings.serverApps.step.create", { name }))}
        <Text variant="footnote" tone="muted">
          {t(`settings.serverApps.hint.${guide.hint}`)}
        </Text>
        <Button
          variant={ready ? "secondary" : "primary"}
          label={t("settings.serverApps.step.open", { name })}
          onPress={() =>
            void WebBrowser.openBrowserAsync(guide.url({ publicUrl: publicUrlOf(redirectUri), redirectUri }))
          }
        />
      </View>
      <View style={styles.box}>
        {step(2, t(guide.keyed ? "settings.serverApps.step.webhook" : "settings.serverApps.step.callback"))}
        <View style={styles.row}>
          <Text variant="footnote" selectable style={styles.grow}>
            {serverAppAddress(guide, redirectUri)}
          </Text>
          <Button
            variant="secondary"
            size="sm"
            label={t("common.copy")}
            onPress={() =>
              void copyText(serverAppAddress(guide, redirectUri)).then(
                (ok) => ok && toast({ title: t("connectFlow.ownClient.copied") }),
              )
            }
          />
        </View>
      </View>
      <Locked when={save.isPending} style={styles.box}>
        {step(3, t("settings.serverApps.step.paste"))}
        {input("clientId", guide.idLabel, Boolean(guide.keyed))}
        {input(
          "clientSecret",
          guide.keyed ? t("settings.serverApps.field.optional", { label: guide.secretLabel }) : guide.secretLabel,
          true,
        )}
        {guide.configId ? input("configId", t("settings.serverApps.field.configId")) : null}
        <Text variant="footnote" tone="faint">
          {t("settings.serverApps.sealed")}
        </Text>
      </Locked>
      <Button
        variant="primary"
        wide
        label={t("settings.serverApps.turnOn")}
        disabled={!ready}
        loading={save.isPending}
        onPress={submit}
      />
      {error ? <Problem key={error} text={error} /> : null}
    </View>
  );
}

/**
 * Connectors, for the owner of a server that isn't Orbit's own (the API answers nothing to everyone else): the
 * services whose sign-in takes an app of this server's, each On or Off. A row opens its guide, and one turned on
 * here offers to replace it or turn it off.
 */
export function ServerAppsGroup({ defs }: { defs: readonly ConnectorDef[] }) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const view = useServerApps().data;
  const remove = useRemoveServerApp();
  if (!view) return null;
  const guideOf = (row: ServerAppRow) => SERVER_APP_GUIDES[row.id];
  const defOf = (id: string) => defs.find((d) => d.id === id) ?? null;
  const turnOn = (row: ServerAppRow, guide: ServerAppGuide) =>
    sheet.open(<TurnOnSheet row={row} guide={guide} def={defOf(row.id)} redirectUri={view.redirectUri} />);
  const press = (row: ServerAppRow, guide: ServerAppGuide) => {
    if (row.source === null) return turnOn(row, guide);
    chooseAction(
      guide.name,
      [
        { label: t("settings.serverApps.replace"), onPress: () => turnOn(row, guide) },
        {
          label: t("settings.serverApps.turnOff"),
          destructive: true,
          onPress: () =>
            confirmAction({
              title: t("settings.serverApps.remove.title", { name: guide.name }),
              text: t("settings.serverApps.remove.text"),
              action: t("settings.serverApps.turnOff"),
              cancel: t("common.cancel"),
              onConfirm: () => remove.mutate(row.id, { onError: () => errorHaptic() }),
            }),
        },
      ],
      t("common.cancel"),
    );
  };
  return (
    <View style={styles.group}>
      <GroupedHeader>{t("settings.serverApps.title")}</GroupedHeader>
      <GroupedList>
        {view.apps.map((row) => {
          const guide = guideOf(row);
          if (!guide) return null;
          const on = row.source !== null;
          return (
            <GroupedRow
              key={row.id}
              leading={<ConnectorIcon def={defOf(row.id)} label={guide.name} size={32} />}
              label={guide.name}
              {...(row.source === "env"
                ? { sub: t("settings.serverApps.env") }
                : row.source === "settings" && row.hint
                  ? {
                      sub: t(guide.keyed ? "settings.serverApps.keyEndsIn" : "settings.serverApps.endsIn", {
                        hint: row.hint,
                      }),
                    }
                  : guide.keyed
                    ? { sub: t("settings.serverApps.carries") }
                    : {})}
              value={t(on ? "settings.serverApps.state.on" : "settings.serverApps.state.off")}
              more={row.source === "settings"}
              chevron={row.source === null}
              onPress={row.source === "env" ? undefined : () => press(row, guide)}
            />
          );
        })}
      </GroupedList>
      <GroupedFooter>{t(view.readable ? "settings.serverApps.lead" : "settings.serverApps.unreadable")}</GroupedFooter>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { paddingHorizontal: 16, paddingTop: 8 },
  body: { gap: 16 },
  box: { gap: 8 },
  step: { fontWeight: weights.semibold },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  grow: { flex: 1, minWidth: 0 },
  field: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 10,
    ...fieldText("body"),
  },
});
