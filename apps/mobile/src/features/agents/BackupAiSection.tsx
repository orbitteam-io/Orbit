import { type Agent, useCredentials, useModels, usePlatformKey, useUpdateAgent } from "@cyryx-orbit/client";
import { managesAgent } from "@cyryx-orbit/client/lib/audience";
import { can } from "@cyryx-orbit/client/lib/permissions";
import { modelChoices, providerLabel } from "@cyryx-orbit/client/lib/providers";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { GroupedFooter, GroupedHeader, GroupedList, GroupedRow, ProviderLogo } from "@/ui";
import { useFailed } from "../routines/hooks";
import { useOrgId, useOwnsAgent } from "../shared/hooks";
import { type PickOption, pickOne } from "../shared/PickerSheet";

/** The picker's key for "no backup" (the API takes `backupModel: null`). */
const NONE = "__none__";

/**
 * The web's IA reserva (ADR 0279) on the phone: one model that answers when the agent's own AI can't, instead of the
 * run waiting. Picked from the app's picker, saved at once by its owner or who manages it, as its model is; everyone
 * else reads it. It thinks on the workspace's key for that model.
 */
export function BackupAiSection({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const orgId = useOrgId();
  const failed = useFailed();
  const owns = useOwnsAgent();
  const update = useUpdateAgent(orgId, agent.id);
  const models = useModels();
  const credentials = useCredentials(orgId, Boolean(org && can(org, "manage_credentials")));
  const platform = usePlatformKey(orgId);
  const editable = managesAgent(agent) || owns(agent);
  const pending = update.isPending ? update.variables?.backupModel : undefined;
  const current = (pending !== undefined ? pending : agent.backupModel) ?? null;
  const choices = modelChoices(models.data?.models ?? [], credentials.data ?? [], platform.data ?? false);
  const options: PickOption[] = [
    { key: NONE, label: t("backupAi.none"), sub: t("backupAi.noneHint"), leading: { kind: "icon", name: "clock" } },
    ...choices.flatMap(([group, list]) =>
      list.map(({ model, available }, i) => ({
        key: model.id,
        label: model.label,
        leading: { kind: "node" as const, node: <ProviderLogo id={model.provider} size="sm" /> },
        disabled: !available,
        keywords: `${providerLabel(model.provider)} ${model.id}`,
        ...(i === 0 ? { section: model.endpoint?.name ?? providerLabel(group) } : {}),
      })),
    ),
  ];
  const label = current
    ? (choices.flatMap(([, list]) => list).find((c) => c.model.id === current)?.model.label ?? current)
    : t("backupAi.none");
  const pick = () =>
    void pickOne({ title: t("backupAi.model"), value: current ?? NONE, options, search: true }).then((key) => {
      if (key === null) return;
      const backupModel = key === NONE ? null : key;
      if (backupModel === current) return;
      update.mutate({ backupModel, backupCredentialId: null }, { onError: failed });
    });
  return (
    <>
      <GroupedHeader>{t("backupAi.title")}</GroupedHeader>
      <GroupedList>
        <GroupedRow
          icon="swap"
          label={t("backupAi.model")}
          hint={{ name: t("common.about", { label: t("backupAi.model") }), text: t("backupAi.modelHelp") }}
          value={label}
          menu={editable}
          disabled={!editable}
          onPress={pick}
        />
      </GroupedList>
      <GroupedFooter>{t("backupAi.subtitle")}</GroupedFooter>
    </>
  );
}
