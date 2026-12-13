import { type FormEvent, useEffect, useState } from "react";
import { MeetingBrief } from "./MeetingBrief";
import { emptyNotes, type PrivateNotes, previewNotes } from "./meetingNotes";
import { pilotRequest } from "./request";
import "./meetings.css";

type Props = { orgId: string; locale: string };
type Words = (en: string, pt: string) => string;
type Meeting = {
  key: string;
  version: number;
  agentId: string;
  provider: "teams" | "meet" | "zoom";
  startsAt: string;
  state: "review" | "waiting" | "admitted" | "removed" | "left" | "declined" | "cancelled";
  mode: "import" | "rehearsal";
  series: boolean;
  title: string;
  note: PrivateNotes | null;
  reviewedAt: string | null;
};
type Overview = {
  teamEnabled: boolean;
  agents: { name: string; id: string }[];
  meetings: Meeting[];
  inbox: {
    provider: "slack" | "teams";
    agentId: string;
    id: string;
    direct: boolean;
    threadRef: string;
    at: string;
    attachments: boolean;
  }[];
};
type Submit = (data: Record<string, unknown>) => Promise<void>;
const brand = { teams: "Microsoft Teams", zoom: "Zoom", meet: "Google Meet", slack: "Slack" };
const localTime = () => {
  const t = new Date();
  return new Date(t.getTime() - t.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const when = (date: string, locale: string) =>
  new Date(date).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });

