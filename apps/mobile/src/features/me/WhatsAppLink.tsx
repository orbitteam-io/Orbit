import { useAgents, useLinkWhatsApp, useRemoveSurfaceLink, useWhatsApp, type WhatsAppLink } from "@cyryx-orbit/client";
import { canTalk } from "@cyryx-orbit/client/lib/audience";
import { errorCode, errorText } from "@cyryx-orbit/client/lib/errors";
import { rightHandName } from "@cyryx-orbit/client/lib/right-hand";
import { surfaceMarkUrl } from "@cyryx-orbit/client/lib/surface-links";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, TextInput, View } from "react-native";
import { serverUrl } from "@/lib/server";
import { useOrg } from "@/providers/org";
import { Button, GroupedList, GroupedRow, haptics, OPTION_ROW, Sheet, Text, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { openPage } from "../ai/parts";
import { iconUri } from "../connectors/logic";
import { closeAgentPick, openAgentPick } from "../dashboards/agent-pick";
import { confirmAction } from "../settings/parts";
import { AgentFace } from "../shared/Face";
import { useColors } from "../shared/hooks";
import { SurfacePinSheet } from "./SurfaceLink";
import { whatsAppLine } from "./surface";

const SURFACE = "WhatsApp";
/** WhatsApp's own page on its agents: how to make one and where its key is. */
const HELP_URL = "https://faq.whatsapp.com/1022679690578731";

/**
 * Notificações: WhatsApp's own agents (ADR 0281), where the server carries them, as on the web. None: Connect, a
 * sheet that walks through making an agent in WhatsApp and pasting its key. Linked: the line under it, the PIN
 * (ADR 0226) and Unlink. A key WhatsApp stopped taking offers a new one. Under it, a chat for each of the person's
 * agents (ADR 0281 addendum of 2026-12-09): a row per agent's chat, and Add an agent, which pushes the app's agent
 * picker before the same sheet.
 */
export function WhatsAppRow() {
  const { t } = useTranslation();
  const toast = useToast();
  const { orgId } = useOrg();
  const status = useWhatsApp();
  const agents = useAgents(orgId);
  const remove = useRemoveSurfaceLink();
  const [open, setOpen] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const [forAgent, setForAgent] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => () => closeAgentPick(), []);
  if (!status.data?.on) return null;
  const links = status.data.links ?? (status.data.link ? [status.data.link] : []);
  const max = status.data.max ?? 5;
  // The right hand's chat, as before; the agents' chats are their own rows below.
  const link = links.find((l) => !l.agent) ?? null;
  const agentLinks = links.filter((l) => l.agent !== null);
  const linkedAgents = new Set(agentLinks.map((l) => l.agent?.id));
  const choices = (agents.data ?? []).filter((a) => !a.former && !a.builtin && canTalk(a) && !linkedAgents.has(a.id));
  const full = links.length >= max;
  const pinLink = links[0] ?? null;
  const assistant = rightHandName(agents.data) ?? t("rightHand.labelCapitalized");
  const line = whatsAppLine(t, link, assistant);
  const refused = link?.failure === "auth";
  const pickAgent = () => {
    openAgentPick({
      agentId: null,
      apply: (id) => {
        const agent = choices.find((a) => a.id === id);
        if (agent) setForAgent({ id: agent.id, name: agent.name });
      },
      title: t("whatsapp.agents.pickTitle"),
      note: t("whatsapp.agents.pickText"),
      ids: choices.map((a) => a.id),
    });
    router.push("/agent-pick");
  };
  const unlink = (l: WhatsAppLink) =>
    confirmAction({
      title: t("surface.row.unlinkTitle", { surface: SURFACE }),
      text: t("surface.row.unlinkText", { assistant: l.agent?.name ?? assistant }),
      action: t("surface.row.unlink"),
      cancel: t("mobile.common.cancel"),
      onConfirm: () =>
        remove.mutate(l.id, {
          onSuccess: () => haptics.success(),
          onError: (e) => toast({ title: errorText(t, e), icon: "x" }),
        }),
    });
  return (
    <>
      <GroupedList>
        <GroupedRow
          media
          icon="chat"
          mark={iconUri(serverUrl(), surfaceMarkUrl(SURFACE))}
          label={SURFACE}
          labelLines={0}
          {...(line ? { sub: line, subLines: 0, ...(refused ? { subTone: "amber" as const } : {}) } : {})}
          hint={{ name: t("common.about", { label: SURFACE }), text: t("whatsapp.row.hint", { assistant }) }}
          disabled={remove.isPending}
          {...(link && !refused
            ? { remove: { label: t("surface.row.unlink"), onPress: () => unlink(link) } }
            : {
                value: link ? t("whatsapp.row.newKey") : t("whatsapp.row.connect"),
                chevron: true,
                onPress: () => setOpen(true),
              })}
        />
        {agentLinks.map((l) => {
          const name = l.agent?.name ?? "";
          const sub = whatsAppLine(t, l, name);
          const off = l.failure === "auth";
          return (
            <GroupedRow
              key={l.id}
              media
              leading={<AgentFace agentId={l.agent?.id ?? ""} size={OPTION_ROW.face} live={false} />}
              label={name}
              labelLines={0}
              {...(sub ? { sub, subLines: 0, ...(off ? { subTone: "amber" as const } : {}) } : {})}
              disabled={remove.isPending}
              {...(off
                ? { value: t("whatsapp.row.newKey"), chevron: true, onPress: () => l.agent && setForAgent(l.agent) }
                : { remove: { label: t("surface.row.unlink"), onPress: () => unlink(l) } })}
            />
          );
        })}
        {choices.length > 0 || agentLinks.length > 0 ? (
          <GroupedRow
            icon="plus"
            label={t("whatsapp.agents.add")}
            labelLines={0}
            {...(full ? { sub: t("whatsapp.agents.full", { max }), subLines: 0 } : {})}
            hint={{
              name: t("common.about", { label: t("whatsapp.agents.add") }),
              text: t("whatsapp.agents.addHint", { max }),
            }}
            disabled={full || choices.length === 0}
            chevron
            onPress={pickAgent}
          />
        ) : null}
        {pinLink ? (
          <GroupedRow
            icon="lock"
            label={pinLink.pinSet ? t("surface.pin.change") : t("surface.pin.set")}
            chevron
            onPress={() => setPinOpen(true)}
          />
        ) : null}
      </GroupedList>
      <WhatsAppSheet open={open} onClose={() => setOpen(false)} assistant={assistant} />
      <WhatsAppSheet
        open={forAgent !== null}
        onClose={() => setForAgent(null)}
        assistant={forAgent?.name ?? assistant}
        agentId={forAgent?.id}
      />
      <SurfacePinSheet
        open={pinOpen}
        onClose={() => setPinOpen(false)}
        linkId={pinLink?.id ?? null}
        surface={SURFACE}
      />
    </>
  );
}

