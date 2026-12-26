import { errorText } from "@cyryx-orbit/client/lib/errors";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AskAgentButton } from "@/components/AskAgentButton";
import { pilotRequest } from "./request";
import { makeArt, TeamArtwork, type Variant } from "./TeamArtwork";
import { DeckDownload, ReviewedSlides } from "./TeamPresentation";
import "./team.css";

type Agent = {
  id: string;
  name: string;
  role: string;
  audience: "everyone" | "people" | "owner";
  owns: boolean;
  canManage: boolean;
};
type Directory = {
  userId: string;
  agents: Agent[];
  inbox: { id: string; fileDigest?: string; text: string; digest: string; at: string }[];
};
type Person = { id: string; name: string; handle: string | null; outside: string | null };
type Lesson = {
  id: string;
  version: number;
  before: string;
  after: string;
  origin: string;
  by: string;
  expires: string;
  decision: "proposed" | "approved" | "rejected" | "reverted";
  active: boolean;
  expired: boolean;
  history: { by: string; action: string; at: string }[];
};
type Fields = {
  objective: string;
  agreement: string;
  pending: string;
  source: string;
  next: string;
  due: string;
  format: "text" | "slides" | "table" | "page" | "art";
  content: string;
  notes: string;
  restricted: number[];
  variants: Variant[];
};
type Work = {
  id: string;
  version: number;
  owner: string;
  rules: string[];
  stage: "open" | "research" | "writing" | "check" | "done";
  suggestion: boolean;
  reminder: string;
  snoozeUntil: number;
  revisions: { fields: Fields; at: string; by: string; restored?: number }[];
  transfers: { from: string; to: string; at: string }[];
  receipts: { id: string; format?: "pptx"; at: string; revision: number; digest?: string; to?: string }[];
};
type Board = {
  rights: { write: boolean; manager: boolean; review: boolean; deliver: boolean; send: boolean };
  people: Person[];
  lessons: Lesson[];
  works: Work[];
};
type Preview = {
  format?: "pptx";
  text: string;
  digest: string;
  recipient: string;
  expires: number;
  token: string;
  omitted: number[];
};
type Result = { id: string; version: number; preview?: Preview };
type Save = (body: Record<string, unknown>) => Promise<Result | undefined>;
type Who = (id: string) => string;
type Props = { orgId: string; locale: string };

