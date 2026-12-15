import { useCatalog } from "@cyryx-orbit/client";
import { makesAgents } from "@cyryx-orbit/client/lib/permissions";
import { connectorName } from "@cyryx-orbit/client/lib/scopes";
import { Button, Dialog, DialogBody, DialogFooter, Icon } from "@cyryx-orbit/ui";
import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { useNewAgent } from "@/components/new-agent/new-agent-context";
import { useOrg } from "@/components/org-context";
import { BLANK_LOOK } from "@/lib/new-agent";
import { face, findProfiles, fold, labels, type Profile, profiles, toolProfiles } from "./catalog";
import { specialists } from "./specialists";
import "./marketplace.css";

export function Marketplace() {
  const { org } = useOrg();
  const { t, i18n } = useTranslation();
  const pt = i18n.language.startsWith("pt"),
    lang = pt ? "pt" : "en";
  const create = useNewAgent();
  const catalog = useCatalog();
  const [q, query] = useState("");
  const [area, filter] = useState("");
  const [tools, showTools] = useState(false);
  const [limit, more] = useState(12);
  const [selected, select] = useState<Profile | null>(null);
  const [active, highlight] = useState("");
  const source = tools ? toolProfiles : q.trim() ? profiles : specialists;
  const results = useMemo(() => findProfiles(source, q, area), [source, q, area]);
  const categories = [...new Set((tools ? toolProfiles : specialists).map((x) => x.category))];
  const label = (cat: string) => (pt ? (labels[cat] ?? cat) : cat);
  const item = selected?.[lang];
  const service = selected?.tool
    ? catalog.data?.connectors.find((c) => fold(connectorName(t, c)) === fold(selected.tool ?? ""))
    : undefined;
  const reset = () => {
    query("");
    filter("");
    more(12);
    showTools(false);
  };
  function hire(person: Profile) {
    const copy = person[lang];
    if (!makesAgents(org) || !create) return;
    select(null);
    create.open({
      specialist: {
        specialty: copy.role,
        name: person.name,
        what: copy.description,
        instructions: copy.instructions,
        look: { ...BLANK_LOOK, portrait: person.portrait, orbi: face(person.orbi) },
        apps: {},
        skills: [],
      },
    });
  }
  return (
    <div className="om">
      <header className="om-hero">
        <div className="om-copy">
          <div className="om-kicker">
            <Icon name="sparkle" size={16} /> {pt ? "Mercado de agentes" : "Agent marketplace"}
          </div>
          <h1>{pt ? "Contrate seu agente" : "Hire your agent"}</h1>
          <p>
            {pt
              ? "Escolha uma especialidade, conheça o jeito de trabalhar e decida a quais ferramentas seu agente terá acesso."
              : "Pick a specialty, see how your agent works and decide which tools they can use."}
          </p>
        </div>
        <div className="om-crew" aria-hidden="true">
          {(["nova", "lyra", "argo"] as const).map((orbi) => (
            <span key={orbi}>
              <AgentAvatar name="" appearance={{ orbi }} state="idle" size="xl" framed={false} />
            </span>
          ))}
        </div>
      </header>
      <div className="om-toolbar">
        <div className="om-switch">
          <button type="button" aria-pressed={!tools} onClick={reset}>
            {pt ? "Especialistas" : "Specialists"} <small>{specialists.length}</small>
          </button>
          <button
            type="button"
            aria-pressed={tools}
            onClick={() => {
              reset();
              showTools(true);
            }}
          >
            {pt ? "Por ferramenta" : "By tool"} <small>{toolProfiles.length}</small>
          </button>
        </div>
        <label className="om-search">
          <Icon name="search" size={16} />
          <input
            type="search"
            aria-label={pt ? "Buscar agentes" : "Search agents"}
            placeholder={pt ? "Busque por função, nome ou app" : "Search role, name or app"}
            value={q}
            onChange={(e) => {
              query(e.target.value);
              more(12);
            }}
          />
        </label>
      </div>
      <div className="om-filters">
        {["", ...categories].map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={area === c}
            onClick={() => {
              filter(c);
              more(12);
            }}
          >
            {c ? label(c) : pt ? "Todas" : "All"}
          </button>
        ))}
      </div>
      {tools && (
        <p className="om-note">
          {pt
            ? "Estes agentes trabalham com arquivos exportados ou conexões autorizadas. A contratação não instala plugins nem conecta contas."
            : "These agents work with exports or authorized connections. Hiring does not install plugins or connect accounts."}
        </p>
      )}
      <div className="om-results" role="status">
        {results.length} {pt ? "agentes" : "agents"}
      </div>
      <div className="om-grid">
        {results.slice(0, limit).map((x) => (
          <button
            type="button"
            key={x.id}
            className="om-card"
            onClick={() => select(x)}
            onFocus={() => highlight(x.id)}
            onBlur={() => highlight("")}
            onPointerEnter={() => highlight(x.id)}
            onPointerLeave={() => highlight("")}
          >
            <span className="om-top">
              <span className="om-face">
                <AgentAvatar
                  name={x.name}
                  appearance={{ portrait: x.portrait, orbi: face(x.orbi) }}
                  framed={false}
                  size="xl"
                  state={active === x.id ? "thinking" : "idle"}
                />
              </span>
              <span className="om-tag">{label(x.category)}</span>
            </span>
            <strong>{x.name}</strong>
            <span className="om-role">{x[lang].role}</span>
            <span className="om-desc">{x[lang].description}</span>
            <span className="om-action">
              {pt ? "Ver perfil" : "View profile"}
              <Icon name="arrowRight" size={16} />
            </span>
          </button>
        ))}
      </div>
      {results.length === 0 && (
        <div className="om-empty">
          <h2>{pt ? "Nenhum agente encontrado" : "No agents found"}</h2>
          <Button onClick={reset}>{pt ? "Limpar filtros" : "Clear filters"}</Button>
        </div>
      )}
      {limit < results.length && (
        <div className="om-empty">
          <Button onClick={() => more((n) => n + 12)}>{pt ? "Mostrar mais" : "Show more"}</Button>
        </div>
      )}
      {selected && item && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) select(null);
          }}
          title={selected.name}
          width={550}
          closeLabel={t("common.close")}
        >
          <DialogBody>
            <div className="om-profile">
              <div className="om-intro">
                <span className="om-face">
                  <AgentAvatar
                    size="xl"
                    name={selected.name}
                    appearance={{ portrait: selected.portrait, orbi: face(selected.orbi) }}
                    state="idle"
                    framed={false}
                  />
                </span>
                <div>
                  <h2>{item.role}</h2>
                  <p>{item.description}</p>
                </div>
              </div>
              <h3>{pt ? "Experimente este primeiro pedido" : "Try this first request"}</h3>
              <blockquote>{item.prompt}</blockquote>
              <details>
                <summary>{pt ? "Como trabalha" : "How they work"}</summary>
                <p>{item.instructions}</p>
              </details>
              {selected.tool && (
                <p>
                  {service ? (
                    <Link to="/org/$orgId/connectors" params={{ orgId: org.id }} search={{ service: service.id }}>
                      {pt ? "Ver conexão" : "View connection"} · {selected.tool}
                    </Link>
                  ) : pt ? (
                    "Use uma exportação sem dados sensíveis. Nenhuma conexão direta foi confirmada."
                  ) : (
                    "Use a redacted export. No direct connection has been confirmed."
                  )}
                </p>
              )}
              <p>
                {!makesAgents(org)
                  ? pt
                    ? "Peça acesso para criar agentes a um administrador."
                    : "Ask an admin for permission to create agents."
                  : pt
                    ? "Revise o nome, a IA e as permissões antes de criar. O uso da IA segue o plano do workspace."
                    : "Review the name, AI and permissions before creation. AI usage follows your workspace plan."}
              </p>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button onClick={() => select(null)}>{pt ? "Voltar" : "Back"}</Button>
            {makesAgents(org) && (
              <Button variant="primary" disabled={!create} onClick={() => hire(selected)}>
                {pt ? "Contratar" : "Hire"} {selected.name}
              </Button>
            )}
          </DialogFooter>
        </Dialog>
      )}
    </div>
  );
}