function NewMeeting({
  words: t,
  agents,
  submit,
  busy,
}: {
  words: Words;
  agents: Overview["agents"];
  submit: Submit;
  busy: boolean;
}) {
  const [type, setType] = useState("import");
  const [invalid, setInvalid] = useState(false);
  const [date] = useState(localTime);
  const [zone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  function start(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    let link: URL;
    try {
      link = new URL(String(f.get("link")));
    } catch {
      setInvalid(true);
      return;
    }
    if (link.protocol !== "https:" || link.username || link.password) {
      setInvalid(true);
      return;
    }
    const at = new Date(String(f.get("at")));
    if (Number.isNaN(at.getTime())) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    void submit({
      kind: "start",
      title: f.get("title"),
      mode: type,
      link: link.origin + link.pathname,
      agentId: f.get("agentId"),
      startsAt: at.toISOString(),
      series: f.has("series"),
      authorized: f.has("authorized"),
    });
  }
  return (
    <form className="om-card" onSubmit={start}>
      <h3>{t("Start a private record", "Criar um registro privado")}</h3>
      <p>
        {t(
          "Review notes from a past meeting or test admission with a sample. Orbit won’t join a call, record audio or message anyone.",
          "Revise notas de uma reunião anterior ou teste a admissão com um exemplo. O Orbit não entra na chamada, não grava áudio e não envia mensagens.",
        )}
      </p>
      <fieldset disabled={busy}>
        <div className="om-grid">
          <label>
            {t("Mode", "Modo")}
            <select value={type} onChange={(e) => setType(e.target.value)}>
              <option value="import">{t("Past meeting", "Reunião anterior")}</option>
              <option value="rehearsal">{t("Admission rehearsal", "Teste de admissão")}</option>
            </select>
          </label>
          <label>
            Orbi
            <select required name="agentId">
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          {t("Meeting title", "Título da reunião")}
          <input
            name="title"
            required
            maxLength={120}
            autoComplete="off"
            placeholder={t("Campaign review", "Revisão da campanha")}
          />
        </label>
        <label>
          {t("Meet, Teams or Zoom link", "Link do Meet, Teams ou Zoom")}
          <input name="link" type="url" required maxLength={1800} autoComplete="off" placeholder="https://…" />
        </label>
        <small>
          {t(
            "The browser removes query parameters. The server uses the room ID to detect duplicates and stores a fingerprint.",
            "O navegador remove parâmetros da consulta. O servidor usa o identificador da sala para detectar duplicatas e salva uma impressão digital.",
          )}
        </small>
        <label>
          {t("Start time", "Início")} · {zone}
          <input type="datetime-local" required defaultValue={date} name="at" />
        </label>
        <label className="om-check">
          <input type="checkbox" name="series" />
          {t(
            "This is one occurrence of a recurring meeting. Keep other dates separate.",
            "Esta reunião faz parte de uma série. Manter as outras datas separadas.",
          )}
        </label>
        <label className="om-check">
          <input type="checkbox" name="authorized" required />
          {t(
            "I have permission to use this meeting and its notes under my organization’s policy.",
            "Tenho autorização para usar a reunião e as notas de acordo com a política da minha organização.",
          )}
        </label>
        {invalid && (
          <p role="alert">{t("Check the meeting link and start time.", "Confira o link e o horário de início.")}</p>
        )}
        <button type="submit" className="om-primary">
          {type === "import"
            ? t("Prepare notes", "Preparar notas")
            : t("Test the waiting room", "Testar sala de espera")}
        </button>
      </fieldset>
    </form>
  );
}

function Editor({ item, submit, busy, words: t }: { item: Meeting; submit: Submit; busy: boolean; words: Words }) {
  const [note, setNote] = useState(item.note ?? emptyNotes);
  const [authorized, setAuthorized] = useState(false);
  const [status, setStatus] = useState("");
  const [questions, setQuestions] = useState<string[]>([]);
  const [reading, setReading] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  async function importFile(file: File) {
    setReading(true);
    setQuestions([]);
    setAuthorized(false);
    setStatus("");
    try {
      const result = await previewNotes(file);
      setNote(result.note);
      setQuestions(result.questions);
      setStatus(
        String(result.count) +
          t(" excerpts analyzed on this device. ", " trechos analisados neste dispositivo. ") +
          (result.clipped
            ? t("Only selected excerpts are shown. ", "Apenas parte dos trechos foi selecionada. ")
            : "") +
          t("Review names and dates before saving.", "Revise os nomes e as datas antes de salvar."),
      );
    } catch {
      setStatus(
        t(
          "Choose a readable UTF-8 file up to 1 MB in TXT, SRT or VTT format.",
          "Escolha um arquivo UTF-8 válido de até 1 MB em TXT, SRT ou VTT.",
        ),
      );
    } finally {
      setReading(false);
      setConfirmReplace(false);
    }
  }
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void submit({ kind: "save", version: item.version, key: item.key, note, authorized });
  }
  const labels = {
    summary: t("Summary", "Resumo"),
    decisions: t("Decisions", "Decisões"),
    actions: t("Next steps, owners and due dates", "Próximos passos, responsáveis e prazos"),
  };
  const populated = !!(note.summary || note.decisions || note.actions);
  return (
    <form onSubmit={save}>
      <fieldset disabled={busy || reading}>
        <div className="om-import">
          <strong>{t("Transcript or manual notes", "Transcrição ou notas manuais")}</strong>
          <p>
            {t(
              "Choose an authorized export to extract the opening lines, explicit decisions and assignments on this device. The original file stays here.",
              "Escolha uma exportação autorizada para extrair os trechos iniciais, decisões e tarefas explícitas neste dispositivo. O arquivo original fica aqui.",
            )}
          </p>
          {populated && !confirmReplace ? (
            <button type="button" onClick={() => setConfirmReplace(true)}>
              {t("Replace draft with a file", "Substituir rascunho por um arquivo")}
            </button>
          ) : (
            <label>
              {t("Local file · VTT, TXT, SRT · up to 1 MB", "Arquivo local · VTT, TXT, SRT · até 1 MB")}
              <input
                type="file"
                accept=".vtt,.txt,.srt"
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = "";
                  if (file) void importFile(file);
                }}
              />
            </label>
          )}
          <output aria-live="polite">{reading ? t("Reading file…", "Lendo arquivo…") : status}</output>
        </div>
        {!!questions.length && (
          <details className="om-import">
            <summary>
              {t(
                "Questions and Orbi mentions · only on this device",
                "Perguntas e menções ao Orbi · somente neste dispositivo",
              )}
            </summary>
            <p>
              {t(
                "Excluded from saved notes. No replies will be sent.",
                "Fora das notas salvas. Nenhuma resposta será enviada.",
              )}
            </p>
            <ul>
              {[...new Set(questions)].map((question) => (
                <li key={question}>{question}</li>
              ))}
            </ul>
          </details>
        )}
        {(["summary", "decisions", "actions"] as const).map((field) => (
          <label key={field}>
            {labels[field]}
            <textarea
              rows={field === "summary" ? 4 : 3}
              maxLength={field === "summary" ? 4000 : 2500}
              required={field === "summary"}
              value={note[field]}
              onChange={(e) => {
                setAuthorized(false);
                setNote({ ...note, [field]: e.target.value });
              }}
            />
          </label>
        ))}
        <label className="om-check">
          <input required type="checkbox" checked={authorized} onChange={(e) => setAuthorized(e.target.checked)} />
          {t(
            "Save the reviewed text and file fingerprint to my private workspace view. I have permission to store these details.",
            "Salvar o texto revisado e a impressão digital do arquivo na minha área privada do workspace. Tenho autorização para guardar esses dados.",
          )}
        </label>
        <button type="submit" className="om-primary" disabled={!authorized || !note.summary.trim()}>
          {t("Save private notes", "Salvar notas privadas")}
        </button>
      </fieldset>
    </form>
  );
}