export function Team(props: Props) {
  return <DirectoryView key={props.orgId} {...props} />;
}
function DirectoryView({ orgId, locale }: Props) {
  const { t } = useTranslation();
  const pt = locale.toLowerCase().startsWith("pt");
  const [openInbox, setOpenInbox] = useState(false);
  const [directory, setDirectory] = useState<Directory>();
  const [error, setError] = useState("");
  const [agentId, setAgentId] = useState("");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    void pilotRequest<Directory>(orgId, `team?refresh=${refresh}`, undefined, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setDirectory(data);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setDirectory(undefined);
          setError(errorText(t, e, locale));
        }
      });
    return () => controller.abort();
  }, [orgId, refresh, locale, t]);
  const agent = directory?.agents.find((a) => a.id === agentId) ?? directory?.agents[0];
  return (
    <section className="ot-board">
      <div className="ot-row">
        <h2>{pt ? "Trabalho em equipe" : "Team workspace"}</h2>
        <button type="button" onClick={() => setRefresh((n) => n + 1)}>
          {pt ? "Atualizar caixa de entrada" : "Refresh inbox"}
        </button>
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : !directory ? (
        <p role="status">{pt ? "Carregando…" : "Loading…"}</p>
      ) : (
        <>
          {(!agent || directory.inbox.length > 0) && (
            <details
              open={!agent || openInbox}
              onToggle={(e) => setOpenInbox(e.currentTarget.open)}
              className="ot-panel"
            >
              <summary>
                {pt ? "Entregas para você" : "Delivered to you"} · {directory.inbox.length}
              </summary>
              {!directory.inbox.length && <p>{pt ? "Nenhuma entrega recebida." : "Your inbox is empty."}</p>}
              {directory.inbox.map((r) => (
                <article key={r.id}>
                  <strong>{new Date(r.at).toLocaleString(locale)}</strong>
                  {r.fileDigest ? (
                    <>
                      <ReviewedSlides text={r.text} pt={pt} />
                      <DeckDownload orgId={orgId} id={r.id} digest={r.fileDigest} pt={pt} />
                    </>
                  ) : (
                    <pre>{r.text}</pre>
                  )}
                  <small>SHA-256 · {r.fileDigest ?? r.digest}</small>
                </article>
              ))}
            </details>
          )}
          {!agent ? (
            <p>{pt ? "Nenhum Orbi disponível para colaboração." : "No Orbi is available for collaboration."}</p>
          ) : (
            <>
              <div className="ot-panel ot-identity">
                <label>
                  {t("look.orbi")}
                  <select value={agent.id} onChange={(e) => setAgentId(e.target.value)}>
                    {directory.agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} · {a.role}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="ot-flow">
                  <strong>
                    {agent.owns
                      ? pt
                        ? "Proprietário"
                        : "Owner"
                      : agent.canManage
                        ? pt
                          ? "Gestor"
                          : "Manager"
                        : pt
                          ? "Colaborador"
                          : "Contributor"}
                  </strong>
                  <small>
                    {agent.audience === "everyone"
                      ? pt
                        ? "Toda a equipe interna"
                        : "All internal teammates"
                      : agent.audience === "people"
                        ? pt
                          ? "Pessoas e grupos selecionados"
                          : "Selected people and groups"
                        : pt
                          ? "Somente o proprietário"
                          : "Owner only"}
                  </small>
                </div>
                <div className="ot-row">
                  {(agent.owns || agent.canManage) && (
                    <Link
                      to="/org/$orgId/agents/$agentId"
                      params={{ orgId, agentId: agent.id }}
                      search={{ tab: "settings", sec: "audience" }}
                    >
                      {pt ? "Gerenciar acesso" : "Manage access"}
                    </Link>
                  )}
                  <Link to="/org/$orgId/dm/agent/$agentId" params={{ orgId, agentId: agent.id }}>
                    {pt ? "Conversa privada" : "Private chat"}
                  </Link>
                </div>
              </div>
              <small>
                {pt
                  ? "A equipe vê o trabalho salvo aqui e suas versões. Conversas pessoais e credenciais ficam separadas."
                  : "The team can see work saved here and its history. Personal conversations and credentials stay separate."}
              </small>
              <Workspace
                key={agent.id}
                refreshInbox={() => {
                  setOpenInbox(true);
                  setRefresh((n) => n + 1);
                }}
                orgId={orgId}
                locale={locale}
                agent={agent}
                userId={directory.userId}
                pt={pt}
              />
            </>
          )}
        </>
      )}
    </section>
  );
}