/**
 * Connecting in three steps, the way WhatsApp hands its agents to an outside AI: make an agent there, copy its key,
 * paste it here. The key is checked with WhatsApp before anything is saved; the link answers in this workspace, as the
 * right hand or as `agentId`, whose name `assistant` then is.
 */
function WhatsAppSheet({
  open,
  onClose,
  assistant,
  agentId,
}: {
  open: boolean;
  onClose: () => void;
  assistant: string;
  agentId?: string;
}) {
  const { t } = useTranslation();
  const c = useColors();
  const { orgId } = useOrg();
  const link = useLinkWhatsApp();
  const [key, setKey] = useState("");
  const failure = link.isError
    ? errorCode(link.error) === "surface.taken"
      ? t("whatsapp.link.taken")
      : errorText(t, link.error)
    : null;
  const submit = () => {
    if (link.isPending || !key.trim()) return;
    link.mutate(
      { orgId, apiKey: key.trim(), agentId: agentId ?? null },
      { onSuccess: () => haptics.success(), onError: () => haptics.warning() },
    );
  };
  const steps = [
    t("whatsapp.link.stepCreate", { assistant }),
    t("whatsapp.link.stepKey"),
    t("whatsapp.link.stepPaste"),
  ];
  return (
    <Sheet
      open={open}
      onClose={() => !link.isPending && onClose()}
      onGone={() => {
        setKey("");
        link.reset();
      }}
    >
      {link.isSuccess ? (
        <View style={styles.col}>
          <Text variant="title">{t("whatsapp.link.doneTitle")}</Text>
          <Text variant="body" tone="muted">
            {t("whatsapp.link.doneText", { assistant })}
          </Text>
          <Button variant="primary" wide label={t("mobile.common.done")} onPress={onClose} />
        </View>
      ) : (
        <View style={styles.col}>
          <Text variant="title">{t("surface.link.title", { assistant, surface: SURFACE })}</Text>
          <View style={styles.steps}>
            {steps.map((step, i) => (
              <View key={step} style={styles.step}>
                <View style={[styles.badge, { backgroundColor: c.sunken }]}>
                  <Text variant="small" style={styles.strong}>
                    {i + 1}
                  </Text>
                </View>
                <Text variant="body" style={styles.stepText}>
                  {step}
                </Text>
              </View>
            ))}
          </View>
          <View style={[styles.field, { backgroundColor: c.sunken, borderColor: failure ? c.danger : c.line }]}>
            <TextInput
              value={key}
              onChangeText={setKey}
              placeholder={t("whatsapp.link.keyPlaceholder")}
              placeholderTextColor={c.faint}
              accessibilityLabel={t("whatsapp.link.keyLabel")}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              spellCheck={false}
              textContentType="none"
              returnKeyType="done"
              onSubmitEditing={submit}
              editable={!link.isPending}
              style={[styles.input, { color: c.ink }]}
            />
          </View>
          {failure ? (
            <Text variant="small" tone="danger" accessibilityLiveRegion="polite">
              {failure}
            </Text>
          ) : null}
          <Text variant="small" tone="muted">
            {t("whatsapp.link.privacy")}
          </Text>
          <Button
            variant="primary"
            wide
            label={t("whatsapp.link.connect")}
            loading={link.isPending}
            disabled={!key.trim() || link.isPending}
            onPress={submit}
          />
          <Button variant="ghost" wide label={t("whatsapp.link.help")} onPress={() => openPage(HELP_URL)} />
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  col: { gap: 16 },
  steps: { gap: 12 },
  step: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  badge: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  stepText: { flex: 1 },
  strong: { fontWeight: "600" },
  field: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14 },
  input: { fontSize: 16, minHeight: 48 },
});
