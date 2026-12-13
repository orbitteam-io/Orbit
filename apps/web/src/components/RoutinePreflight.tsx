import { useAgentMail, useAiStatus, useCustomServers, useMailAccounts } from "@cyryx-orbit/client";
import { mayConnectAi } from "@cyryx-orbit/client/lib/no-ai";
import { Button, Icon } from "@cyryx-orbit/ui";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { usePlanHold } from "@/components/ai/plan-hold";
import { useConnectAi } from "@/components/connect-ai-context";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { type RoutineSources, routinePreflight } from "@/lib/routine-preflight";

const copy = {
  pt: {
    away: "O computador do agente está offline. Deixe-o ligado e conectado no horário da rotina.",
    computer: "O agente precisa de um computador. Conecte um dispositivo nas configurações do agente.",
    unavailable: "O computador do agente está indisponível. Confira sua conexão com o Orbit antes da próxima execução.",
    update: "Atualize o Orbit no computador do agente antes da próxima execução.",
    commands: "Os comandos estão desativados. Confira as permissões do computador do agente.",
    cli: "Confira a instalação e o funcionamento da ferramenta de IA no computador do agente.",
    signIn: "Entre novamente na conta de IA do agente para executar a rotina.",
    key: "Falta uma chave de API para a rotina. Confira as conexões de IA do agente.",
    background: "A IA do agente está indisponível para rotinas. Confira a conta e o plano de IA do agente.",
    mail: "Reconecte a caixa de e-mail em Conectores para a rotina receber mensagens.",
    pending: "Conclua a conexão da caixa de e-mail em Conectores antes da próxima execução.",
    inbox: "Este modelo precisa de uma caixa de e-mail. Conecte uma em Conectores e dê acesso de leitura ao agente.",
    access: "Este modelo precisa de uma caixa de e-mail que o agente possa ler. Confira os acessos do agente.",
    connector: "Reconecte o MillionSend em Conectores para a rotina receber novos e-mails.",
  },
  en: {
    away: "The agent’s computer is offline. Keep it on and connected when the routine runs.",
    computer: "The agent needs a computer. Connect one in the agent’s settings.",
    unavailable: "The agent’s computer is unavailable. Check its connection to Orbit before the next run.",
    update: "Update Orbit on the agent’s computer before the next run.",
    commands: "Commands are disabled. Check permissions on the agent’s computer.",
    cli: "Check that the AI tool is installed and working on the agent’s computer.",
    signIn: "Sign in to the agent’s AI account again to run this routine.",
    key: "This routine needs an API key. Check the agent’s AI connections.",
    background: "The agent’s AI is unavailable for routines. Check the agent’s AI account and plan.",
    mail: "Reconnect the mailbox in Connectors so this routine can receive messages.",
    pending: "Finish connecting the mailbox in Connectors before the next run.",
    inbox: "This template needs a mailbox. Connect one in Connectors and grant the agent read access.",
    access: "This template needs a mailbox the agent can read. Check the agent’s access.",
    connector: "Reconnect MillionSend in Connectors so this routine can receive new emails.",
  },
};

function ConnectForRoutine({ agentId }: { agentId: string }) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const agent = useDirectory(org.id).agentById.get(agentId);
  const connect = useConnectAi();
  const held = usePlanHold() !== null;
  if (!agent || !connect || held || !mayConnectAi(agent, me.user.id, org)) return null;
  return (
    <Button type="button" size="sm" onClick={() => connect.open({ agentId })}>
      {t("noAi.action")}
    </Button>
  );
}

// Keep stale data from a failed or ongoing refresh out of a new draft.
function known<T>(query: { isSuccess: boolean; isFetching: boolean; data: T }) {
  return query.isSuccess && !query.isFetching ? query.data : undefined;
}

/** Advisory only. The inline prompt saves on blur, so it shows guidance without interactive links. */
export function RoutinePreflight({
  agentId,
  inline = false,
  ...sources
}: RoutineSources & { agentId: string; inline?: boolean }) {
  const { t, i18n } = useTranslation();
  const words = i18n.language.startsWith("pt") ? copy.pt : copy.en;
  const { org } = useOrg();
  const ai = useAiStatus(org.id, Boolean(agentId));
  const accounts = useMailAccounts(org.id, Boolean(sources.accountId || sources.inbox));
  const access = useAgentMail(org.id, agentId, Boolean(agentId && sources.inbox));
  const servers = useCustomServers(org.id, Boolean(sources.connectionId));
  const check = routinePreflight({
    ...sources,
    agentId,
    ai: known(ai),
    accounts: known(accounts),
    access: known(access),
    servers: known(servers),
  });
  if (!check.ai && !check.source) return null;
  return (
    <div className="routine-preflight" role="status">
      {check.ai && (
        <p className="routine-note small ac-iconline">
          <Icon name="computer" size={14} />
          <span>{words[check.ai]}</span>
          {!inline && ["signIn", "key", "background"].includes(check.ai) && <ConnectForRoutine agentId={agentId} />}
        </p>
      )}
      {check.source && (
        <p className="routine-note small ac-iconline">
          <Icon name="plug" size={14} />
          <span>
            {words[check.source]}{" "}
            {!inline &&
              (check.source === "access" ? (
                <Link
                  className="ac-link"
                  to="/org/$orgId/agents/$agentId"
                  params={{ orgId: org.id, agentId }}
                  search={{ tab: "access" }}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t("mail.routine.giveAccess")}
                </Link>
              ) : (
                <Link
                  className="ac-link"
                  to="/org/$orgId/settings/$section"
                  params={{ orgId: org.id, section: "connectors" }}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t("mail.routine.openConnectors")}
                </Link>
              ))}
          </span>
        </p>
      )}
    </div>
  );
}