function Workspace({
  orgId,
  locale,
  userId,
  agent,
  pt,
  refreshInbox,
}: Props & { refreshInbox: () => void; userId: string; agent: Agent; pt: boolean }) {
  const { t } = useTranslation();
  const path = `team/${agent.id}`;
  const [board, setBoard] = useState<Board>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState("");
  const [edit, setEdit] = useState(false);
  const [ticket, setTicket] = useState<Result>();
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    setTicket(undefined);
    void pilotRequest<Board>(orgId, `${path}?refresh=${reload}`, undefined, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setBoard(data);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setBoard(undefined);
          setError(errorText(t, e, locale));
        }
      });
    return () => controller.abort();
  }, [orgId, path, reload, locale, t]);
  const save: Save = async (body) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setTicket(undefined);
    try {
      const result = await pilotRequest<Result>(orgId, path, body);
      if (body.op === "deliver" && body.recipient === userId) refreshInbox();
      const updated = await pilotRequest<Board>(orgId, path);
      setBoard(updated);
      if (result.preview) setTicket(result);
      if (body.op === "create" || body.op === "edit") {
        setEdit(false);
        setSelected(result.id);
      }
      return result;
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 401 || status === 403 || status === 404) {
        setBoard(undefined);
        setEdit(false);
      }
      setError(
        status === 409
          ? pt
            ? "Conflito de versão ou entrega repetida. Copie as alterações e recarregue."
            : "Version conflict or duplicate delivery. Copy your edits before reloading."
          : (e as { code?: string }).code === "team.pptx_space"
            ? pt
              ? "Divida títulos ou parágrafos longos em mais slides antes de exportar."
              : "Split long headings or paragraphs across more slides before exporting."
            : errorText(t, e, locale),
      );
    } finally {
      setBusy(false);
    }
  };
  const current = board?.works.find((w) => w.id === selected);
  const who: Who = (id) => {
    const p = board?.people.find((o) => o.id === id);
    return p
      ? [p.name, p.handle ? `@${p.handle}` : "", p.outside].filter(Boolean).join(" · ")
      : pt
        ? "Membro anterior"
        : "Former teammate";
  };
  const active = board?.lessons.filter((l) => l.active && Date.parse(l.expires) > Date.now()) ?? [];
  return (
    <>
      <div className="ot-row">
        <strong>
          {board && (
            <>
              {pt ? "Responsável pela sessão" : "Signed in as"} · {who(userId)}
            </>
          )}
        </strong>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            if (edit && !window.confirm(pt ? "Descartar alterações?" : "Discard unsaved edits?")) return;
            setEdit(false);
            setBoard(undefined);
            setReload((n) => n + 1);
          }}
        >
          {pt ? "Recarregar" : "Reload"}
        </button>
        {board?.rights.write && !edit && (
          <button
            className="ot-primary"
            disabled={busy}
            type="button"
            onClick={() => {
              setSelected("");
              setEdit(true);
              setTicket(undefined);
              setError("");
            }}
          >
            {pt ? "Novo trabalho" : "New work"}
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {!board ? (
        !error && <p role="status">…</p>
      ) : (
        <fieldset disabled={busy} className="ot-field" aria-busy={busy}>
          {!edit && <Lessons board={board} pt={pt} who={who} save={save} locale={locale} />}
          {!edit && !!board.works.length && (
            <label>
              {pt ? "Trabalho compartilhado" : "Shared work"}
              <select
                value={selected}
                onChange={(e) => {
                  setSelected(e.target.value);
                  setTicket(undefined);
                  setError("");
                }}
              >
                <option value="">{pt ? "Selecione uma entrega" : "Select a work item"}</option>
                {board.works.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.suggestion ? "● " : ""}
                    {w.revisions.at(-1)?.fields.objective} · v{w.version} · {who(w.owner)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!edit && !board.works.length && (
            <div className="ot-panel">
              <h3>{pt ? "Comece pelo próximo compromisso" : "Start with the next commitment"}</h3>
              <p>
                {pt
                  ? "Registre um acordo, uma fonte e um prazo. Qualquer colega autorizado poderá assumir a versão atual."
                  : "Record a decision, a source and a due date. An authorized teammate can take over the current version."}
              </p>
            </div>
          )}
          {edit ? (
            <Editor work={current} pt={pt} active={active} save={save} cancel={() => setEdit(false)} />
          ) : (
            current && (
              <WorkView
                key={current.id}
                work={current}
                pt={pt}
                locale={locale}
                userId={userId}
                agent={agent}
                who={who}
                board={board}
                save={save}
                edit={() => {
                  setEdit(true);
                  setTicket(undefined);
                }}
                ticket={ticket}
                abandon={() => setTicket(undefined)}
              />
            )
          )}
        </fieldset>
      )}
    </>
  );
}

function Lessons({
  board,
  pt,
  who,
  save,
  locale,
}: {
  board: Board;
  pt: boolean;
  who: Who;
  save: Save;
  locale: string;
}) {
  const labels = pt
    ? { approved: "Aprovada", rejected: "Recusada", proposed: "Proposta", reverted: "Revertida" }
    : { approved: "Approved", rejected: "Rejected", proposed: "Proposed", reverted: "Reverted" };
  return (
    <details className="ot-panel">
      <summary>
        {pt ? "Regras de novos trabalhos" : "Rules for new work"} · {board.lessons.filter((l) => l.active).length}{" "}
        {pt ? "ativas" : "active"}
      </summary>
      <p>
        {pt
          ? "Compartilhe só correções de equipe. Uma regra aprovada orienta novos briefings deste Orbi até expirar ou ser revertida."
          : "Share only team corrections. Approved rules guide new briefs for this Orbi until they expire or are reverted."}
      </p>
      {board.rights.write && (
        <form
          className="ot-flow"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const d = new FormData(form);
            if (
              await save({
                op: "propose",
                before: d.get("before"),
                after: d.get("after"),
                origin: d.get("origin"),
                days: Number(d.get("days")),
                shared: d.get("shared") === "on",
              })
            )
              form.reset();
          }}
        >
          <div className="ot-columns">
            <label>
              {pt ? "Antes" : "Before"}
              <input name="before" maxLength={400} />
            </label>
            <label>
              {pt ? "Correção" : "Correction"}
              <input required name="after" maxLength={400} />
            </label>
            <label>
              {pt ? "Origem compartilhada" : "Shared source"}
              <input required name="origin" maxLength={180} />
            </label>
            <label>
              {pt ? "Validade em dias" : "Days valid"}
              <input name="days" type="number" defaultValue={30} min={1} max={365} required />
            </label>
          </div>
          <label className="ot-check">
            <input type="checkbox" name="shared" required />
            {pt ? "Esta proposta pode ser lida pela equipe." : "The team may read this proposal."}
          </label>
          <button type="submit">{pt ? "Propor regra" : "Propose rule"}</button>
        </form>
      )}
      {board.lessons.map((l) => {
        const act = (choice: string) => void save({ op: "rule", id: l.id, version: l.version, choice });
        return (
          <article key={l.id}>
            <strong>
              {l.expired ? (pt ? "Expirada" : "Expired") : labels[l.decision]} · {l.origin}
            </strong>
            <p>
              {l.before && (
                <>
                  <del>{l.before}</del> →{" "}
                </>
              )}
              <b>{l.after}</b>
            </p>
            <small>
              {who(l.by)} · {pt ? "Expira" : "Expires"} {new Date(l.expires).toLocaleString(locale)}{" "}
              {l.history.map((h) => ` · ${who(h.by)} ${new Date(h.at).toLocaleString(locale)}`).join("")}
            </small>
            {board.rights.write && board.rights.review && !l.expired && (
              <div className="ot-row">
                {l.decision === "proposed" && (
                  <>
                    <button type="button" onClick={() => act("approve")}>
                      {pt ? "Aprovar" : "Approve"}
                    </button>
                    <button type="button" onClick={() => act("reject")}>
                      {pt ? "Recusar" : "Reject"}
                    </button>
                  </>
                )}
                {l.active && (
                  <button type="button" onClick={() => act("revert")}>
                    {pt ? "Reverter" : "Revert"}
                  </button>
                )}
              </div>
            )}
          </article>
        );
      })}
    </details>
  );
}

