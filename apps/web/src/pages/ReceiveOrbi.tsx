import { type ApiClient, type MigrationBundle, useApi, useAuthConfig, useMe } from "@cyryx-orbit/client";
import { can } from "@cyryx-orbit/client/lib/permissions";
import { Button } from "@cyryx-orbit/ui";
import { useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AuthShell } from "@/components/AuthLayout";
import "./receive-orbi.css";

type Copy = Awaited<ReturnType<ApiClient["orbiCopies"]["preview"]>>;
function bundleFor({ name, role, instructions, ref }: Copy): MigrationBundle {
  return {
    format: "orbit.bundle",
    version: 1,
    source: { app: "orbit", ref: `orbi-copy-${ref}`, name, files: [] },
    agents: [
      {
        key: "orbi",
        name,
        role,
        instructions,
        handle: `orbi-${ref.slice(0, 8)}`,
        model: null,
        appearance: {},
        skills: [],
      },
    ],
    channels: [],
    skills: [],
    routines: [],
    notes: [],
    todo: [],
    leftOut: [],
  };
}
const words = (pt: boolean) =>
  pt
    ? {
        wait: "Abrindo cópia…",
        gone: "Link indisponível. Peça um novo link a quem compartilhou o Orbi.",
        back: "Ir para o Orbit",
        label: "Cópia independente",
        details: "Instruções compartilhadas",
        warning:
          "Confira se conhece o autor e revise cada instrução. O Orbi usará as regras e os recursos do workspace de destino. Verifique os acessos antes de usá-lo.",
        checked: "Li e confio nestas instruções",
        download: "Baixar cópia JSON",
        sign: "Entrar em outra aba",
        refresh: "Depois de entrar, atualize esta página.",
        workspace: "Workspace de destino",
        choose: "Escolha um workspace",
        prepare: "Verificar importação",
        confirm: "Criar um Orbi",
        done: "Cópia criada. Nenhuma tarefa iniciada.",
        open: "Ver meu Orbi",
        noAccess: "Você precisa de permissão para criar Orbis em um workspace.",
        existing: "Já existe uma cópia ou o conteúdo precisa de ajuste. Nada foi alterado.",
        problem: "Não foi possível confirmar a importação. Confira os Orbis no destino antes de repetir.",
        ready:
          "Será criado um Orbi privado, sem computador nem permissões de ferramentas. Confira as conexões de IA deste workspace antes de usá-lo.",
        expires: "Link válido até",
        again: "Verificando…",
      }
    : {
        wait: "Opening copy…",
        gone: "This link is unavailable. Ask the person who shared it for a new one.",
        back: "Go to Orbit",
        label: "Independent copy",
        details: "Shared instructions",
        warning:
          "Check the source and review every instruction. This Orbi uses your workspace’s rules and resources. Check access before using it.",
        checked: "I have read and trust these instructions",
        download: "Download JSON copy",
        sign: "Sign in in another tab",
        refresh: "Refresh this page after signing in.",
        workspace: "Destination workspace",
        choose: "Choose a workspace",
        prepare: "Check import",
        confirm: "Create one Orbi",
        done: "Copy created. No task started.",
        open: "View my Orbi",
        noAccess: "You need permission to create Orbis in a workspace.",
        existing: "A copy exists or the content needs edits. No changes were made.",
        problem: "Couldn’t confirm the import. Check the destination before trying again.",
        ready:
          "One private Orbi will be created without a computer or tool grants. Review your workspace AI settings before use.",
        expires: "Link valid until",
        again: "Checking…",
      };