function MeetingPanel({
  item,
  orgId,
  teamEnabled,
  submit,
  busy,
  words: t,
  locale,
  agent,
}: {
  item: Meeting;
  submit: Submit;
  busy: boolean;
  words: Words;
  locale: string;
  agent: string;
  orgId: string;
  teamEnabled: boolean;
}) {
  const [erasing, setErasing] = useState(false);
  const labels = {
    review: t("Review", "Revisão"),
    waiting: t("Waiting", "Aguardando"),
    admitted: t("Admitted", "Admitido"),
    removed: t("Removed", "Removido"),
    declined: t("Declined", "Recusado"),
    left: t("Left", "Saiu"),
    cancelled: t("Cancelled", "Cancelado"),
  };
  const op = (command: string) => void submit({ kind: "change", key: item.key, version: item.version, command });
  return (
    <article className="om-card">
      <small>
        {brand[item.provider]} · {agent} · v{item.version}
      </small>
      <h3>{item.title}</h3>
      <p>
        {when(item.startsAt, locale)} · {item.series ? t("One occurrence", "Uma ocorrência") : t("One-time", "Avulsa")}
      </p>
      {item.mode === "rehearsal" && (
        <div className="om-rehearsal">
          <strong>
            {t("Rehearsal", "Simulação")} · {labels[item.state]}
          </strong>
          <p>
            {t(
              "Only this test changes. No live transcription, audio, meeting chat or invitations.",
              "Somente este teste será alterado. Sem transcrição ao vivo, áudio, chat ou convites.",
            )}
          </p>
          <div className="om-line">
            {item.state === "waiting" && (
              <>
                <button type="button" disabled={busy} className="om-primary" onClick={() => op("admit")}>
                  {t("Admit", "Admitir")}
                </button>
                <button type="button" disabled={busy} onClick={() => op("decline")}>
                  {t("Deny entry", "Recusar entrada")}
                </button>
                <button type="button" disabled={busy} onClick={() => op("cancel")}>
                  {t("Cancel", "Cancelar")}
                </button>
              </>
            )}
            {item.state === "admitted" && (
              <>
                <button type="button" disabled={busy} onClick={() => op("leave")}>
                  {t("Leave", "Sair")}
                </button>
                <button type="button" disabled={busy} onClick={() => op("remove")}>
                  {t("Remove Orbi", "Remover Orbi")}
                </button>
              </>
            )}
          </div>
        </div>
      )}
      {item.reviewedAt && (
        <small>
          {t("Last saved", "Salvo em")} · {when(item.reviewedAt, locale)}
        </small>
      )}
      {item.state === "review" || item.state === "admitted" ? (
        <Editor words={t} submit={submit} busy={busy} item={item} />
      ) : (
        item.note && (
          <div className="om-copy">
            <p>{item.note.summary}</p>
            <p>{item.note.decisions}</p>
            <p>{item.note.actions}</p>
          </div>
        )
      )}
      {teamEnabled && item.mode === "import" && item.reviewedAt && (
        <MeetingBrief busy={busy} orgId={orgId} agentId={item.agentId} agent={agent} words={t} />
      )}
      <div className="om-line">
        {erasing ? (
          <>
            <p>
              {t(
                "Erase these notes permanently? The same occurrence cannot be reopened.",
                "Apagar as notas em definitivo? Esta ocorrência não poderá ser reaberta.",
              )}
            </p>
            <button type="button" disabled={busy} onClick={() => setErasing(false)}>
              {t("Keep", "Manter")}
            </button>
            <button type="button" className="om-danger" disabled={busy} onClick={() => op("erase")}>
              {t("Erase permanently", "Apagar em definitivo")}
            </button>
          </>
        ) : (
          <button type="button" className="om-danger" disabled={busy} onClick={() => setErasing(true)}>
            {t("Delete record", "Excluir registro")}
          </button>
        )}
      </div>
    </article>
  );
}
function MeetingsWorkspace({ orgId, locale }: Props) {
  const pt = locale.toLowerCase().startsWith("pt");
  const t: Words = (en, br) => (pt ? br : en);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [selection, setSelection] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a manual refresh intentionally reruns the request
  useEffect(() => {
    const ac = new AbortController();
    setBusy(true);
    setError("");
    pilotRequest<Overview>(orgId, "meetings", undefined, ac.signal)
      .then((data) => {
        if (!ac.signal.aborted) setOverview(data);
      })
      .catch(() => {
        if (!ac.signal.aborted) {
          setOverview(null);
          setError("load");
        }
      })
      .finally(() => {
        if (!ac.signal.aborted) setBusy(false);
      });
    return () => ac.abort();
  }, [orgId, refresh]);
  async function submit(body: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const result = await pilotRequest<{ key: string; repeated: boolean }>(orgId, "meetings", body);
      const next = await pilotRequest<Overview>(orgId, "meetings");
      setOverview(next);
      setSelection(body.command === "erase" ? "" : result.key);
      setNotice(
        result.repeated
          ? t("Already recorded. No duplicate created.", "Já registrado. Nenhuma duplicata criada.")
          : body.command === "erase"
            ? t("Record deleted.", "Registro excluído.")
            : body.kind === "save"
              ? t("Private notes saved.", "Notas privadas salvas.")
              : t("Record updated.", "Registro atualizado."),
      );
    } catch (e) {
      const failure = e as { code?: string; status?: number };
      if (failure.status === 403 || failure.status === 401) setOverview(null);
      setError(failure.code ?? "save");
    } finally {
      setBusy(false);
    }
  }
  const messages: Record<string, string> = {
    load: t(
      "Couldn’t load your records. Check your access and try again.",
      "Falha ao carregar registros. Verifique o acesso e tente de novo.",
    ),
    "meeting.closed": t(
      "This rehearsal has ended. Refresh for the latest version.",
      "Este teste terminou. Atualize para ver a versão atual.",
    ),
    "meeting.version": t(
      "A newer version exists. Copy your edits before refreshing.",
      "Uma versão mais nova está disponível. Copie suas edições antes de atualizar.",
    ),
    "meeting.unavailable": t("This occurrence is unavailable.", "Esta ocorrência está indisponível."),
    "meeting.link": t("Check the Meet, Teams or Zoom meeting link.", "Confira o link do Meet, Teams ou Zoom."),
    "meeting.future": t(
      "Choose a past start time for imported notes.",
      "Escolha uma data anterior para as notas importadas.",
    ),
    "meeting.sensitive": t(
      "Remove credentials, passcodes or invisible characters.",
      "Remova credenciais, códigos de acesso ou caracteres invisíveis.",
    ),
  };
  const selected = overview?.meetings.find((item) => item.key === selection);
  const agentName = (id: string) => overview?.agents.find((a) => a.id === id)?.name ?? "Orbi";
  const select = (key: string) => {
    setSelection(key);
    setNotice("");
    setError("");
  };
  return (
    <section className="orbit-meetings" aria-busy={busy} aria-label={t("Meeting records", "Registros de reuniões")}>
      <div className="om-head">
        <div>
          <h2>{t("Meeting notes", "Notas de reuniões")}</h2>
          <p>
            {t(
              "Private review · Manual import · No live connection",
              "Revisão privada · Importação manual · Sem conexão ao vivo",
            )}
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setNotice("");
            setRefresh((v) => v + 1);
          }}
        >
          {t("Refresh", "Atualizar")}
        </button>
      </div>
      {error && (
        <p role="alert">
          {messages[error] ??
            t(
              "Unable to verify the change. Refresh before retrying.",
              "Não foi possível confirmar a alteração. Atualize antes de tentar novamente.",
            )}
        </p>
      )}
      <output aria-live="polite">{busy ? t("Working…", "Processando…") : notice}</output>
      {overview && (
        <div className="om-shell">
          <aside>
            <button type="button" disabled={busy} aria-pressed={!selected} onClick={() => select("")}>
              {t("+ New record", "+ Novo registro")}
            </button>
            {overview.meetings.length > 0 && <small>{t("Recent meetings", "Reuniões recentes")}</small>}
            <div className="om-list">
              {overview.meetings.map((item) => (
                <button
                  type="button"
                  key={item.key}
                  disabled={busy}
                  aria-pressed={selection === item.key}
                  onClick={() => select(item.key)}
                >
                  <strong>{item.title}</strong>
                  <small>
                    {item.mode === "rehearsal" ? t("Test · ", "Teste · ") : ""}
                    {brand[item.provider]} · {when(item.startsAt, locale)}
                  </small>
                </button>
              ))}
            </div>
          </aside>
          {selected ? (
            <MeetingPanel
              key={`${selected.key}-${selected.version}`}
              item={selected}
              orgId={orgId}
              teamEnabled={overview.teamEnabled}
              words={t}
              busy={busy}
              submit={submit}
              locale={locale}
              agent={agentName(selected.agentId)}
            />
          ) : overview.agents.length ? (
            <NewMeeting words={t} busy={busy} agents={overview.agents} submit={submit} />
          ) : (
            <p>
              {t(
                "You need access to a workspace Orbi to create records.",
                "É preciso acesso a um Orbi do workspace para criar registros.",
              )}
            </p>
          )}
        </div>
      )}
      {!!overview?.inbox.length && (
        <section className="om-card">
          <h3>{t("Channel receipts", "Recebimentos por canal")}</h3>
          <p>
            {t(
              "Only routing metadata is retained. No files or messages were retrieved or sent.",
              "Somente dados de roteamento são mantidos. Nenhum arquivo ou mensagem foi buscado ou enviado.",
            )}
          </p>
          {overview.inbox.map((r) => (
            <div key={r.id} className="om-line">
              <strong>
                {brand[r.provider]} · {agentName(r.agentId)}
              </strong>
              <span>
                {r.direct ? t("Private", "Privado") : t("Mention", "Menção")} · {r.threadRef}
              </span>
              <small>
                {when(r.at, locale)} {r.attachments ? t("· Attachment withheld", "· Anexo retido") : ""}
              </small>
            </div>
          ))}
        </section>
      )}
    </section>
  );
}

export function Meetings(props: Props) {
  return <MeetingsWorkspace key={props.orgId} {...props} />;
}
