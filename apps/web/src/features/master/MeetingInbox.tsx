import { useEffect, useRef, useState } from "react";
import { pilotRequest } from "./request";

type Words = (en: string, pt: string) => string;
type Source = { agentId: string; provider: "slack" | "teams" };
type Scope = { scope: string; version: number };
type Link = Source & Scope & { expiresAt: string | null; groups: number };
type Status = "new" | "prepared" | "approved";
type Receipt = Source & {
  id: string;
  direct: boolean;
  threadRef: string;
  at: string;
  attachments: boolean;
  review?: Scope & { status: Status; expiresAt: string };
};
export type Inbox = { inbox: Receipt[]; reviewLinks?: Link[] };
type Props = Inbox & {
  orgId: string;
  locale: string;
  words: Words;
  agentName: (id: string) => string;
  refresh: () => void;
};
type Result = {
  version: number;
  sent: false;
  state: string;
  threadRef?: string;
  text?: string;
  draft?: string;
  digest?: string;
  proof?: string;
  reviewUntil?: string;
  expiresAt?: string;
};
type Opened = {
  id: string;
  version: number;
  text: string;
  draft: string;
  expiresAt: string;
  approved: boolean;
  preview?: { proof: string; digest: string; until: string };
};
const brand = { slack: "Slack", teams: "Microsoft Teams" };

