import { type Agent, type SkillDetail, useDms } from "@cyryx-orbit/client";
import { mayAsk } from "@cyryx-orbit/client/lib/audience";
import { draftKeyOf } from "@cyryx-orbit/client/lib/composer-drafts";
import { peekDraft, setDraftFor } from "@cyryx-orbit/client/lib/drafts";
import {
  Alert,
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  Field,
  Input,
  overLimit,
  Select,
  Textarea,
} from "@cyryx-orbit/ui";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { useOrg } from "@/components/org-context";
import { readComposerDraft } from "@/hooks/useComposerDraft";
import { useTextLimit } from "@/hooks/useTextLimit";
import { publicOrigin } from "@/lib/public-origin";
import { useToast } from "@/lib/toast";

// The workspace's sign-in redirect carries the full href. Only this fixed marker may travel
// with the skill's URL. The recipient's app builds the suggestion in their own language.
const TEST_HASH = "test-skill";

const copy = (language: string) =>
  language.startsWith("pt")
    ? {
        test: "Testar skill",
        with: "Testar com",
        draft: "Rascunho da simulação",
        help: "Revise o pedido na conversa antes de enviar. A simulação é uma instrução ao Orbi e usa as permissões normais da conversa.",
        open: "Abrir rascunho",
        share: "Copiar link do teste",
        shareHint:
          "Quem já tem acesso à skill recebe o modelo padrão. Suas edições e a escolha do Orbi ficam fora do link.",
        manual: "Copie o link manualmente",
        existing: "Já existe um rascunho nessa conversa. Resolva o rascunho anterior ou escolha outro Orbi.",
        pending: "Ver rascunho anterior",
        retry: "Verificar rascunhos novamente",
        prompt: (name: string) =>
          `Simule a skill “${name}” com um exemplo fictício. Descreva os passos, as aprovações necessárias e o resultado esperado. Leia somente a skill. Não abra sites, execute scripts, altere dados ou envie mensagens.`,
      }
    : {
        test: "Test skill",
        with: "Test with",
        draft: "Simulation draft",
        help: "Review the request in chat before sending. This asks the Orbi to simulate the task with the usual chat permissions.",
        open: "Open draft",
        share: "Copy test link",
        shareHint:
          "People with access to this skill get the default template. Your edits and your choice of Orbi stay out of the link.",
        manual: "Copy the link manually",
        existing: "This chat already has a draft. Finish it first or choose another Orbi.",
        pending: "View existing draft",
        retry: "Check drafts again",
        prompt: (name: string) =>
          `Simulate the “${name}” skill with a fictional example. Describe the steps, required approvals and expected result. Read only the skill. Do not open websites, run scripts, change data or send messages.`,
      };

/** Only agents who know the saved skill and answer this person can be chosen. */
export function TrySkill({ skill, agents, disabled }: { skill: SkillDetail; agents: Agent[]; disabled: boolean }) {
  const { i18n } = useTranslation();
  const { org, me } = useOrg();
  const [open, setOpen] = useState(false);
  const hash = useRouterState({ select: (state) => state.location.hash });
  const navigate = useNavigate();
  const choices = agents.filter((a) => skill.agentIds?.includes(a.id) && mayAsk(org, a));
  if (!choices.length || (skill.ownerUserId && skill.ownerUserId !== me.user.id)) return null;
  const shared = !skill.ownerUserId && hash === TEST_HASH;
  const close = () => {
    setOpen(false);
    if (shared) void navigate({ to: ".", hash: "", replace: true });
  };
  return (
    <>
      <Button icon="message" disabled={disabled} onClick={() => setOpen(true)}>
        {copy(i18n.language).test}
      </Button>
      {(open || shared) && !disabled && <TrySkillDialog skill={skill} agents={choices} onClose={close} />}
    </>
  );
}

function TrySkillDialog({ skill, agents, onClose }: { skill: SkillDetail; agents: Agent[]; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const labels = copy(i18n.language);
  const { org, me } = useOrg();
  const navigate = useNavigate();
  const dms = useDms(org.id);
  const [agentId, setAgentId] = useState(agents[0]?.id ?? "");
  const [request, setRequest] = useState(() => labels.prompt(skill.name));
  const limit = useTextLimit(1000);
  const invalid = !request.trim() || overLimit(request, limit);
  const toast = useToast();
  const [manualLink, setManualLink] = useState("");
  const copyLink = async () => {
    const link = `${publicOrigin()}/org/${encodeURIComponent(org.id)}/skills/${encodeURIComponent(skill.id)}#${TEST_HASH}`;
    try {
      await navigator.clipboard.writeText(link);
      setManualLink("");
      toast.show(t("share.copied"), "success");
    } catch {
      setManualLink(link);
    }
  };
  const agent = agents.find((a) => a.id === agentId);
  const channelId = dms.data?.find((dm) => dm.with.type === "agent" && dm.with.id === agentId)?.channelId;
  const key = `agent:${agentId}`;
  // A handoff normally replaces the chat's local draft. Check both stores, also at click time.
  const hasDraft = () => Boolean(peekDraft(key) || (channelId && readComposerDraft(me.user.id, draftKeyOf(channelId))));
  const existing = hasDraft();
  const open = () => {
    if (!agent || !dms.data || (!existing && invalid)) return;
    if (!existing && !hasDraft()) setDraftFor(key, request.trim());
    void navigate({ to: "/org/$orgId/dm/agent/$agentId", params: { orgId: org.id, agentId } });
  };

  return (
    <Dialog
      open
      onOpenChange={(value) => !value && onClose()}
      title={labels.test}
      closeLabel={t("common.close")}
      width={540}
    >
      <DialogBody className="sk-teach">
        <Field label={labels.with}>
          <Select
            value={agentId}
            onValueChange={setAgentId}
            options={agents.map((a) => ({
              value: a.id,
              label: a.name,
              leading: <AgentAvatar agentId={a.id} name={a.name} size="xs" />,
            }))}
          />
        </Field>
        <Field label={labels.draft} id="sk-test-draft" example={labels.help}>
          <Textarea value={request} rows={5} limit={limit} onChange={(e) => setRequest(e.target.value)} />
        </Field>
        {existing && <Alert tone="neutral">{labels.existing}</Alert>}
        {!skill.ownerUserId && (
          <div className="sk-test-share">
            <Button icon="link" onClick={copyLink}>
              {labels.share}
            </Button>
            <small className="muted">{labels.shareHint}</small>
            {manualLink && (
              <Field label={labels.manual} id="sk-test-link">
                <Input readOnly value={manualLink} onFocus={(event) => event.currentTarget.select()} />
              </Field>
            )}
          </div>
        )}
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        {dms.isError ? (
          <Button onClick={() => void dms.refetch()}>{labels.retry}</Button>
        ) : (
          <Button variant="primary" disabled={!agent || !dms.data || (!existing && invalid)} onClick={open}>
            {existing ? labels.pending : labels.open}
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  );
}
