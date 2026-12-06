import { useCredentials, useModels, usePlatformKey, useUpdateAgent } from "@cyryx-orbit/client";
import { ownsAgentAs } from "@cyryx-orbit/client/lib/agent-owner";
import { managesAgent } from "@cyryx-orbit/client/lib/audience";
import { can } from "@cyryx-orbit/client/lib/permissions";
import { AUTO, modelChoices } from "@cyryx-orbit/client/lib/providers";
import { Card, Icon, SettingRow } from "@cyryx-orbit/ui";
import { useTranslation } from "react-i18next";
import { ModelSelect, modelOptions } from "@/components/AgentFields";
import { useOrg } from "@/components/org-context";
import { useMyRoleIds } from "@/hooks/useMyRoleIds";
import { useToast } from "@/lib/toast";
import { CardHead, useAgentEdit } from "./context";

/** The select's value for "no backup" (the API takes `backupModel: null`). */
const NONE = "__none__";

/**
 * Configurações → IA reserva (ADR 0279): one model that answers when the agent's own AI can't (its provider down, its
 * plan at its limit, its computer away), instead of the run waiting. Saved at once, outside the page's save bar, by its
 * owner or who manages it, as its model is; everyone else reads it. It thinks on the workspace's key for that model.
 */
export function BackupAiCard() {
  const { t, i18n } = useTranslation();
  const { org, me } = useOrg();
  const { agent } = useAgentEdit();
  const myRoleIds = useMyRoleIds();
  const update = useUpdateAgent(org.id, agent.id);
  const models = useModels();
  const credentials = useCredentials(org.id, can(org, "manage_credentials"));
  const platform = usePlatformKey(org.id);
  const toast = useToast();
  const editable = managesAgent(agent) || ownsAgentAs(agent, me.user.id, myRoleIds);
  const pending = update.isPending ? update.variables?.backupModel : undefined;
  const value = (pending !== undefined ? pending : agent.backupModel) ?? NONE;
  const list = modelOptions(
    t,
    i18n.language,
    modelChoices(models.data?.models ?? [], credentials.data ?? [], platform.data ?? false),
  ).filter((o) => o.value !== AUTO);
  const known = value === NONE || list.some((o) => o.value === value);
  const save = (next: string) => {
    if (!editable) return;
    const backupModel = next === NONE ? null : next;
    if (backupModel === (agent.backupModel ?? null)) return;
    update.mutate(
      { backupModel, backupCredentialId: null },
      { onError: () => toast.show(t("backupAi.failed"), "error") },
    );
  };
  return (
    <Card as="section" className="agp-card" aria-labelledby="agp-backup-ai">
      <CardHead id="agp-backup-ai" icon="swap" title={t("backupAi.title")} subtitle={t("backupAi.subtitle")} />
      <SettingRow
        title={t("backupAi.model")}
        hint={{ name: t("common.about", { label: t("backupAi.model") }), text: t("backupAi.modelHelp") }}
      >
        <ModelSelect
          aria-label={t("backupAi.model")}
          value={value}
          disabled={!editable}
          onChange={save}
          options={[
            {
              value: NONE,
              label: t("backupAi.none"),
              description: t("backupAi.noneHint"),
              leading: (
                <span className="newag__ib">
                  <Icon name="clock" size={16} />
                </span>
              ),
            },
            ...(known ? [] : [{ value, label: value }]),
            ...list,
          ]}
        />
      </SettingRow>
    </Card>
  );
}
