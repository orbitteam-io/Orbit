import type { BrowserProfile, ConnectorDef, Machine } from "@cyryx-orbit/client";
import { profilesApply, useBrowserProfileMutations, useBrowserProfiles, useMachines } from "@cyryx-orbit/client";
import { profileRefusalLine } from "@cyryx-orbit/client/lib/machines";
import { connectorName } from "@cyryx-orbit/client/lib/scopes";
import { Button, Dialog, DialogBody, DialogFooter, Field, Locked, Select, SettingNote } from "@cyryx-orbit/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ConnectorIcon } from "@/components/ConnectorIcon";
import { FlowTitle } from "@/components/FlowTitle";
import { LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import { AgentSwitches } from "../AgentSwitches";
import { ProfileView } from "./BrowserProfiles";

/** The computers that hold browser profiles now: single mode, a runner that speaks them (ADR 0110). */
export const profileComputers = (machines: Machine[] | undefined) =>
  (machines ?? []).filter((m) => profilesApply(m) && m.browserProfiles !== false);

/** "X", else "X 2", "X 3": a name no live profile of the workspace has (names are unique, ignoring case). */
function freeName(base: string, profiles: BrowserProfile[]) {
  const taken = new Set(profiles.map((p) => p.name.toLowerCase()));
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base} ${n}`;
    if (!taken.has(name.toLowerCase())) return name.slice(0, 60);
  }
}

/**
 * A service through the browser (ADR 0272): which computer keeps the login, which agents may use it and one note on
 * the site's own rules; then the profile is made for the service, the person takes control and its sign-in page
 * opens, in the profile's live view, where they sign in as they would by hand.
 */
export function BrowserConnectFlow({ def, onClose }: { def: ConnectorDef; onClose: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const machines = useMachines(org.id);
  const profiles = useBrowserProfiles(org.id);
  const actions = useBrowserProfileMutations(org.id);
  const computers = profileComputers(machines.data);
  const [machineId, setMachineId] = useState<string>("");
  const [agentIds, setAgentIds] = useState<string[]>([]);
  const [made, setMade] = useState<BrowserProfile | null>(null);
  const [busy, setBusy] = useState(false);
  const name = connectorName(t, def);
  const machine = computers.find((m) => m.id === machineId) ?? computers[0] ?? null;
  const shown = made ? (machines.data ?? []).find((m) => m.id === made.machineId) : null;
  if (made && shown) return <ProfileView profile={made} machine={shown} onClose={onClose} />;

  const start = async () => {
    if (!machine || !def.browserSignIn) return;
    setBusy(true);
    try {
      const profile = await actions.create.mutateAsync({
        machineId: machine.id,
        name: freeName(name, profiles.data ?? []),
        agentIds,
        connector: def.id,
      });
      const mine = await actions.takeover.mutateAsync(profile.id);
      // The sign-in page opens while the live view starts: the person lands on it.
      actions.open.mutate({ profileId: profile.id, url: def.browserSignIn });
      setMade(mine);
    } catch (err) {
      toast.show(profileRefusalLine(t, err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={
        <FlowTitle tile={<ConnectorIcon def={def} label={name} size="lg" />}>
          {t("connectors.browser.title", { name })}
        </FlowTitle>
      }
      closeLabel={t("common.close")}
      width={560}
    >
      {machines.isPending ? (
        <DialogBody>
          <LoadingList count={2} avatar={false} />
        </DialogBody>
      ) : machine === null ? (
        <>
          <DialogBody>
            <SettingNote icon="alert">{t("connectors.browser.noComputer")}</SettingNote>
          </DialogBody>
          <DialogFooter>
            <Button type="button" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Link
              to="/org/$orgId/settings/$section"
              params={{ orgId: org.id, section: "computers" }}
              className="ac-btn ac-btn--primary"
              onClick={onClose}
            >
              {t("connectors.browser.addComputer")}
            </Link>
          </DialogFooter>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          <Locked when={busy}>
            <DialogBody>
              {computers.length > 1 && (
                <Field label={t("connectors.browser.computer")}>
                  <Select
                    value={machine.id}
                    onValueChange={setMachineId}
                    options={computers.map((m) => ({ value: m.id, label: m.name }))}
                  />
                </Field>
              )}
              <div className="ac-field">
                <span className="ac-field__label">{t("browser.profiles.who")}</span>
                <AgentSwitches value={agentIds} onChange={setAgentIds} />
              </div>
              <SettingNote icon="shield">{t("connectors.browser.asks", { name })}</SettingNote>
              <SettingNote icon="alert">{t("connectors.browser.rules", { name })}</SettingNote>
            </DialogBody>
          </Locked>
          <DialogFooter>
            <Button type="button" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" variant="primary" icon="globe" loading={busy} disabled={busy}>
              {t("connectors.browser.signIn", { name })}
            </Button>
          </DialogFooter>
        </form>
      )}
    </Dialog>
  );
}
