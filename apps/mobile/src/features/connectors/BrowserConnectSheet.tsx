import {
  type BrowserProfile,
  type ConnectorDef,
  profilesApply,
  useAgents,
  useBrowserProfileMutations,
  useBrowserProfiles,
  useMachines,
} from "@cyryx-orbit/client";
import { profileRefusalLine } from "@cyryx-orbit/client/lib/machines";
import { connectorName } from "@cyryx-orbit/client/lib/scopes";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, GroupedHeader, GroupedList, GroupedRow, Locked, Text, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { AgentFace } from "../shared/Face";
import { useOrgId } from "../shared/hooks";
import { SheetTitle } from "../shared/PromptForm";
import { errorHaptic, successHaptic } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { ConnectorIcon } from "./ConnectorIcon";

/** "X", else "X 2", "X 3": a name no live profile of the workspace has (names are unique, ignoring case). */
function freeName(base: string, profiles: BrowserProfile[]) {
  const taken = new Set(profiles.map((p) => p.name.toLowerCase()));
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base} ${n}`;
    if (!taken.has(name.toLowerCase())) return name.slice(0, 60);
  }
}

/**
 * The web's "Use it in the browser" (ADR 0272): the computer that keeps the login, the agents that may use it and the
 * two notes; then the profile is made for the service, the person takes control and its sign-in page opens in the
 * profile's live view.
 */
export function BrowserConnectSheet({ def }: { def: ConnectorDef }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const sheet = useSheet();
  const toast = useToast();
  const machines = useMachines(orgId);
  const agents = useAgents(orgId);
  const profiles = useBrowserProfiles(orgId);
  const actions = useBrowserProfileMutations(orgId);
  const computers = (machines.data ?? []).filter((m) => profilesApply(m) && m.browserProfiles !== false);
  const [machineId, setMachineId] = useState<string | null>(null);
  const [agentIds, setAgentIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const name = connectorName(t, def);
  const machine = computers.find((m) => m.id === machineId) ?? computers[0] ?? null;
  const toggle = (id: string) => setAgentIds((ids) => (ids.includes(id) ? ids.filter((a) => a !== id) : [...ids, id]));
  const start = async () => {
    if (!machine || !def.browserSignIn || busy) return;
    setBusy(true);
    try {
      const profile = await actions.create.mutateAsync({
        machineId: machine.id,
        name: freeName(name, profiles.data ?? []),
        agentIds,
        connector: def.id,
      });
      await actions.takeover.mutateAsync(profile.id);
      actions.open.mutate({ profileId: profile.id, url: def.browserSignIn });
      successHaptic();
      sheet.close();
      router.push(`/browser-profile/${profile.id}`);
    } catch (err) {
      errorHaptic();
      toast({ title: profileRefusalLine(t, err), icon: "x" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={styles.body}>
      <SheetTitle
        leading={<ConnectorIcon def={def} label={name} size={40} />}
        title={t("connectors.browser.title", { name })}
      />
      {machines.isPending ? null : machine === null ? (
        <Text variant="body" tone="muted">
          {t("connectors.browser.noComputer")}
        </Text>
      ) : (
        <Locked when={busy} style={styles.body}>
          {computers.length > 1 ? (
            <View>
              <GroupedHeader>{t("connectors.browser.computer")}</GroupedHeader>
              <GroupedList>
                {computers.map((m) => (
                  <GroupedRow
                    key={m.id}
                    icon="laptop"
                    label={m.name}
                    checked={m.id === machine.id}
                    onPress={() => setMachineId(m.id)}
                  />
                ))}
              </GroupedList>
            </View>
          ) : null}
          <View>
            <GroupedHeader>{t("browser.profiles.who")}</GroupedHeader>
            <GroupedList>
              {(agents.data ?? []).map((a) => (
                <GroupedRow
                  key={a.id}
                  leading={<AgentFace agentId={a.id} size={24} live={false} />}
                  label={a.name}
                  toggle={agentIds.includes(a.id)}
                  onPress={() => toggle(a.id)}
                />
              ))}
            </GroupedList>
          </View>
          <Text variant="footnote" tone="muted">
            {t("connectors.browser.asks", { name })}
          </Text>
          <Text variant="footnote" tone="muted">
            {t("connectors.browser.rules", { name })}
          </Text>
        </Locked>
      )}
      <Button
        variant="primary"
        wide
        icon="globe"
        label={machine ? t("connectors.browser.signIn", { name }) : t("common.close")}
        loading={busy}
        disabled={busy}
        onPress={() => (machine ? void start() : sheet.close())}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 16 },
});
