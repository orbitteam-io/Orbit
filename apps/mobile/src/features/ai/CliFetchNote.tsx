import { useMachines, useRetryCliFetch } from "@cyryx-orbit/client";
import { cliFetchLine, shownFetch, withFetchStarted } from "@cyryx-orbit/client/lib/cli-fetch";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { Button, Text } from "@/ui";
import { Meter } from "../settings/parts";
import { Note } from "./parts";

/**
 * A coding CLI its computer fetches by itself (ADR 0228 §6), in the agent's AI screen and Contas de IA, as the web
 * says it: "Preparando o Claude Code no MacBook… 45%" with the meter while it comes, and why it failed with "Tentar
 * de novo", which asks the computer to fetch it again now. Nothing once it is ready.
 */
export function CliFetchNote({
  machineId,
  cli,
  started = false,
  computer,
}: {
  machineId: string;
  cli: string | undefined;
  /** The download is already asked for (the workspace's own computer): shown as starting before its first frame. */
  started?: boolean;
  /** How the line names the computer, inside a sentence; its own name when none. */
  computer?: string;
}) {
  const { t } = useTranslation();
  const { orgId } = useOrg();
  const row = useMachines(orgId).data?.find((m) => m.id === machineId);
  const machine = row && started ? withFetchStarted(row, cli) : row;
  const retry = useRetryCliFetch(orgId);
  const shown = machine && cli ? shownFetch(machine, cli) : undefined;
  const line = machine && shown ? cliFetchLine(t, machine.cliFetch?.[shown], shown, computer ?? machine.name) : null;
  if (!machine || !shown || !line) return null;
  if (!line.failed) {
    return (
      <View style={styles.block}>
        <Note icon="clock" inset live>
          {line.text}
        </Note>
        {line.percent !== null ? (
          <View style={styles.bar}>
            <Meter value={line.percent} max={100} label={line.text} />
          </View>
        ) : null}
        {line.why ? (
          <Text variant="small" tone="muted" style={styles.why}>
            {line.why}
          </Text>
        ) : null}
      </View>
    );
  }
  return (
    <View style={styles.block}>
      <Note icon="x" inset live>
        {line.text}
      </Note>
      <View style={styles.action}>
        <Button
          variant="secondary"
          size="sm"
          label={t("common.retry")}
          disabled={retry.isPending || !machine.online}
          loading={retry.isPending}
          onPress={() => retry.mutate({ machineId: machine.id, cli: shown })}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: 8 },
  bar: { paddingHorizontal: 16 },
  why: { paddingHorizontal: 16 },
  action: { paddingHorizontal: 16, alignItems: "flex-start" },
});