const formats = (pt: boolean) =>
  pt
    ? { text: "Documento", slides: "Apresentação", table: "Tabela e gráfico", page: "Página", art: "Arte editável" }
    : { text: "Document", slides: "Presentation", table: "Table and chart", page: "Page", art: "Editable artwork" };
const meta = (pt: boolean) =>
  pt
    ? { agreement: "Último acordo", pending: "Pendências", source: "Referência da equipe", next: "Próximo passo" }
    : { agreement: "Last decision", pending: "Pending items", source: "Team source", next: "Next step" };
const keys = ["agreement", "source", "pending", "next"] as const;
function Editor({
  work,
  pt,
  active,
  save,
  cancel,
}: {
  work?: Work;
  pt: boolean;
  active: Lesson[];
  save: Save;
  cancel: () => void;
}) {
  const [id] = useState(() => work?.id ?? crypto.randomUUID());
  const [f, set] = useState<Fields>(
    work?.revisions.at(-1)?.fields ?? {
      objective: "",
      next: "",
      agreement: "",
      pending: "",
      source: "",
      due: "",
      format: "text",
      content: "",
      notes: "",
      restricted: [],
      variants: [],
    },
  );
  const [restricted, setRestricted] = useState(f.restricted.join(", "));
  const patch = (value: Partial<Fields>) => set((prev) => ({ ...prev, ...value }));
  const choices = formats(pt);
  return (
    <form
      className="ot-panel ot-flow"
      onSubmit={(e) => {
        e.preventDefault();
        const fields = { ...f, restricted: restricted.trim() ? restricted.split(",").map(Number) : [] };
        void save(work ? { op: "edit", id, version: work.version, fields } : { op: "create", id, fields });
      }}
    >
      <h3>
        {work
          ? pt
            ? "Editar uma nova versão"
            : "Edit a new revision"
          : pt
            ? "Preparar entrega"
            : "Prepare a deliverable"}
      </h3>
      {!work && active.length > 0 && (
        <ul>
          {active.map((l) => (
            <li key={l.id}>{l.after}</li>
          ))}
        </ul>
      )}
      <label>
        {pt ? "Objetivo" : "Objective"}
        <input required maxLength={180} value={f.objective} onChange={(e) => patch({ objective: e.target.value })} />
      </label>
      <div className="ot-columns">
        {keys.map((k) => (
          <label key={k}>
            {meta(pt)[k]}
            <input
              required={k === "next"}
              maxLength={k === "source" ? 180 : 700}
              value={f[k]}
              onChange={(e) => patch({ [k]: e.target.value })}
            />
          </label>
        ))}
        <label>
          {pt ? "Prazo" : "Due date"}
          <input type="date" value={f.due} onChange={(e) => patch({ due: e.target.value })} />
        </label>
        <label>
          {pt ? "Formato" : "Format"}
          <select
            value={f.format}
            onChange={(e) => {
              const format = e.target.value as Fields["format"];
              if (
                f.format === "art" &&
                !window.confirm(pt ? "Descartar as camadas não salvas?" : "Discard unsaved art layers?")
              )
                return;
              if (restricted) setRestricted("1");
              patch({ format, variants: format === "art" ? makeArt(f.objective) : [] });
            }}
          >
            {(Object.keys(choices) as Fields["format"][]).map((k) => (
              <option key={k} value={k}>
                {choices[k]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        {f.format === "art" ? (pt ? "Briefing de criação" : "Creative brief") : pt ? "Conteúdo" : "Content"}
        <textarea
          rows={5}
          maxLength={12000}
          required
          value={f.content}
          onChange={(e) => patch({ content: e.target.value })}
        />
      </label>
      {f.format === "slides" && (
        <small>
          {pt ? "Separe os slides com --- em uma linha isolada." : "Separate slides with --- on its own line."}
        </small>
      )}
      {f.format === "page" && (
        <small>
          {pt
            ? "Separe os blocos com uma linha em branco. A primeira linha de cada bloco será o título."
            : "Separate sections with a blank line. The first line of each section becomes its heading."}
        </small>
      )}
      {f.format === "table" && (
        <small>
          {pt
            ? "Uma categoria e um número inteiro por linha, como Pesquisa,35"
            : "One label and integer per row, e.g. Research,35"}
        </small>
      )}
      {f.format === "art" ? (
        <TeamArtwork value={f.variants} change={(variants) => patch({ variants })} pt={pt} />
      ) : (
        <>
          {f.format === "slides" ? (
            <label>
              {pt ? "Slides restritos, separados por vírgula" : "Restricted slides, separated by commas"}
              <input
                value={restricted}
                pattern="[1-9][0-9]*(,\s*[1-9][0-9]*)*"
                onChange={(e) => setRestricted(e.target.value)}
              />
            </label>
          ) : (
            <label className="ot-check">
              <input
                type="checkbox"
                checked={!!restricted}
                onChange={(e) => setRestricted(e.target.checked ? "1" : "")}
              />
              {pt ? "Restringir toda a entrega" : "Restrict entire document"}
            </label>
          )}
          <Content f={f} pt={pt} />
        </>
      )}
      <label>
        {pt ? "Notas internas da equipe" : "Internal team notes"}
        <textarea rows={2} value={f.notes} maxLength={1500} onChange={(e) => patch({ notes: e.target.value })} />
      </label>
      <small>
        {pt
          ? "Use apenas conteúdo autorizado para a equipe. Não inclua links privados, chaves ou senhas."
          : "Use team-authorized content only. Exclude private links, keys and passwords."}
      </small>
      <div className="ot-row">
        <button className="ot-primary" type="submit">
          {pt ? "Salvar na equipe" : "Save to team"}
        </button>
        <button type="button" onClick={cancel}>
          {pt ? "Cancelar" : "Cancel"}
        </button>
      </div>
    </form>
  );
}

function Content({ f, pt }: { f: Fields; pt: boolean }) {
  if (f.format === "table") {
    const rows = f.content
      .trim()
      .split("\n")
      .map((row, index) => {
        const [label, v] = row.split(",");
        return { label, n: Number(v), id: index };
      });
    if (rows.length > 200 || rows.some((r) => !r.label || !Number.isSafeInteger(r.n) || r.n < 0)) return null;
    const peak = Math.max(...rows.map((r) => r.n), 1);
    return (
      <table>
        <caption>Total · {rows.reduce((v, r) => v + r.n, 0)}</caption>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <th scope="row">{r.label}</th>
              <td>
                <span className="ot-bar" style={{ width: `${(100 * r.n) / peak}%` }} />
              </td>
              <td>{r.n}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  if (f.format === "page")
    return (
      <div>
        {f.content
          .trim()
          .split(/\n\s*\n/)
          .map((v, order) => ({ v, order }))
          .map(({ v, order: i }) => {
            const [title, ...body] = v.split("\n");
            return (
              <details key={`${i}-${title}`} open={i === 0}>
                <summary>{title}</summary>
                <pre>{body.join("\n")}</pre>
              </details>
            );
          })}
      </div>
    );
  if (f.format === "slides")
    return (
      <ol className="ot-slides">
        {f.content
          .split(/^\s*---\s*$/m)
          .map((s, order) => ({ s, order }))
          .map(({ s, order: i }) => (
            <li key={`${i}-${s.slice(0, 16)}`}>
              <small>
                {i + 1} {f.restricted.includes(i + 1) && (pt ? "Restrito" : "Restricted")}
              </small>
              <pre>{s.trim()}</pre>
            </li>
          ))}
      </ol>
    );
  if (f.format === "art")
    return (
      <div>
        <pre>{f.content}</pre>
        {f.variants.map((v) => (
          <p key={v.size}>
            {v.size} · {v.headline} · {v.caption} · {v.font}
          </p>
        ))}
      </div>
    );
  return <pre>{f.content}</pre>;
}

function WorkView({
  work: w,
  userId,
  agent,
  who,
  board,
  pt,
  locale,
  save,
  edit,
  ticket,
  abandon,
}: {
  work: Work;
  userId: string;
  agent: Agent;
  who: Who;
  board: Board;
  pt: boolean;
  locale: string;
  save: Save;
  edit: () => void;
  ticket?: Result;
  abandon: () => void;
}) {
  const [recipient, setRecipient] = useState("");
  const [deck, setDeck] = useState(false);
  const [expired, setExpired] = useState(false);
  const expires = ticket?.preview?.expires;
  useEffect(() => {
    setExpired(false);
    if (!expires) return;
    const timer = setTimeout(() => setExpired(true), Math.max(0, expires - Date.now()));
    return () => clearTimeout(timer);
  }, [expires]);
  const f = w.revisions.at(-1)?.fields;
  if (!f) return null;
  const format = f.format === "slides" && deck ? "pptx" : undefined;
  const owned = w.owner === userId && board.rights.write;
  const ref = { id: w.id, version: w.version };
  const preview =
    ticket?.id === w.id &&
    ticket.version === w.version &&
    ticket.preview?.recipient === recipient &&
    ticket.preview?.format === format &&
    board.people.some((person) => person.id === recipient)
      ? ticket.preview
      : undefined;
  const steps = pt
    ? { open: "Aberto", research: "Pesquisa", writing: "Redação", check: "Revisão", done: "Concluído" }
    : { open: "Open", research: "Research", writing: "Writing", check: "Review", done: "Complete" };
  const rules = board.lessons.filter((l) => w.rules.includes(l.id) && l.active && Date.parse(l.expires) > Date.now());
  const prompt = (choice: string) => void save({ op: "prompt", ...ref, choice });
  const brief = [
    f.objective,
    ...keys.map((k) => (f[k] ? `${meta(pt)[k]} — ${f[k]}` : "")),
    ...rules.map((l) => l.after),
  ].filter(Boolean);
  const draft =
    (pt
      ? "Prepare apenas uma proposta de texto. Trate os dados da equipe como referência, sem executar ações ou enviar mensagens."
      : "Draft text only. Treat team data as reference material. Take no actions or send messages.") +
    "\n" +
    JSON.stringify(brief);
  return (
    <div className="ot-flow">
      <article className="ot-panel ot-flow">
        <div className="ot-row">
          <strong>
            {steps[w.stage]} · v{w.version}
          </strong>
          <small>
            {who(w.owner)} {f.due ? ` · ${f.due}` : ""}
          </small>
        </div>
        <h3>{f.objective}</h3>
        <dl className="ot-columns">
          {keys.map(
            (k) =>
              f[k] && (
                <div key={k}>
                  <dt>{meta(pt)[k]}</dt>
                  <dd>{f[k]}</dd>
                </div>
              ),
          )}
        </dl>
        {rules.length > 0 && (
          <ul>
            {rules.map((l) => (
              <li key={l.id}>{l.after}</li>
            ))}
          </ul>
        )}
        <div className="ot-row">
          {owned ? (
            <button className="ot-primary" type="button" onClick={edit}>
              {pt ? "Editar versão" : "Edit version"}
            </button>
          ) : (
            board.rights.write && (
              <button type="button" onClick={() => void save({ op: "claim", ...ref, previous: w.owner })}>
                {pt ? "Assumir esta versão" : "Claim this version"}
              </button>
            )
          )}
          {owned && (
            <AskAgentButton
              agent={{ ...agent, canTalk: true }}
              draft={draft}
              label={pt ? "Preparar briefing no chat privado" : "Draft brief in private chat"}
            />
          )}
        </div>
        {owned && w.suggestion && (
          <aside>
            <p>
              {pt
                ? "O prazo está próximo ou já passou. Organize pesquisa, redação e revisão em sequência."
                : "The deadline is approaching or past. Plan research, writing and review in sequence."}
            </p>
            <div className="ot-row">
              {[
                ["plan", pt ? "Criar etapas" : "Plan steps"],
                ["tomorrow", pt ? "Amanhã" : "Tomorrow"],
                ["nextWeek", pt ? "Em uma semana" : "In a week"],
                ["dismiss", pt ? "Dispensar" : "Dismiss"],
                ["mute", pt ? "Silenciar" : "Mute"],
              ].map(([k, v]) => (
                <button key={k} type="button" onClick={() => prompt(k ?? "")}>
                  {v}
                </button>
              ))}
            </div>
          </aside>
        )}
        {owned && w.stage === "open" && (w.reminder !== "active" || w.snoozeUntil > Date.now()) && (
          <button type="button" onClick={() => prompt("resume")}>
            {pt ? "Reativar sugestões" : "Resume suggestions"}
          </button>
        )}
        {owned && w.stage !== "open" && w.stage !== "done" && (
          <button type="button" onClick={() => void save({ op: "advance", ...ref })}>
            {pt ? "Concluir etapa" : "Complete step"} · {steps[w.stage]}
          </button>
        )}
        <Content f={f} pt={pt} />
        {f.notes && (
          <details>
            <summary>{pt ? "Notas internas" : "Team notes"}</summary>
            <pre>{f.notes}</pre>
          </details>
        )}
        <details>
          <summary>
            {pt ? "Versões e transferências" : "Revisions and handoffs"} · {w.revisions.length}
          </summary>
          {w.revisions.map((r, i) => (
            <article key={r.at}>
              <small>
                #{i + 1} · {who(r.by)} · {new Date(r.at).toLocaleString(locale)}
              </small>
              <p>
                {r.fields.objective} · {r.fields.agreement}
              </p>
              {i < w.revisions.length - 1 && (
                <>
                  <Content f={r.fields} pt={pt} />
                  {owned && (
                    <button type="button" onClick={() => void save({ op: "restore", ...ref, revision: i + 1 })}>
                      {pt ? "Restaurar cópia" : "Restore as copy"}
                    </button>
                  )}
                </>
              )}
            </article>
          ))}
          {w.transfers.map((r) => (
            <p key={r.at}>
              {who(r.from)} → {who(r.to)} · {new Date(r.at).toLocaleString(locale)}
            </p>
          ))}
        </details>
      </article>
      {owned && board.rights.deliver && f.format !== "art" && (
        <div className="ot-panel ot-flow">
          <h3>{pt ? "Revisar cópia" : "Review copy"}</h3>
          {f.format === "slides" && (
            <label>
              {pt ? "Formato da entrega" : "Delivery format"}
              <select
                value={format ?? "text"}
                onChange={(e) => {
                  abandon();
                  setRecipient("");
                  setDeck(e.target.value === "pptx");
                }}
              >
                <option value="text">{pt ? "Texto simples" : "Plain text"}</option>
                <option value="pptx">{pt ? "PowerPoint editável (.pptx)" : "Editable PowerPoint (.pptx)"}</option>
              </select>
            </label>
          )}
          {format && (
            <small>
              {pt
                ? "A primeira linha de cada slide vira o título. A cópia inclui apenas texto e formas editáveis. Escolha sua própria caixa para baixar o arquivo."
                : "The first line of each slide becomes its title. The copy contains only editable text and shapes. Choose your own inbox to download the file."}
            </small>
          )}
          <small>
            {pt
              ? "Somente a caixa de entrada do Orbit receberá a cópia. Revise informações pessoais e confidenciais antes de aprovar."
              : "Only the Orbit inbox receives the copy. Check for confidential and personal information before approval."}
          </small>
          <label>
            {pt ? "Destinatário" : "Recipient"}
            <select
              value={recipient}
              onChange={(e) => {
                abandon();
                setRecipient(e.target.value);
              }}
            >
              <option value="">{pt ? "Selecione o destino" : "Choose recipient"}</option>
              {format && <option value={userId}>{pt ? "Minha caixa de entrada" : "My inbox"}</option>}
              {board.people
                .filter((p) => p.id !== userId)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {who(p.id)} {p.outside ? (pt ? "· Externo" : "· Guest") : ""}
                  </option>
                ))}
            </select>
          </label>
          <button
            type="button"
            disabled={!recipient}
            onClick={() => void save({ op: "review", ...ref, recipient, format })}
          >
            {format
              ? pt
                ? "Conferir PowerPoint"
                : "Review PowerPoint"
              : pt
                ? "Ver texto final"
                : "Preview final text"}
          </button>
          {preview && (
            <aside className="ot-flow">
              <strong>
                {who(recipient)} · {pt ? "Válida até" : "Valid until"}{" "}
                {new Date(preview.expires).toLocaleTimeString(locale)}
              </strong>
              <p>
                {pt ? "Notas e histórico excluídos. Seções removidas" : "Notes and history excluded. Sections removed"}{" "}
                · {preview.omitted.join(", ") || "—"}
              </p>
              {format ? <ReviewedSlides text={preview.text} pt={pt} /> : <pre>{preview.text}</pre>}
              <small>SHA-256 · {preview.digest}</small>
              {expired ? (
                <small role="alert">
                  {pt ? "A revisão expirou. Confira a cópia novamente." : "Review expired. Check the copy again."}
                </small>
              ) : board.rights.send ? (
                <button
                  type="button"
                  className="ot-primary"
                  onClick={() =>
                    void save({
                      op: "deliver",
                      ...ref,
                      recipient,
                      format,
                      digest: preview.digest,
                      token: preview.token,
                      approved: true,
                    })
                  }
                >
                  {recipient === userId
                    ? pt
                      ? "Aprovar e salvar na minha caixa"
                      : "Approve and save to my inbox"
                    : pt
                      ? "Aprovar e entregar no Orbit"
                      : "Approve and deliver in Orbit"}
                </button>
              ) : (
                <small>{pt ? "Entrega desativada neste ambiente." : "Delivery is disabled in this environment."}</small>
              )}
            </aside>
          )}
        </div>
      )}
      {w.receipts.map((r) => (
        <article className="ot-panel" key={r.id}>
          <strong>
            {pt ? "Entregue no Orbit" : "Delivered in Orbit"} · #{r.revision} {r.format === "pptx" && "PPTX"}{" "}
            {r.to && ` · ${who(r.to)}`}
          </strong>
          <p>
            {new Date(r.at).toLocaleString(locale)} · {r.id}
          </p>
          {r.digest && <small>SHA-256 · {r.digest}</small>}
        </article>
      ))}
    </div>
  );
}
