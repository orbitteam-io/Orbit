import { type CopyReceipt, type CopySnapshot, useApi, useAuthConfig, useMe } from "@cyryx-orbit/client";
import { can } from "@cyryx-orbit/client/lib/permissions";
import { useEffect, useState } from "react";
import { checkExample } from "./process-example";
import { pilotRequest } from "./request";
import "./growth.css";
import { ReviewInbox } from "./ReviewInbox";

type Template = Omit<CopySnapshot, "expiresAt">;
type Props = { orgId: string; locale: string };
export function Growth({ orgId, locale }: Props) {
  return <Catalog key={orgId} orgId={orgId} locale={locale} />;
}
function Catalog({ orgId, locale }: Props) {
  const pt = locale.startsWith("pt");
  const [templates, setTemplates] = useState<Template[]>();
  const [index, select] = useState(0);
  const [failed, setFailed] = useState(false);
  const config = useAuthConfig().data;
  const org = useMe().data?.organizations.find((w) => w.id === orgId);
  const admin = !!org && can(org, "manage_agents") && can(org, "create_agents");
  useEffect(() => {
    if (failed) return;
    const controller = new AbortController();
    pilotRequest<{ templates: Template[] }>(orgId, "growth", undefined, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setTemplates(result.templates);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [orgId, failed]);
  const template = templates?.[index];
  return (
    <section className="orbit-growth">
      <header>
        <h2>{pt ? "Modelos de processo" : "Workflow templates"}</h2>
        <p>
          {pt
            ? "Confira um exemplo sem conectar serviços. Cada instalação cria uma cópia independente."
            : "Check an example without connecting services. Each installation creates an independent copy."}
        </p>
      </header>
      {admin && <ReviewInbox orgId={orgId} pt={pt} />}
      {failed ? (
        <div role="alert">
          {pt ? "Catálogo indisponível." : "Catalogue unavailable."}{" "}
          <button
            type="button"
            onClick={() => {
              setFailed(false);
            }}
          >
            {pt ? "Tentar novamente" : "Try again"}
          </button>
        </div>
      ) : !templates ? (
        <p role="status">{pt ? "Carregando modelos…" : "Loading templates…"}</p>
      ) : !template ? (
        <p>{pt ? "Nenhum modelo disponível." : "No templates available."}</p>
      ) : (
        <div className="og-columns">
          <div className="og-pick">
            {templates.map((item, i) => (
              <button key={item.ref} type="button" aria-pressed={i === index} onClick={() => select(i)}>
                <span>{["01", "02", "03"][i]}</span>
                <strong>{item.name}</strong>
              </button>
            ))}
            <aside>
              <strong>{pt ? "Acesso de clientes" : "Customer access"}</strong>
              <p>
                {config?.signupOpen
                  ? pt
                    ? "O cadastro está aberto."
                    : "Sign-up is open."
                  : (config?.memberInvites ?? 0) > 0
                    ? pt
                      ? "Confira a cota disponível em Convites."
                      : "Check your remaining quota in Invitations."
                    : pt
                      ? "O acesso de novos clientes depende de aprovação."
                      : "New customers need approval."}
              </p>
              <p>
                {pt
                  ? "Um convite de equipe adiciona um colega a este workspace. Para outro cliente, use um workspace separado."
                  : "A team invitation adds a colleague to this workspace. For a separate customer, use their own workspace."}
              </p>
            </aside>
          </div>
          <Review key={template.ref} template={template} orgId={orgId} admin={admin} pt={pt} />
        </div>
      )}
    </section>
  );
}

function Review({ template, orgId, admin, pt }: { template: Template; orgId: string; admin: boolean; pt: boolean }) {
  const [receipt, setReceipt] = useState<CopyReceipt>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [checked, setChecked] = useState(false);
  const [report, setReport] = useState<"idle" | "form" | "sent" | "failed">("idle");
  const [example, setExample] = useState(false);
  const api = useApi();
  const process = template.process;
  if (!process) return null;
  const create = async () => {
    if (!admin || busy || (receipt?.state === "ready" && !checked)) return;
    setBusy(true);
    setError(false);
    try {
      const result = await api.orbiCopies.install(orgId, {
        source: { template: template.ref },
        decision: receipt?.proof ? { type: "install", reviewed: true, proof: receipt.proof } : { type: "preview" },
      });
      setReceipt(result);
    } catch {
      setReceipt(undefined);
      setChecked(false);
      setError(true);
    } finally {
      setBusy(false);
    }
  };
  const flag = async (reason: string) => {
    setBusy(true);
    try {
      await pilotRequest(orgId, "growth", { template: template.ref, reason });
      setReport("sent");
    } catch {
      setReport("failed");
    } finally {
      setBusy(false);
    }
  };
  return (
    <article className="og-review">
      <div>
        <small>Cyryx Labs · v{process.version}</small>
        <h3>{template.name}</h3>
        <p>{template.role}</p>
      </div>
      <div>
        <strong>{pt ? "Instruções do Orbi" : "Orbi instructions"}</strong>
        <p>{template.instructions}</p>
      </div>
      <div>
        <strong>{pt ? "Habilidade da equipe" : "Team skill"}</strong>
        <p>{process.skill}</p>
      </div>
      <section className="og-example">
        <strong>{pt ? "Exemplo fictício" : "Synthetic example"}</strong>
        <p>{process.example}</p>
        <button type="button" aria-expanded={example} onClick={() => setExample(!example)}>
          {example
            ? pt
              ? "Fechar teste"
              : "Close check"
            : pt
              ? "Verificar exemplo localmente"
              : "Check example locally"}
        </button>
        {example && (
          <div role="status">
            <strong>
              {checkExample(template.ref, process.example, pt) ??
                (pt ? "Exemplo incompatível" : "Incompatible example")}
            </strong>
            <p>
              {pt
                ? "Verificação por regras. Nenhum modelo ou serviço foi chamado."
                : "Rule-based check. No models or services were called."}
            </p>
          </div>
        )}
      </section>
      <div>
        <strong>{pt ? "Rotina pausada · sexta às 10h UTC" : "Paused routine · Friday at 10:00 UTC"}</strong>
        <p>{process.routine}</p>
      </div>
      <div>
        <strong>{pt ? "Requisitos e custos" : "Requirements and cost"}</strong>
        <p>
          {pt
            ? "A instalação requer gestão de agentes e cria um Orbi privado, uma habilidade visível à equipe e uma rotina pausada. Nenhum acesso a ferramentas é concedido. Usar a IA depois depende da configuração local e pode gerar custos."
            : "Installation requires agent management permission and creates one private Orbi, a team-readable skill and a paused routine. No tool grants. Future AI use requires workspace setup and may incur usage charges."}
        </p>
      </div>
      {error && (
        <p role="alert">
          {pt
            ? "Não foi possível confirmar. Verifique a versão e tente novamente."
            : "Could not confirm. Check the version and try again."}
        </p>
      )}
      {receipt?.state === "ready" && (
        <label>
          <input type="checkbox" checked={checked} disabled={busy} onChange={(e) => setChecked(e.target.checked)} />
          {pt ? "Revisei as instruções, a habilidade e a rotina." : "I reviewed the instructions, skill and routine."}
        </label>
      )}
      {!admin ? (
        <p>{pt ? "Peça a um gestor para instalar." : "Ask a manager to install."}</p>
      ) : receipt && receipt.state !== "ready" ? (
        <div role="status">
          <strong>
            {receipt.state === "existing"
              ? pt
                ? "Versão já instalada. Edições locais foram preservadas."
                : "Version already installed. Local edits preserved."
              : pt
                ? "Instalado. Rotina pausada."
                : "Installed. Routine paused."}
          </strong>{" "}
          {receipt.agentId && <a href={`/org/${orgId}/agents/${receipt.agentId}`}>{pt ? "Ver Orbi" : "View Orbi"}</a>}
        </div>
      ) : (
        <button
          className="og-primary"
          type="button"
          disabled={busy || (receipt?.state === "ready" && !checked)}
          onClick={create}
        >
          {busy
            ? pt
              ? "Conferindo…"
              : "Checking…"
            : receipt?.state === "ready"
              ? pt
                ? "Instalar neste workspace"
                : "Install in this workspace"
              : pt
                ? "Verificar instalação"
                : "Check installation"}
        </button>
      )}
      <footer>
        {report === "sent" ? (
          <p role="status">
            {pt ? "Registrado na auditoria deste workspace." : "Recorded in this workspace’s audit log."}
          </p>
        ) : report === "form" ? (
          <>
            <small>{pt ? "Registrar problema na auditoria da equipe" : "Report to the team audit log"}</small>
            {["safety", "accuracy", "other"].map((s, i) => (
              <button type="button" key={s} disabled={busy} onClick={() => flag(s)}>
                {(pt ? ["Segurança", "Precisão", "Outro"] : ["Safety", "Accuracy", "Other"])[i]}
              </button>
            ))}
          </>
        ) : (
          <button type="button" onClick={() => setReport("form")}>
            {report === "failed"
              ? pt
                ? "Falha ao registrar. Tentar novamente"
                : "Report failed. Try again"
              : pt
                ? "Denunciar versão"
                : "Report version"}
          </button>
        )}
      </footer>
    </article>
  );
}
