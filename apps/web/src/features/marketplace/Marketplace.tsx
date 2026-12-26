import { useCatalog } from "@cyryx-orbit/client";
import {
  face,
  findProfiles,
  fold,
  labels,
  type Profile,
  profiles,
  toolProfiles,
} from "@cyryx-orbit/client/lib/marketplace/catalog";
import { recommendProfiles } from "@cyryx-orbit/client/lib/marketplace/recommend";
import { specialists } from "@cyryx-orbit/client/lib/marketplace/specialists";
import { makesAgents } from "@cyryx-orbit/client/lib/permissions";
import { connectorName } from "@cyryx-orbit/client/lib/scopes";
import { Button, Dialog, DialogBody, DialogFooter, Icon, Textarea } from "@cyryx-orbit/ui";
import { Link } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { useNewAgent } from "@/components/new-agent/new-agent-context";
import { useOrg } from "@/components/org-context";
import { BLANK_LOOK } from "@/lib/new-agent";
import "./marketplace.css";

export function Marketplace({
  onFirstHire,
  hiring = false,
  profileId,
}: {
  onFirstHire?: (profile: Profile, task: string) => Promise<void>;
  hiring?: boolean;
  /** An exact catalog id from a Kepler recommendation. Unknown ids are ignored. */
  profileId?: string;
} = {}) {
  const { org } = useOrg();
  const { t, i18n } = useTranslation();
  const pt = i18n.language.startsWith("pt"),
    lang = pt ? "pt" : "en";
  const create = useNewAgent();
  const catalog = useCatalog();
  const [q, query] = useState("");
  const [area, filter] = useState("");
  const [scope, setScope] = useState<"all" | "specialists" | "tools">("all");
  const search = useRef<HTMLInputElement>(null);
  const [limit, more] = useState(12);
  const initialProfile = profiles.find((profile) => profile.id === profileId) ?? null;
  const [selected, select] = useState<Profile | null>(initialProfile);
  const [task, setTask] = useState(initialProfile?.[lang].prompt ?? "");
  const [active, highlight] = useState("");
  const [need, setNeed] = useState("");
  const [asked, setAsked] = useState(false);
  const source = scope === "tools" ? toolProfiles : scope === "specialists" ? specialists : profiles;
  const results = useMemo(() => findProfiles(source, q, area, lang), [source, q, area, lang]);
  const categories = [...new Set(source.map((x) => x.category))];
  const recommendations = useMemo(() => (asked ? recommendProfiles(profiles, need, lang) : []), [asked, need, lang]);
  const label = (cat: string) => (pt ? (labels[cat] ?? cat) : cat);
  const item = selected?.[lang];
  const service = selected?.tool
    ? catalog.data?.connectors.find((c) => fold(connectorName(t, c)) === fold(selected.tool ?? ""))
    : undefined;
  const reset = () => {
    query("");
    filter("");
    more(12);
    setScope("all");
    search.current?.focus();
  };
  function hire(person: Profile) {
    const copy = person[lang];
    if (!makesAgents(org) || hiring) return;
    if (onFirstHire) {
      if (task.trim()) void onFirstHire(person, task.trim());
      return;
    }
    if (!create) return;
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
        <div className="om-hero__copy">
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
      <section className="om-guide" aria-labelledby="om-guide-title">
        <span className="om-guide__face" aria-hidden="true">
          <AgentAvatar name="Kepler" appearance={{ navigator: true }} state="thinking" size="lg" framed={false} />
        </span>
        <div className="om-guide__copy">
          <span className="om-kicker">{pt ? "Pergunte ao Kepler" : "Ask Kepler"}</span>
          <h2 id="om-guide-title">{pt ? "Que resultado você precisa?" : "What outcome do you need?"}</h2>
          <p>
            {pt
              ? "Descreva o trabalho. O Kepler compara os 793 agentes e explica quais combinam melhor."
              : "Describe the work. Kepler compares all 793 agents and explains which ones fit best."}
          </p>
          <form
            className="om-guide__form"
            onSubmit={(event) => {
              event.preventDefault();
              setAsked(true);
            }}
          >
            <Textarea
              value={need}
              rows={2}
              maxLength={500}
              onChange={(event) => {
                setNeed(event.target.value);
                setAsked(false);
              }}
              placeholder={
                pt ? "Ex.: preciso qualificar leads e preparar follow-ups" : "E.g. qualify leads and prepare follow-ups"
              }
              aria-label={pt ? "Descreva o trabalho" : "Describe the work"}
            />
            <Button type="submit" variant="primary" disabled={need.trim().length < 3}>
              {pt ? "Encontrar agentes" : "Find agents"}
            </Button>
          </form>
          {asked && (
            <div className="om-recommendations" aria-live="polite">
              {recommendations.length > 0 ? (
                recommendations.map(({ profile }) => (
                  <button
                    type="button"
                    className="om-recommendation"
                    key={profile.id}
                    onClick={() => {
                      setTask(profile[lang].prompt);
                      select(profile);
                    }}
                  >
                    <AgentAvatar
                      name={profile.name}
                      appearance={{ portrait: profile.portrait, orbi: face(profile.orbi) }}
                      size="sm"
                      framed={false}
                    />
                    <span>
                      <strong>{profile.name}</strong>
                      <small>{profile[lang].role}</small>
                      <em>
                        {pt ? "Por que combina" : "Why this fits"}: {profile[lang].description}
                      </em>
                    </span>
                    <Icon name="arrowRight" size={16} />
                  </button>
                ))
              ) : (
                <p className="om-guide__none">
                  {pt
                    ? "Não encontrei uma correspondência clara. Tente mencionar o resultado, a área ou a ferramenta."
                    : "I couldn't find a clear match. Mention the outcome, business area, or tool."}
                </p>
              )}
              <p className="om-guide__control">
                {pt
                  ? "A sugestão usa somente o catálogo. Você revisa o perfil, a IA, os acessos e confirma a contratação."
                  : "Suggestions use only the catalog. You review the profile, AI, access, and confirm the hire."}
              </p>
            </div>
          )}
        </div>
      </section>
      <div className="om-toolbar">
        <fieldset className="om-switch" aria-label={pt ? "Tipo de agente" : "Agent type"}>
          {(["all", "specialists", "tools"] as const).map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={scope === key}
              onClick={() => {
                setScope(key);
                filter("");
                more(12);
              }}
            >
              {key === "all"
                ? pt
                  ? "Todos"
                  : "All"
                : key === "specialists"
                  ? pt
                    ? "Especialistas"
                    : "Specialists"
                  : pt
                    ? "Ferramentas"
                    : "By tool"}{" "}
              <small>
                {key === "all" ? profiles.length : key === "specialists" ? specialists.length : toolProfiles.length}
              </small>
            </button>
          ))}
        </fieldset>
        <label className="om-search">
          <Icon name="search" size={16} />
          <input
            ref={search}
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
      <div className="om-refine">
        <fieldset className="om-category-chips">
          <legend>{pt ? "Categorias de agentes" : "Agent categories"}</legend>
          <button
            type="button"
            aria-pressed={!area}
            onClick={() => {
              filter("");
              more(12);
            }}
          >
            {pt ? "Todas" : "All"}
          </button>
          {categories
            .sort((a, b) => label(a).localeCompare(label(b), lang))
            .map((category) => (
              <button
                type="button"
                key={category}
                aria-pressed={area === category}
                onClick={() => {
                  filter(category);
                  more(12);
                }}
              >
                {label(category)}{" "}
                <small aria-hidden="true">{source.filter((p) => p.category === category).length}</small>
              </button>
            ))}
        </fieldset>
        <label className="om-category">
          <Icon name="grid" size={16} />
          <select
            aria-label={pt ? "Categoria" : "Category"}
            value={area}
            onChange={(e) => {
              filter(e.target.value);
              more(12);
            }}
          >
            <option value="">{pt ? "Todas as categorias" : "All categories"}</option>
            {categories
              .sort((a, b) => label(a).localeCompare(label(b), lang))
              .map((c) => (
                <option key={c} value={c}>
                  {label(c)}
                </option>
              ))}
          </select>
        </label>
        <div className="om-results" role="status" aria-atomic="true">
          {results.length}{" "}
          {pt ? (results.length === 1 ? "agente" : "agentes") : results.length === 1 ? "agent" : "agents"}
        </div>
        {(q || area) && results.length > 0 && (
          <button type="button" className="om-clear" onClick={reset}>
            {pt ? "Limpar" : "Clear"}
          </button>
        )}
      </div>
      {scope === "tools" && (
        <p className="om-note">
          {pt
            ? "Estes agentes trabalham com arquivos exportados ou conexões autorizadas. A contratação não instala plugins nem conecta contas."
            : "These agents work with exports or authorized connections. Hiring does not install plugins or connect accounts."}
        </p>
      )}
      <div className="om-grid">
        {results.slice(0, limit).map((x) => (
          <button
            type="button"
            key={x.id}
            className="om-card"
            data-profile={x.id}
            onClick={() => {
              setTask(x[lang].prompt);
              select(x);
            }}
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
          <Button
            onClick={() => {
              const next = results[limit]?.id;
              more((n) => n + 12);
              if (next)
                requestAnimationFrame(() =>
                  document.querySelector<HTMLButtonElement>(`[data-profile="${CSS.escape(next)}"]`)?.focus(),
                );
            }}
          >
            {pt ? "Mostrar mais" : "Show more"} · {limit} / {results.length}
          </Button>
        </div>
      )}
      {selected && item && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v && !hiring) select(null);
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
              {onFirstHire ? (
                <>
                  <h3>
                    <label htmlFor="market-first-task">{t("install.kepler.task", { name: selected.name })}</label>
                  </h3>
                  <Textarea
                    id="market-first-task"
                    value={task}
                    disabled={hiring}
                    maxLength={500}
                    rows={4}
                    onChange={(e) => setTask(e.target.value)}
                    aria-describedby="market-task-help"
                  />
                  <p id="market-task-help">
                    {pt
                      ? "Revise o pedido. A tarefa poderá começar após você continuar na próxima etapa e conectar uma IA."
                      : "Edit this request before hiring. The task can start after you continue on the next screen and an AI is connected."}
                  </p>
                </>
              ) : (
                <>
                  <h3>{pt ? "Experimente este primeiro pedido" : "Try this first request"}</h3>
                  <blockquote>{item.prompt}</blockquote>
                </>
              )}
              <details>
                <summary>{pt ? "Como trabalha" : "How they work"}</summary>
                <p>{item.instructions}</p>
              </details>
              {selected.tool && !onFirstHire && (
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
                  : onFirstHire
                    ? pt
                      ? "Nenhum app será conectado automaticamente."
                      : "No apps will be connected automatically."
                    : pt
                      ? "Revise o nome, a IA e as permissões antes de criar. O uso da IA segue o plano do workspace."
                      : "Review the name, AI and permissions before creation. AI usage follows your workspace plan."}
              </p>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button disabled={hiring} onClick={() => select(null)}>
              {pt ? "Voltar" : "Back"}
            </Button>
            {makesAgents(org) && (
              <Button
                variant="primary"
                loading={hiring}
                disabled={hiring || (onFirstHire ? !task.trim() : !create)}
                onClick={() => hire(selected)}
              >
                {pt ? "Contratar" : "Hire"} {selected.name}
              </Button>
            )}
          </DialogFooter>
        </Dialog>
      )}
    </div>
  );
}
