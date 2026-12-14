import { newClientId, useAiStatus, useNotifications, useSendDm } from "@cyryx-orbit/client";
import { canTalk, listsAgent } from "@cyryx-orbit/client/lib/audience";
import { allItems } from "@cyryx-orbit/client/lib/notifications";
import { makesAgents } from "@cyryx-orbit/client/lib/permissions";
import { isRightHand } from "@cyryx-orbit/client/lib/right-hand";
import { Button, Dialog, DialogBody, DialogFooter, Icon } from "@cyryx-orbit/ui";
import { useNavigate } from "@tanstack/react-router";
import { type RefObject, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useDirectory } from "@/hooks/useDirectory";
import { useNow } from "@/hooks/useNow";
import { useFirstDelivery } from "@/lib/first-delivery";
import { openQuestions } from "@/lib/workspace-ux";
import { AgentAvatar } from "./AgentAvatar";
import { useConnectAi, useMayConnectAi } from "./connect-ai-context";
import { useNewAgent } from "./new-agent/new-agent-context";
import { useOrg } from "./org-context";

type Draft = { agentId: string; text: string };
export function WorkspaceTask({
  close,
  tour,
  draft,
  setDraft,
  last,
}: {
  close: () => void;
  tour: () => void;
  draft: Draft;
  setDraft: (next: Draft) => void;
  last: RefObject<{ agentId: string; body: string; clientId: string } | null>;
}) {
  const { t, i18n } = useTranslation();
  const pt = i18n.language.startsWith("pt");
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const eligible = dir.agents.filter((a) => canTalk(a) && listsAgent(org, a));
  const lead = eligible.find(isRightHand) ?? eligible[0];
  const { agentId: picked, text } = draft;
  const agent = picked ? eligible.find((a) => a.id === picked) : lead;
  const ai = useAiStatus(org.id);
  const mode = ai.data?.agents.find((a) => a.agentId === agent?.id)?.state;
  const connect = useConnectAi();
  const mayConnect = useMayConnectAi();
  const create = useNewAgent();
  const delivery = useFirstDelivery();
  const feed = useNotifications(org.id, "waiting");
  const now = useNow(10000);
  const open = openQuestions(allItems(feed.data), now);
  const question = (agent && open.get(agent.id)) || (delivery && open.get(delivery.agent.id));
  const resume = question
    ? eligible.find((a) => open.get(a.id)?.id === question.id)
    : eligible.find((a) => a.id === delivery?.agent.id);
  const nav = useNavigate();
  const chat = (id: string) => {
    close();
    void nav({ to: "/org/$orgId/dm/agent/$agentId", params: { orgId: org.id, agentId: id } });
  };
  const send = useSendDm(org.id);

  const submitting = useRef(false);

  const body = text.trim();
  const canSend = !!agent && !!body && mode !== "no_ai" && !send.isPending;
  const input = useRef<HTMLTextAreaElement>(null);
  const submit = () => {
    if (!canSend || submitting.current || !agent) return;
    submitting.current = true;
    const agentId = agent.id;
    if (!last.current || last.current.body !== body || last.current.agentId !== agentId)
      last.current = { agentId, body, clientId: newClientId() };
    send.mutate(last.current, {
      onSuccess: () => {
        last.current = null;
        setDraft({ agentId: "", text: "" });
        chat(agentId);
      },
      onSettled: () => {
        submitting.current = false;
      },
    });
  };
  const label = pt ? "O que você quer delegar?" : "What would you like to delegate?";
  const canCreate = makesAgents(org) && create;
  const name = resume?.name;
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !submitting.current) close();
      }}
      title={pt ? "Iniciar tarefa" : "Start task"}
      closeLabel={t("common.close")}
      width={526}
      initialFocus={input}
    >
      <DialogBody>
        <div className="ow-task">
          {resume && (
            <button
              type="button"
              className="ow-resume"
              disabled={send.isPending}
              onClick={() => {
                if (question) {
                  close();
                  void nav({
                    to: "/org/$orgId/notifications",
                    params: { orgId: org.id },
                    search: { open: question.id },
                  });
                } else chat(resume.id);
              }}
            >
              <AgentAvatar agentId={resume.id} name={resume.name} size="sm" />
              <span>
                <strong>
                  {question
                    ? t("install.kepler.waiting", { name })
                    : delivery?.state === "done"
                      ? t("install.kepler.answered", { name })
                      : delivery?.state === "working"
                        ? t("install.kepler.working", { name })
                        : t("install.kepler.checkDelivery", { name })}
                </strong>
                <small>{question ? t("install.kepler.review") : delivery?.summary || t("install.kepler.open")}</small>
              </span>
              <Icon name="chevronRight" size={16} />
            </button>
          )}
          {dir.loading ? (
            <p role="status">{pt ? "Carregando agentes…" : "Loading agents…"}</p>
          ) : eligible.length > 0 ? (
            <>
              <label className="ow-person">
                {agent && <AgentAvatar agentId={agent.id} name={agent.name} size="sm" />}
                <span>{pt ? "Enviar para" : "Send to"}</span>
                <select
                  aria-label={pt ? "Escolher agente" : "Choose agent"}
                  disabled={send.isPending}
                  value={agent?.id ?? ""}
                  onChange={(e) => {
                    setDraft({ agentId: e.target.value, text });
                    send.reset();
                  }}
                >
                  {!agent && (
                    <option value="" disabled>
                      {pt ? "Selecione um agente" : "Choose an agent"}
                    </option>
                  )}
                  {eligible.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="ow-request">
                {label}
                <textarea
                  ref={input}
                  value={text}
                  disabled={send.isPending}
                  rows={4}
                  maxLength={8000}
                  onChange={(e) => {
                    setDraft({ agentId: agent?.id ?? picked, text: e.target.value });
                    if (send.isError) send.reset();
                  }}
                  placeholder={
                    pt
                      ? "Resuma as decisões da equipe e liste os próximos passos, com responsáveis e prazos."
                      : "Summarize the team’s decisions and list next steps, owners and deadlines."
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      submit();
                    }
                  }}
                />
              </label>
              {mode === "no_ai" ? (
                <div className="ow-connect" role="status">
                  {pt ? "Este agente ainda precisa de uma IA." : "This agent needs an AI connection."}
                  {mayConnect && connect && agent ? (
                    <Button size="sm" onClick={() => connect.open({ agentId: agent.id })}>
                      {pt ? "Conectar IA" : "Connect AI"}
                    </Button>
                  ) : (
                    <span>{pt ? "Peça acesso ao responsável." : "Ask the owner for access."}</span>
                  )}
                </div>
              ) : (
                <small>
                  {mode === "waiting"
                    ? pt
                      ? "O computador está offline. O agente poderá responder quando voltar."
                      : "The computer is offline. The agent can respond when it reconnects."
                    : pt
                      ? "O pedido vai para uma conversa privada."
                      : "This request goes to a private conversation."}
                </small>
              )}
              {send.isError && (
                <p role="alert">
                  {pt
                    ? "Não foi possível confirmar o envio. Revise o pedido ou tente novamente."
                    : "Couldn’t confirm delivery. Review the request or try again."}
                </p>
              )}
            </>
          ) : (
            <p>
              {canCreate
                ? pt
                  ? "Crie seu primeiro agente para começar."
                  : "Create your first agent to begin."
                : pt
                  ? "Peça ao responsável acesso a um agente."
                  : "Ask the workspace owner for access to an agent."}
            </p>
          )}
        </div>
      </DialogBody>
      <DialogFooter>
        <div className="ow-actions">
          <button type="button" disabled={send.isPending} className="ac-link" onClick={tour}>
            {pt ? "Ver tour" : "Take the tour"}
          </button>
          {canCreate && (
            <Button
              disabled={send.isPending}
              size="sm"
              onClick={() => {
                close();
                create.open();
              }}
            >
              {pt ? "Criar agente" : "Create agent"}
            </Button>
          )}
          {eligible.length > 0 && (
            <Button variant="primary" loading={send.isPending} disabled={!canSend} onClick={submit}>
              {send.isError ? (pt ? "Tentar novamente" : "Retry") : pt ? "Enviar tarefa" : "Send task"}
            </Button>
          )}
        </div>
      </DialogFooter>
    </Dialog>
  );
}
