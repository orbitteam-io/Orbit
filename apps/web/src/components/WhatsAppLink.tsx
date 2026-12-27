import { useAgents, useLinkWhatsApp, useRemoveSurfaceLink, useWhatsApp, type WhatsAppLink } from "@cyryx-orbit/client";
import { canTalk } from "@cyryx-orbit/client/lib/audience";
import { errorCode, errorText } from "@cyryx-orbit/client/lib/errors";
import { formatPhone } from "@cyryx-orbit/i18n/format";
import { Alert, Button, Dialog, DialogBody, DialogFooter, Field, Input } from "@cyryx-orbit/ui";
import { type FormEvent, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { AgentPickerDialog } from "@/components/agents/AgentPickerDialog";
import { Step } from "@/components/devices/Step";
import { PrefRow } from "@/components/NoticePrefs";
import { useOrg } from "@/components/org-context";
import { SurfaceMark, SurfacePinDialog, useAssistantName } from "@/components/SurfaceLink";
import { useOpenParam } from "@/lib/open-param";
import { useToast } from "@/lib/toast";

const SURFACE = "WhatsApp";
/** WhatsApp's own page on its agents: how to make one and where its key is. */
const HELP_URL = "https://faq.whatsapp.com/1022679690578731";

/**
 * Settings › Notifications › Where they arrive: WhatsApp's own agents (ADR 0281), where the server carries them. None:
 * Connect, which walks through making an agent in WhatsApp and pasting its key. Linked: who WhatsApp says wrote, a
 * line while it waits for the first message or when WhatsApp stopped taking the key, the PIN (ADR 0226) and Unlink.
 * Under it, a chat for each of the person's agents (ADR 0281 addendum of 2026-12-09): one row per agent's chat, and
 * Add an agent, which picks who answers before the same three steps.
 */
export function WhatsAppPrefRow() {
  const { t } = useTranslation();
  const toast = useToast();
  const status = useWhatsApp();
  const remove = useRemoveSurfaceLink();
  const { org } = useOrg();
  const assistant = useAssistantName(org.id) ?? t("rightHand.labelCapitalized");
  const [open, setOpen] = useOpenParam("whatsapp");
  const [pinOpen, setPinOpen] = useOpenParam("whatsappPin");
  const [unlinking, setUnlinking] = useState<WhatsAppLink | null>(null);
  const [picking, setPicking] = useState(false);
  const [forAgent, setForAgent] = useState<{ id: string; name: string } | null>(null);
  const agents = useAgents(org.id, status.data?.on === true).data ?? [];
  if (!status.data?.on) return null;
  const links = status.data.links ?? (status.data.link ? [status.data.link] : []);
  const max = status.data.max ?? 5;
  // The right hand's chat, as before; the agents' chats are their own rows below.
  const link = links.find((l) => !l.agent) ?? null;
  const agentLinks = links.filter((l) => l.agent !== null);
  const linkedAgents = new Set(agentLinks.map((l) => l.agent?.id));
  const choices = agents.filter((a) => !a.former && !a.builtin && canTalk(a) && !linkedAgents.has(a.id));
  const full = links.length >= max;
  const lineOf = (l: WhatsAppLink, name: string) => {
    const sender = [l.display && formatPhone(l.display), l.profileName].filter(Boolean);
    return l.failure === "auth"
      ? t("whatsapp.row.refused")
      : l.waitingFirstMessage
        ? t("whatsapp.row.waiting", { assistant: name })
        : sender.length > 0
          ? sender.join(" · ")
          : undefined;
  };
  const line = link ? lineOf(link, assistant) : undefined;
  const pinLink = links[0] ?? null;

  return (
    <>
      <PrefRow
        id="notice-whatsapp"
        lead={<SurfaceMark name={SURFACE} />}
        label={SURFACE}
        hint={t("whatsapp.row.hint", { assistant })}
        status={line}
        control={
          link && link.failure !== "auth" ? (
            <Button size="sm" icon="block" onClick={() => setUnlinking(link)}>
              {t("surface.row.unlink")}
            </Button>
          ) : (
            <Button size="sm" icon="link" onClick={() => setOpen(1)}>
              {link ? t("whatsapp.row.newKey") : t("whatsapp.row.connect")}
            </Button>
          )
        }
      />
      {agentLinks.map((l) => (
        <PrefRow
          key={l.id}
          id={`notice-whatsapp-${l.id}`}
          lead={<AgentAvatar agentId={l.agent?.id} name={l.agent?.name ?? ""} size="xs" state="idle" />}
          label={l.agent?.name ?? ""}
          status={lineOf(l, l.agent?.name ?? "")}
          control={
            l.failure !== "auth" ? (
              <Button size="sm" icon="block" onClick={() => setUnlinking(l)}>
                {t("surface.row.unlink")}
              </Button>
            ) : (
              <Button size="sm" icon="link" onClick={() => l.agent && setForAgent(l.agent)}>
                {t("whatsapp.row.newKey")}
              </Button>
            )
          }
        />
      ))}
      {(choices.length > 0 || agentLinks.length > 0) && (
        <PrefRow
          id="notice-whatsapp-agents"
          icon="plus"
          label={t("whatsapp.agents.add")}
          hint={t("whatsapp.agents.addHint", { max })}
          status={full ? t("whatsapp.agents.full", { max }) : undefined}
          control={
            <Button size="sm" onClick={() => setPicking(true)} disabled={full || choices.length === 0}>
              {t("whatsapp.agents.choose")}
            </Button>
          }
        />
      )}
      {pinLink && (
        <PrefRow
          id="notice-whatsapp-pin"
          icon="lock"
          label={t("surface.pin.row")}
          hint={t("surface.pin.text", { surface: SURFACE })}
          control={
            <Button size="sm" onClick={() => setPinOpen(1)}>
              {pinLink.pinSet ? t("surface.pin.change") : t("surface.pin.set")}
            </Button>
          }
        />
      )}
      <WhatsAppLinkDialog open={open !== null} onClose={() => setOpen(null)} assistant={assistant} />
      <WhatsAppLinkDialog
        open={forAgent !== null}
        onClose={() => setForAgent(null)}
        assistant={forAgent?.name ?? assistant}
        agentId={forAgent?.id}
      />
      <AgentPickerDialog
        open={picking}
        onClose={() => setPicking(false)}
        agents={choices}
        value={undefined}
        title={t("whatsapp.agents.pickTitle")}
        description={t("whatsapp.agents.pickText")}
        onPick={(id) => {
          const agent = choices.find((a) => a.id === id);
          setPicking(false);
          if (agent) setForAgent({ id: agent.id, name: agent.name });
        }}
      />
      <SurfacePinDialog link={pinOpen !== null ? pinLink : null} surface={SURFACE} onClose={() => setPinOpen(null)} />
      <Dialog
        open={unlinking !== null}
        onOpenChange={(o) => !o && !remove.isPending && setUnlinking(null)}
        title={t("surface.row.unlinkTitle", { surface: SURFACE })}
        description={t("surface.row.unlinkText", { assistant: unlinking?.agent?.name ?? assistant })}
        closeLabel={t("common.close")}
        width={440}
      >
        <DialogFooter>
          <Button onClick={() => setUnlinking(null)} disabled={remove.isPending}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="danger"
            loading={remove.isPending}
            onClick={() =>
              unlinking &&
              remove.mutate(unlinking.id, {
                onSuccess: () => {
                  toast.show(t("surface.row.unlinked", { surface: SURFACE }));
                  setUnlinking(null);
                },
                onError: (e) => toast.show(errorText(t, e), "error"),
              })
            }
          >
            {t("surface.row.unlink")}
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}

/**
 * Connecting WhatsApp in three steps, the way WhatsApp hands its agents to an outside AI: make an agent there, copy its
 * key, paste it here. The key is checked with WhatsApp before anything is saved; the link answers in the workspace
 * these settings are in, as the right hand or as `agentId`, whose name `assistant` then is.
 */
export function WhatsAppLinkDialog({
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
  const { org } = useOrg();
  const link = useLinkWhatsApp();
  const [key, setKey] = useState("");
  const fieldId = useId();
  useEffect(() => {
    if (!open) {
      setKey("");
      link.reset();
    }
  }, [open, link.reset]);
  const done = link.isSuccess;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (link.isPending || !key.trim()) return;
    link.mutate({ orgId: org.id, apiKey: key.trim(), agentId: agentId ?? null });
  };
  const failure = link.isError
    ? errorCode(link.error) === "surface.taken"
      ? t("whatsapp.link.taken")
      : errorText(t, link.error)
    : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && !link.isPending && onClose()}
      title={done ? t("whatsapp.link.doneTitle") : t("surface.link.title", { assistant, surface: SURFACE })}
      closeLabel={t("common.close")}
      width={440}
    >
      {done ? (
        <>
          <DialogBody>
            <p className="surface-link__text">{t("whatsapp.link.doneText", { assistant })}</p>
          </DialogBody>
          <DialogFooter>
            <Button variant="primary" onClick={onClose}>
              {t("surface.link.done")}
            </Button>
          </DialogFooter>
        </>
      ) : (
        <form onSubmit={submit} noValidate>
          <DialogBody className="surface-link">
            <ol className="dv-steps dv-steps--whatsapp">
              <Step state="current" live={false} title={t("whatsapp.link.stepCreate", { assistant })} />
              <Step state="current" live={false} title={t("whatsapp.link.stepKey")} />
              <Step state="current" live={false} title={t("whatsapp.link.stepPaste")} />
            </ol>
            <Field label={t("whatsapp.link.keyLabel")} id={fieldId} error={failure ?? undefined}>
              <Input
                id={fieldId}
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder={t("whatsapp.link.keyPlaceholder")}
                autoComplete="off"
                spellCheck={false}
                invalid={failure !== null}
                autoFocus
              />
            </Field>
            <Alert tone="neutral">{t("whatsapp.link.privacy")}</Alert>
            <a className="ac-link" href={HELP_URL} target="_blank" rel="noopener noreferrer">
              {t("whatsapp.link.help")}
            </a>
          </DialogBody>
          <DialogFooter>
            <Button type="button" onClick={onClose} disabled={link.isPending}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" variant="primary" loading={link.isPending} disabled={!key.trim() || link.isPending}>
              {t("whatsapp.link.connect")}
            </Button>
          </DialogFooter>
        </form>
      )}
    </Dialog>
  );
}