export function ReceiveOrbi() {
  const token = useRouterState({ select: (s) => s.location.hash.replace(/^#/, "") });
  const me = useMe().data;
  return (
    <AuthShell languages={!me}>
      <Preview token={token} key={token + (me?.user.id ?? "")} />
    </AuthShell>
  );
}
function Preview({ token }: { token: string }) {
  const api = useApi();
  const config = useAuthConfig().data;
  const me = useMe().data;
  const { i18n } = useTranslation();
  const pt = i18n.language.startsWith("pt");
  const msg = words(pt);
  const destinations = me?.organizations.filter((o) => can(o, "create_agents")) ?? [];
  const [org, setOrg] = useState("");
  const [copy, setCopy] = useState<Copy | null>(null);
  const [checked, setChecked] = useState(false);
  const [step, setStep] = useState<"load" | "read" | "gone" | "busy" | "ready" | "existing" | "problem" | "done">(
    "load",
  );
  const [proof, setProof] = useState<string>();
  const [target, setTarget] = useState("");
  useEffect(() => {
    if (!/^[\w-]{43}$/.test(token)) {
      setStep("gone");
      return;
    }
    let live = true;
    api.orbiCopies.preview(token).then(
      (data) => {
        if (live) {
          setCopy(data);
          setStep("read");
        }
      },
      () => {
        if (live) setStep("gone");
      },
    );
    return () => {
      live = false;
    };
  }, [api, token]);
  if (step === "gone")
    return (
      <section className="receive-orbi">
        <p role="alert">{msg.gone}</p>
        <a href="/">{msg.back}</a>
      </section>
    );
  if (!copy) return <p role="status">{msg.wait}</p>;
  const bundle = bundleFor(copy);
  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "orbi.orbit.json";
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
  const allowed = destinations.filter((o) => !copy.process || can(o, "manage_agents"));
  const selected = allowed.find((o) => o.id === org);
  const apply = async () => {
    if (!selected || !checked || !["read", "ready"].includes(step)) return;
    const dryRun = step !== "ready";
    setStep("busy");
    try {
      // Revoking the source before a recipient confirms must prevent the in-app action.
      const current = await api.orbiCopies.preview(token).catch(() => null);
      if (!current || current.ref !== copy.ref) {
        setStep("gone");
        return;
      }
      const result = await api.orbiCopies.install(org, {
        source: { ref: copy.ref, token },
        decision: dryRun ? { type: "preview" } : { type: "install", reviewed: true, proof: proof ?? "" },
      });
      if (result.state === "existing") {
        setStep("existing");
        return;
      }
      if (dryRun && result.state === "ready" && result.proof) {
        setProof(result.proof);
        setStep("ready");
        return;
      }
      if (dryRun || result.state !== "created" || !result.agentId) {
        setStep("problem");
        return;
      }
      setTarget(result.agentId);
      setStep("done");
    } catch {
      setStep("problem");
    }
  };
  const busy = step === "busy";
  return (
    <section className="receive-orbi">
      <header>
        <small>{msg.label}</small>
        <h1>{copy.name}</h1>
        {copy.role && <p>{copy.role}</p>}
      </header>
      <div>
        <strong>{msg.details}</strong>
        <textarea readOnly aria-label={msg.details} value={copy.instructions} rows={5} />
        <small>
          {msg.expires} {new Date(copy.expiresAt).toLocaleDateString(i18n.language)}
        </small>
      </div>
      {copy.process && (
        <section>
          <strong>{pt ? "Habilidade da equipe · v1" : "Team skill · v1"}</strong>
          <p>{copy.process.skill}</p>
          <strong>{pt ? "Exemplo sintético" : "Synthetic example"}</strong>
          <p>{copy.process.example}</p>
          <strong>{pt ? "Rotina pausada · sexta às 10h UTC" : "Paused routine · Friday at 10:00 UTC"}</strong>
          <p>{copy.process.routine}</p>
          <small>
            {pt
              ? "Os membros deste workspace poderão ler a habilidade e o exemplo."
              : "Workspace members will be able to read this skill and example."}
          </small>
        </section>
      )}
      {step === "done" ? (
        <>
          <p role="status">{msg.done}</p>
          <a href={`/org/${encodeURIComponent(org)}/agents/${encodeURIComponent(target)}`}>{msg.open}</a>
        </>
      ) : (
        <>
          <p>{msg.warning}</p>
          <label className="receive-orbi__review">
            <input
              type="checkbox"
              disabled={busy}
              checked={checked}
              onChange={(e) => {
                setChecked(e.target.checked);
                setStep("read");
              }}
            />
            {msg.checked}
          </label>
          {!me ? (
            <>
              <a target="_blank" rel="noreferrer" href="/login">
                {msg.sign}
              </a>
              {config?.signupOpen ? (
                <a target="_blank" rel="noreferrer" href="/signup">
                  {pt ? "Criar conta" : "Create account"}
                </a>
              ) : (
                config && (
                  <>
                    <small>
                      {pt
                        ? "Este link não concede acesso. Peça um convite de equipe para entrar no workspace de um colega. Para abrir seu próprio workspace, solicite acesso antecipado."
                        : "This link does not grant access. Ask a teammate to invite you to their workspace. To start your own workspace, request early access."}
                    </small>
                    {config.supportEmail && (
                      <a href={`mailto:${config.supportEmail}?subject=Orbit%20access`} rel="noreferrer">
                        {pt ? "Pedir acesso" : "Request access"}
                      </a>
                    )}
                  </>
                )
              )}
              <small>{msg.refresh}</small>
              <Button variant="link" onClick={() => window.location.reload()}>
                {pt ? "Reabrir prévia após entrar" : "Return to preview after signing in"}
              </Button>
            </>
          ) : allowed.length === 0 ? (
            <p>{msg.noAccess}</p>
          ) : (
            <>
              <label>
                {msg.workspace}
                <select
                  value={org}
                  disabled={busy}
                  onChange={(e) => {
                    setOrg(e.target.value);
                    setStep("read");
                  }}
                >
                  <option value="">{msg.choose}</option>
                  {allowed.map((o) => (
                    <option value={o.id} key={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </label>
              {step === "ready" && <p role="status">{msg.ready}</p>}
              {(step === "existing" || step === "problem") && <p role="alert">{msg[step]}</p>}
              <Button
                variant="primary"
                onClick={apply}
                disabled={!checked || !selected || !["ready", "read"].includes(step)}
              >
                {busy ? msg.again : step === "ready" ? msg.confirm : msg.prepare}
              </Button>
            </>
          )}
          {!copy.process && (
            <Button variant="link" onClick={download} disabled={!checked || busy}>
              {msg.download}
            </Button>
          )}
        </>
      )}
    </section>
  );
}