export function MeetingInbox({ inbox, reviewLinks = [], words: t, orgId, agentName, locale, refresh }: Props) {
  const [pending, setPending] = useState(false),
    [mark, setMark] = useState(""),
    [error, setError] = useState("");
  const [opened, setOpened] = useState<Opened>();
  const [accepted, setAccepted] = useState(false);
  const active = useRef<AbortController | null>(null);
  const stamp = (date: string) => new Date(date).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });
  const label = (source: Source) => brand[source.provider] + " · " + agentName(source.agentId);
  const clear = () => {
    active.current?.abort();
    active.current = null;
    setOpened(undefined);
    setMark("");
    setPending(false);
    setAccepted(false);
  };
  useEffect(
    () => () => {
      active.current?.abort();
    },
    [],
  );
  const expiry = opened
    ? Math.min(Date.parse(opened.expiresAt), opened.preview ? Date.parse(opened.preview.until) : Infinity)
    : null;
  useEffect(() => {
    if (expiry === null) return;
    const delay = Math.max(0, Math.min(expiry - Date.now(), 300_000));
    const close = () => {
      active.current?.abort();
      active.current = null;
      setOpened(undefined);
      setAccepted(false);
      setPending(false);
      setMark("");
    };
    const expire = setTimeout(close, delay);
    const hide = () => {
      if (document.hidden) close();
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      clearTimeout(expire);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [expiry]);

  async function run(body: Record<string, unknown>, onDone: (v: Result) => void) {
    if (active.current) return;
    const ac = new AbortController();
    active.current = ac;
    setPending(true);
    setAccepted(false);
    setError("");
    try {
      const result = await pilotRequest<Result>(orgId, "meetings/inbox", body, ac.signal);
      if (ac.signal.aborted) return;
      if (result.sent !== false) throw new Error();
      onDone(result);
    } catch (e) {
      if (!ac.signal.aborted) {
        const code = (e as { code?: string }).code;
        if (code === "channel.sensitive")
          setError(t("Remove credentials and hidden characters.", "Remova credenciais e caracteres invisíveis."));
        else {
          clear();
          setError(
            t(
              "Access, consent or the version may have changed. Refresh to check.",
              "O acesso, a autorização ou a versão pode ter mudado. Atualize para conferir.",
            ),
          );
        }
      }
    } finally {
      if (active.current === ac) {
        active.current = null;
        setPending(false);
      }
    }
  }
  function reset() {
    clear();
    refresh();
  }
  const plan = (key: string) => {
    clear();
    setError("");
    setMark(key);
  };
  if (!inbox.length && !reviewLinks.length) return null;
  return (
    <section className="om-card" aria-label={t("Channel inbox", "Caixa de entrada dos canais")}>
      <div className="om-head">
        <h3>{t("Channel inbox", "Caixa de entrada dos canais")}</h3>
        <button type="button" onClick={reset} disabled={pending}>
          {t("Refresh inbox", "Atualizar caixa")}
        </button>
      </div>
      <p>
        {reviewLinks.length
          ? t(
              "Only your own linked messages can appear here. Attachments stay with the provider. Approval saves a private draft. No message is sent.",
              "Somente suas próprias mensagens vinculadas aparecem aqui. Os anexos ficam com o provedor. Aprovar salva um rascunho privado. Nenhuma mensagem é enviada.",
            )
          : t(
              "Only routing metadata is retained. No files or messages were retrieved or sent.",
              "Somente dados de roteamento são mantidos. Nenhum arquivo ou mensagem foi buscado ou enviado.",
            )}
      </p>
      {reviewLinks.map((link) => {
        const enabled = !!link.expiresAt;
        return (
          <div className="om-import" key={link.scope}>
            <strong>
              {label(link)} · {link.scope.slice(-8)}
            </strong>
            <small>
              {t(
                "Direct messages and mentions in approved conversations",
                "Mensagens diretas e menções em conversas autorizadas",
              )}{" "}
              ({link.groups})
            </small>
            {link.expiresAt && (
              <small>
                {t("Private review until ", "Revisão privada até ")}
                {stamp(link.expiresAt)}
              </small>
            )}
            {mark !== link.scope ? (
              <button type="button" disabled={pending} onClick={() => plan(link.scope)}>
                {enabled
                  ? t("Stop and erase private text", "Parar e apagar textos privados")
                  : t("Set up private review", "Configurar revisão privada")}
              </button>
            ) : (
              <>
                <label className="om-check">
                  <input
                    type="checkbox"
                    checked={accepted}
                    disabled={pending}
                    onChange={(e) => setAccepted(e.target.checked)}
                  />
                  {enabled
                    ? t(
                        "Erase all retained channel text and drafts for this connection. Routing metadata stays.",
                        "Apagar os textos e rascunhos desta conexão. Os dados de roteamento permanecem.",
                      )
                    : t(
                        "I have permission to store future text from my linked account for private review for up to 24 hours. Records are encrypted. Only metadata is kept after I withdraw.",
                        "Tenho autorização para armazenar o texto de novas mensagens da minha conta vinculada para revisão privada por até 24 horas. Os registros são criptografados. Ao revogar, ficam só os metadados.",
                      )}
                </label>
                <div className="om-line">
                  <button
                    type="button"
                    disabled={!accepted || pending}
                    onClick={() =>
                      void run(
                        {
                          op: enabled ? "withdraw" : "enable",
                          scope: link.scope,
                          version: link.version,
                          authorized: true,
                        },
                        reset,
                      )
                    }
                  >
                    {enabled
                      ? t("Confirm erasure", "Confirmar exclusão")
                      : t("Allow private review", "Permitir revisão privada")}
                  </button>
                  <button type="button" disabled={pending} onClick={clear}>
                    {t("Cancel", "Cancelar")}
                  </button>
                </div>
              </>
            )}
          </div>
        );
      })}
      {error && <p role="alert">{error}</p>}
      {inbox.map((r) => {
        const current = opened?.id === r.id ? opened : undefined;
        const scope = r.review?.scope;
        const base = { scope, id: r.id, version: current?.version ?? r.review?.version };
        const state = current?.approved ? "approved" : r.review?.status;
        const preview = current?.preview;
        return (
          <article className="om-import" key={r.id}>
            <strong>
              {label(r)} · {r.direct ? t("Private", "Privado") : t("Mention", "Menção")} · {r.threadRef}
            </strong>
            <small>
              {stamp(r.at)} {r.attachments ? t("· Attachment withheld", "· Anexo retido") : ""}
            </small>
            {state && (
              <small>
                {state === "approved"
                  ? t("Approved locally. Nothing sent.", "Aprovado localmente. Nada foi enviado.")
                  : state === "prepared"
                    ? t("Private draft", "Rascunho privado")
                    : t("Ready for review", "Disponível para revisão")}
              </small>
            )}
            {scope && !current && (
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  plan("");
                  void run({ ...base, op: "open" }, (data) => {
                    if (!data.text || !data.expiresAt || data.threadRef !== r.threadRef || document.hidden)
                      throw new Error();
                    setOpened({
                      id: r.id,
                      version: data.version,
                      text: data.text,
                      draft: data.draft ?? "",
                      approved: data.state === "approved",
                      expiresAt: data.expiresAt,
                    });
                  });
                }}
              >
                {t("Review privately", "Revisar em privado")}
              </button>
            )}
            {current && (
              <>
                <small>
                  {t(
                    "External message · Review the source before acting",
                    "Mensagem externa · Verifique a origem antes de agir",
                  )}
                </small>
                <div className="om-copy">
                  <p dir="auto">{current.text}</p>
                </div>
                {preview || current.approved ? (
                  <>
                    <strong>{t("Your private reply", "Sua resposta privada")}</strong>
                    <div className="om-copy">
                      <p dir="auto">{current.draft}</p>
                    </div>
                    {preview && (
                      <>
                        <small>
                          {t("Review expires ", "A revisão expira em ")}
                          {stamp(preview.until)}
                        </small>
                        <label className="om-check">
                          <input
                            type="checkbox"
                            disabled={pending}
                            checked={accepted}
                            onChange={(e) => setAccepted(e.target.checked)}
                          />
                          {t(
                            "I checked this exact text and its thread. Approve the draft locally.",
                            "Conferi este texto e a conversa de origem. Aprovar o rascunho localmente.",
                          )}
                        </label>
                        <div className="om-line">
                          <button
                            type="button"
                            className="om-primary"
                            disabled={pending || !accepted}
                            onClick={() =>
                              void run(
                                {
                                  ...base,
                                  op: "approve",
                                  proof: preview.proof,
                                  digest: preview.digest,
                                  authorized: true,
                                },
                                (result) => {
                                  if (result.state !== "approved" || result.threadRef !== r.threadRef)
                                    throw new Error();
                                  setOpened({
                                    ...current,
                                    approved: true,
                                    version: result.version,
                                    preview: undefined,
                                  });
                                },
                              )
                            }
                          >
                            {t("Approve draft", "Aprovar rascunho")}
                          </button>
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => {
                              setOpened({ ...current, preview: undefined });
                              setAccepted(false);
                            }}
                          >
                            {t("Edit", "Editar")}
                          </button>
                        </div>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <label>
                      {t("Write a private reply", "Escrever uma resposta privada")}
                      <textarea
                        disabled={pending}
                        autoComplete="off"
                        maxLength={2300}
                        rows={3}
                        value={current.draft}
                        onChange={(e) => setOpened({ ...current, draft: e.target.value })}
                      />
                    </label>
                    <button
                      type="button"
                      disabled={pending || !current.draft.trim()}
                      onClick={() =>
                        void run({ ...base, op: "prepare", draft: current.draft }, (result) => {
                          if (
                            result.state !== "prepared" ||
                            !result.draft ||
                            !result.digest ||
                            !result.proof ||
                            !result.reviewUntil ||
                            result.threadRef !== r.threadRef
                          )
                            throw new Error();
                          setOpened({
                            ...current,
                            version: result.version,
                            draft: result.draft,
                            preview: { digest: result.digest, proof: result.proof, until: result.reviewUntil },
                          });
                        })
                      }
                    >
                      {t("Save and review draft", "Salvar e revisar rascunho")}
                    </button>
                  </>
                )}
                <div className="om-line">
                  <button type="button" onClick={reset}>
                    {t("Close private view", "Fechar revisão privada")}
                  </button>
                  {mark === r.id ? (
                    <>
                      <button
                        type="button"
                        className="om-danger"
                        disabled={pending}
                        onClick={() => void run({ ...base, op: "erase", authorized: true }, reset)}
                      >
                        {t("Confirm permanent erasure", "Confirmar exclusão permanente")}
                      </button>
                      <button type="button" disabled={pending} onClick={() => setMark("")}>
                        {t("Keep", "Manter")}
                      </button>
                    </>
                  ) : (
                    <button type="button" disabled={pending} onClick={() => setMark(r.id)}>
                      {t("Erase message and draft", "Apagar mensagem e rascunho")}
                    </button>
                  )}
                </div>
              </>
            )}
          </article>
        );
      })}
    </section>
  );
}
