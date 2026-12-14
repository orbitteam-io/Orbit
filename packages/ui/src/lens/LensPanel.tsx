import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Compare } from "./CellComparison";
import { Crop, discardCanvas } from "./Crop";
import { csvRange, csvRows } from "./csv";
import { Lookup } from "./Lookup";
import { type LensRecord, type LensSource, moveItem, type Observation, selectionFits } from "./selection";

export interface LensConnection {
  origin: string;
  preferenceScope?: readonly [string, string, string];
  request: (signal: AbortSignal, body?: string, delta?: (text: string) => void) => Promise<unknown>;
  capture?: () => Promise<HTMLCanvasElement>;
  chrome?: (links: string[]) => Promise<string>;
}
interface Destination {
  org: string;
  account: string;
  agents: { target: string; name: string; model: string; provider: string }[];
  links: string[];
}
interface Props {
  localOnly?: boolean;
  connection: LensConnection;
  locale: string;
  onBrief?: (text: string) => void;
  onExport?: (orbi: string, text: string) => void;
  onDining?: (request: string) => void;
  onClose?: () => void;
  children?: ReactNode;
}
const TTL = 5 * 60_000;
async function openImage(file: File) {
  if (!["image/jpeg", "image/webp", "image/png"].includes(file.type) || file.size > 12_000_000) throw new Error();
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width * bitmap.height > 36_000_000) throw new Error();
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error();
    context.drawImage(bitmap, 0, 0);
    return canvas;
  } finally {
    bitmap.close();
  }
}
const letter = (i: number) => String.fromCharCode(65 + i);

/** Mount with a key per account, origin and workspace. The panel owns the entire
 * conversation. Editing content drops previous answers so no redacted text can
 * reach the next call indirectly. Only the explicitly pinned destination hash may persist. */
export function LensPanel({ localOnly, connection, locale, onClose, onDining, onBrief, onExport, children }: Props) {
  const { capture, chrome } = connection;
  const pt = locale.startsWith("pt");
  const t = (en: string, br: string) => (pt ? br : en);
  const [items, setItems] = useState<(Observation & { id: number })[]>([]);
  const sequence = useRef(0);
  const [question, setQuestion] = useState("");
  const [pref, setPref] = useState({ key: "", saved: "" });
  function pin(value: string) {
    if (!pref.key || !valid() || (value && !/^[a-f0-9]{64}$/.test(value))) return;
    try {
      if (value) window.localStorage.setItem(pref.key, value);
      else window.localStorage.removeItem(pref.key);
      setPref({ ...pref, saved: value });
    } catch {
      setProblem(t("Preference unavailable on this device.", "Preferência indisponível neste dispositivo."));
    }
  }
  const [target, setTarget] = useState("");
  const [history, setHistory] = useState<{ id: number; question: string; answer: string }[]>([]);
  const [options, setOptions] = useState<Destination>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [partial, setPartial] = useState("");
  const [sourceSession, setSourceSession] = useState(0);
  const records = items.flatMap((i) => (i.kind === "record" ? [i.record] : []));
  const [draft, setDraft] = useState<string>();
  const [crop, setCrop] = useState<HTMLCanvasElement>();
  const [table, setTable] = useState<string[][]>();
  const [range, setRange] = useState("");
  const cells = table ? csvRange(table, range) : null;
  const source = useRef<HTMLCanvasElement | undefined>(undefined);
  const active = useRef<AbortController | undefined>(undefined);
  const until = useRef<number>(0);
  const agent = options?.agents.find((a) => a.target === target);
  const generic = t(
    "Couldn’t complete this review. Check your access and model connection before trying again.",
    "Não foi possível concluir. Confira seu acesso e a conexão com o modelo antes de tentar outra vez.",
  );
  const expired = t(
    "Session expired. Your local preview was discarded.",
    "Sessão expirada. A prévia local foi descartada.",
  );
  const touch = () => {
    if (!until.current) until.current = Date.now() + TTL;
  };
  const stop = useCallback(() => {
    active.current?.abort();
    active.current = undefined;
    if (source.current) discardCanvas(source.current);
    source.current = undefined;
  }, []);
  const reset = useCallback(() => {
    stop();
    until.current = 0;
    setOptions(undefined);
    setPartial("");
    setItems([]);
    setHistory([]);
    setTarget("");
    setPref({ key: "", saved: "" });
    setQuestion("");
    setDraft(undefined);
    setProblem("");
    setBusy(false);
    setCrop(undefined);
    setTable(undefined);
    setRange("");
  }, [stop]);
  const valid = useCallback(() => {
    if (until.current && Date.now() >= until.current) {
      reset();
      setProblem(expired);
      return false;
    }
    return true;
  }, [reset, expired]);
  // TTL is absolute, including when the computer sleeps and timers are suspended.
  useEffect(() => {
    const check = () => valid();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        reset();
        onClose?.();
      }
    };
    const leave = () => reset();
    const timer = setInterval(check, 1000);
    window.addEventListener("pagehide", leave);
    window.addEventListener("focus", check);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      clearInterval(timer);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("focus", check);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [valid, onClose, reset]);
  useEffect(() => stop, [stop]);
  function change(next: (Observation & { id?: number })[]) {
    if (!valid()) return;
    touch();
    setItems(next.map((item) => ({ ...item, id: item.id ?? ++sequence.current })));
    setHistory([]);
    setDraft(undefined);
    setProblem("");
  }
  async function run<T>(
    read: (signal: AbortSignal) => Promise<T>,
    apply: (value: T) => void,
    error = generic,
    dispose?: (value: T) => void,
  ) {
    if (!valid() || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    touch();
    setBusy(true);
    setProblem("");
    try {
      const value = await read(controller.signal);
      if (controller.signal.aborted || !valid()) {
        dispose?.(value);
        return;
      }
      apply(value);
    } catch {
      if (!controller.signal.aborted) setProblem(error);
    } finally {
      if (active.current === controller) {
        active.current = undefined;
        setBusy(false);
        setPartial("");
      }
    }
  }
  function image(read: () => Promise<HTMLCanvasElement>) {
    void run(
      read,
      (value) => {
        source.current = value;
        setCrop(value);
      },
      t(
        "No image acquired. Allow screen selection in your system settings or choose a small local PNG, JPEG or WebP.",
        "Nenhuma imagem capturada. Verifique a permissão de captura do sistema ou escolha um arquivo PNG, JPEG ou WebP pequeno.",
      ),
      discardCanvas,
    );
  }
  function load() {
    void run(
      async (signal) => {
        const value = (await connection.request(signal)) as Destination;
        let key = "",
          saved = "";
        if (connection.preferenceScope) {
          try {
            const bytes = await crypto.subtle.digest(
              "SHA-256",
              new TextEncoder().encode(JSON.stringify(connection.preferenceScope)),
            );
            key =
              "orbit.lens.preferred." +
              Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, "0")).join("");
            saved = window.localStorage.getItem(key) ?? "";
          } catch {
            key = "";
          }
        }
        return { value, key, saved };
      },
      ({ value, key, saved }) => {
        if (!Array.isArray(value?.agents)) throw new Error();
        setOptions(value);
        setPref({ key, saved });
        setTarget(
          saved ? (value.agents.some((a) => a.target === saved) ? saved : "") : (value.agents[0]?.target ?? ""),
        );
        setHistory([]);
        setDraft(undefined);
      },
    );
  }
  function dropRecords() {
    setItems((old) => old.filter((x) => x.kind !== "record"));
    setHistory([]);
    setDraft(undefined);
    setSourceSession((n) => n + 1);
  }
  function lookup(kind: LensSource, query: string, show: (rows: LensRecord[]) => void) {
    if (!agent) return;
    void run(
      async (signal) => {
        try {
          const found = (await connection.request(
            signal,
            JSON.stringify({ mode: "lookup", target: agent.target, source: kind, query }),
          )) as { results: LensRecord[] };
          if (!Array.isArray(found.results)) throw new Error();
          return found.results;
        } catch (e) {
          if (!signal.aborted) dropRecords();
          throw e;
        }
      },
      show,
      t(
        "Source unavailable. Check your access and the Orbi's permissions.",
        "Fonte indisponível. Verifique seu acesso e as permissões do Orbi.",
      ),
    );
  }
  function ask() {
    if (!valid() || !agent || !selectionFits(items) || !question.trim() || crop) return;
    const body = JSON.stringify({
      target: agent.target,
      question,
      items: items.map((item) =>
        item.kind === "record" ? { kind: item.kind, ref: item.record.ref } : { kind: item.kind, data: item.data },
      ),
      history: history.map(({ question, answer }) => ({ question, answer })),
    });
    void run(
      async (signal) => {
        // Revalidate without observations first. No retry if identity, account or model changed.
        try {
          const fresh = (await connection.request(signal)) as Destination;
          if (
            !valid() ||
            signal.aborted ||
            fresh.account !== options?.account ||
            fresh.org !== options?.org ||
            !fresh.agents.some((a) => a.target === agent.target)
          ) {
            if (!signal.aborted) {
              reset();
              setProblem(t("Destination changed. Review again.", "O destino mudou. Confira novamente."));
            }
            return;
          }
          return (await connection.request(signal, body, (text) => {
            if (!signal.aborted && valid()) setPartial((old) => (old + text).slice(0, 8000));
          })) as { answer: string };
        } catch (e) {
          if (!signal.aborted && records.length) dropRecords();
          throw e;
        }
      },
      (value) => {
        if (!value?.answer) throw new Error();
        setHistory([...history, { id: ++sequence.current, question, answer: value.answer }].slice(-3));
        setQuestion("");
        setDraft(undefined);
      },
      records.length
        ? t(
            "Source review stopped. Recheck access and select the current excerpts again. A submitted model request may incur charges.",
            "Revisão interrompida. Confira o acesso e escolha os trechos atuais novamente. Uma chamada de IA enviada pode gerar custos.",
          )
        : generic,
    );
  }
  const clip = t("Text", "Texto");
  const prompt = t("What would you like to check?", "O que você quer conferir?");
  return (
    <section className="orbit-lens-panel" aria-label="Orbit Lens">
      <div className="ol-row">
        <strong>Orbit Lens</strong>
        <span className="ol-chip">{t("Read only", "Somente leitura")}</span>
        <button
          className="ol-end"
          type="button"
          onClick={() => {
            reset();
            onClose?.();
          }}
        >
          {onClose ? t("Close", "Fechar") : t("Clear", "Limpar")} · Esc
        </button>
      </div>
      {children}
      {problem && <p role="alert">{problem}</p>}
      {table ? (
        <section className="ol-item">
          <strong>
            {table.length} × {table[0]?.length} · CSV
          </strong>
          <p>
            {t(
              "Enter a cell or range, up to 400 cells. Only this preview will be added, without the file name.",
              "Informe uma célula ou um intervalo de até 400 células. Apenas esta prévia será adicionada, sem o nome do arquivo.",
            )}
          </p>
          <label>
            {t("Range", "Intervalo")}{" "}
            <input
              maxLength={16}
              placeholder="B2:C5"
              value={range}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => {
                if (valid()) setRange(e.target.value);
              }}
            />
          </label>
          <textarea rows={4} readOnly aria-label={t("Selected cells", "Células selecionadas")} value={cells ?? ""} />
          <div className="ol-row">
            <button
              type="button"
              disabled={!cells}
              onClick={() => {
                if (cells) change([...items, { kind: "text", data: cells }]);
                setTable(undefined);
                setRange("");
              }}
            >
              {t("Add cells", "Adicionar células")}
            </button>
            <button
              type="button"
              onClick={() => {
                setTable(undefined);
                setRange("");
              }}
            >
              {t("Discard", "Descartar")}
            </button>
          </div>
        </section>
      ) : crop ? (
        <Crop
          canvas={crop}
          pt={pt}
          onDone={(data) => {
            discardCanvas(crop);
            source.current = undefined;
            setCrop(undefined);
            if (data) change([...items, { kind: "crop", data }]);
          }}
        />
      ) : (
        <fieldset disabled={busy}>
          <p>
            {t(
              "Compare up to six selections. Edit text or cover pixels before asking. The preview expires after five minutes.",
              "Compare até seis seleções. Edite o texto ou cubra pixels antes de perguntar. A prévia expira após cinco minutos.",
            )}
          </p>
          <div className="ol-row">
            {capture && (
              <button type="button" disabled={items.length >= 6} onClick={() => image(capture)}>
                {t("Screen region", "Região da tela")}
              </button>
            )}
            <button
              type="button"
              disabled={items.length >= 6}
              onClick={() => change([...items, { kind: "text", data: "" }])}
            >
              + {clip}
            </button>
            <label className="ol-pick">
              {t("Crop image", "Recortar imagem")}
              <input
                disabled={items.length >= 6}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) image(() => openImage(file));
                }}
              />
            </label>
            <label className="ol-pick">
              {t("CSV range", "Intervalo CSV")}
              <input
                type="file"
                disabled={items.length >= 6}
                accept=".csv,text/csv"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file)
                    void run(
                      async () => {
                        if (file.size > 2_000_000) throw new Error();
                        return csvRows(new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()));
                      },
                      setTable,
                      t(
                        "Choose a rectangular UTF-8 CSV with commas, up to 2 MB and 100,000 cells.",
                        "Escolha um CSV UTF-8 retangular com vírgulas, até 2 MB e 100.000 células.",
                      ),
                    );
                }}
              />
            </label>
            {chrome && options?.links.length ? (
              <button
                type="button"
                disabled={items.length >= 6}
                onClick={() =>
                  void run(
                    () => chrome(options.links),
                    (data) => change([...items, { kind: "text", data }]),
                    t(
                      "In the Orbit extension, release a selection to this workspace first.",
                      "Na extensão Orbit, libere uma seleção para este workspace antes de continuar.",
                    ),
                  )
                }
              >
                {t("Import from Chrome", "Importar do Chrome")}
              </button>
            ) : null}
          </div>
          {items.map((item, i) => (
            <div className="ol-item" key={item.id}>
              <div className="ol-row">
                <strong>{letter(i)}</strong>
                <small>
                  {item.kind === "text"
                    ? clip
                    : item.kind === "record"
                      ? { wiki: "Wiki", message: t("Message", "Mensagem"), event: t("Event", "Evento") }[
                          item.record.ref.source
                        ]
                      : t("Screen crop", "Recorte")}
                </small>
                <button
                  className="ol-end"
                  type="button"
                  aria-label={t("Move up ", "Mover para cima ") + letter(i)}
                  disabled={!i}
                  onClick={() => change(moveItem(items, i, -1))}
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label={t("Move down ", "Mover para baixo ") + letter(i)}
                  disabled={i === items.length - 1}
                  onClick={() => change(moveItem(items, i, 1))}
                >
                  ↓
                </button>
                <button
                  type="button"
                  aria-label={t("Remove ", "Remover ") + letter(i)}
                  onClick={() => change(items.filter((_, j) => i !== j))}
                >
                  {t("Remove", "Remover")}
                </button>
              </div>
              {item.kind === "record" ? (
                <div>
                  <strong>{item.record.title}</strong>
                  <small className="ol-version">{item.record.version}</small>
                  <p className="ol-excerpt" dir="auto">
                    {item.record.excerpt}
                  </p>
                </div>
              ) : item.kind === "crop" ? (
                <img
                  alt={t("Final preview ", "Prévia final ") + letter(i)}
                  src={"data:image/png;base64," + item.data}
                />
              ) : (
                <textarea
                  spellCheck={false}
                  autoComplete="off"
                  maxLength={8000}
                  aria-label={clip + " " + letter(i)}
                  rows={3}
                  value={item.data}
                  onChange={(e) => change(items.map((u, j) => (j === i ? { ...u, data: e.target.value } : u)))}
                />
              )}
            </div>
          ))}
          {items.length > 0 && !selectionFits(items) && (
            <p>
              {t(
                "Fill in each selection or reduce the combined size to 3 MB.",
                "Complete cada seleção ou reduza o total para 3 MB.",
              )}
            </p>
          )}
          {items[0]?.kind === "text" && items[1]?.kind === "text" && (
            <Compare pt={pt} a={items[0].data} b={items[1].data} />
          )}
          {onBrief && items[0]?.kind === "text" && items[0].data.trim() && (
            <button
              type="button"
              onClick={() => {
                if (valid() && items[0]?.kind === "text") onBrief(items[0].data);
              }}
            >
              {t("Prepare tasks from A", "Preparar tarefas com A")}
            </button>
          )}
          {onDining && items[0]?.kind === "text" && items[0].data.trim() && (
            <button
              type="button"
              onClick={() => {
                if (valid() && items[0]?.kind === "text") onDining(items[0].data);
              }}
            >
              {t("Review dining request from A", "Revisar pedido de reserva de A")}
            </button>
          )}
          {!localOnly && (
            <>
              <div className="ol-dest">
                <small>{t("Destination", "Destino")}</small>
                <strong>{connection.origin}</strong>
                {!options ? (
                  <>
                    <p>
                      {t(
                        "Your selections stay here. Connect to list eligible Orbis without sending any selections.",
                        "As seleções ficam aqui. Conecte-se para listar Orbis disponíveis sem enviar nenhuma seleção.",
                      )}
                    </p>
                    <button type="button" onClick={load}>
                      {t("Choose an Orbi", "Escolher um Orbi")}
                    </button>
                  </>
                ) : (
                  <>
                    <p>
                      {options.org} · {options.account}
                    </p>
                    {options.agents.length ? (
                      <select
                        aria-label="Orbi"
                        value={target}
                        onChange={(e) => {
                          dropRecords();
                          setTarget(e.target.value);
                        }}
                      >
                        {!target && (
                          <option value="" disabled>
                            {t("Choose another Orbi", "Escolha outro Orbi")}
                          </option>
                        )}
                        {options.agents.map((a) => (
                          <option key={a.target} value={a.target}>
                            {a.name} · {a.provider} / {a.model}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <p>
                        {t(
                          "No eligible Orbi. Select an API model and connect a supported workspace key.",
                          "Nenhum Orbi compatível. Selecione um modelo via API e configure uma chave compatível no workspace.",
                        )}
                      </p>
                    )}
                    {pref.key && (
                      <>
                        {pref.saved && !target && (
                          <span role="status">
                            {t(
                              "Preferred Orbi unavailable or changed. Choose again.",
                              "O Orbi preferido mudou ou não está disponível. Escolha novamente.",
                            )}
                          </span>
                        )}
                        {agent && target !== pref.saved && (
                          <button type="button" onClick={() => pin(target)}>
                            {t("Remember for this workspace", "Lembrar neste workspace")}
                          </button>
                        )}
                        {pref.saved && (
                          <button type="button" onClick={() => pin("")}>
                            {t("Forget preferred Orbi", "Esquecer Orbi preferido")}
                          </button>
                        )}
                      </>
                    )}
                    <button type="button" onClick={reset}>
                      {t("Disconnect and clear", "Desconectar e limpar")}
                    </button>
                  </>
                )}
              </div>
              {agent && (
                <Lookup
                  key={agent.target + "-" + sourceSession}
                  pt={pt}
                  full={items.length >= 6}
                  selected={records}
                  search={lookup}
                  choose={(record) => change([...items, { kind: "record", record }])}
                />
              )}
              {history.map((h) => (
                <div key={h.id} className="ol-answer">
                  <strong>{h.question}</strong>
                  <p>{h.answer}</p>
                </div>
              ))}
              {history.length > 0 && records.length > 0 && (
                <details className="ol-lookup">
                  <summary>{t("Workspace evidence sent", "Fontes do workspace enviadas")}</summary>
                  {items.map((item, i) =>
                    item.kind !== "record" ? null : (
                      <div key={item.id}>
                        <strong>
                          [{letter(i)}] {item.record.title}
                        </strong>
                        <small className="ol-version">{item.record.version}</small>
                        <p className="ol-excerpt" dir="auto">
                          {item.record.excerpt}
                        </p>
                      </div>
                    ),
                  )}
                </details>
              )}
              {history.length > 0 && (
                <>
                  <button type="button" onClick={() => setDraft(history.at(-1)?.answer)}>
                    {t("Edit as draft", "Editar como rascunho")}
                  </button>
                  {onBrief && draft !== undefined && agent && (
                    <button
                      type="button"
                      disabled={busy || !draft.trim() || draft.length > 8000}
                      onClick={() => {
                        if (valid()) onBrief(draft.trim());
                      }}
                    >
                      {t("Prepare Orbi tasks", "Preparar tarefas para os Orbis")}
                    </button>
                  )}
                  {onDining && draft !== undefined && (
                    <button
                      type="button"
                      disabled={busy || !draft.trim() || draft.length > 1500}
                      onClick={() => {
                        if (valid()) onDining(draft.trim());
                      }}
                    >
                      {t("Review draft as dining request", "Revisar rascunho como pedido de reserva")}
                    </button>
                  )}
                  {onExport && draft !== undefined && agent && (
                    <button
                      type="button"
                      disabled={
                        busy ||
                        !draft.trim() ||
                        draft.length > 8000 ||
                        agent.name.length > 80 ||
                        /[\p{Cf}]/u.test(draft + agent.name)
                      }
                      onClick={() => {
                        if (valid()) onExport(agent.name, draft);
                      }}
                    >
                      {t("Save reviewed draft for Orbit Computer", "Baixar rascunho revisado para Orbit Computer")}
                    </button>
                  )}
                  {draft !== undefined && (
                    <textarea
                      spellCheck={false}
                      rows={5}
                      aria-label={t("Private draft", "Rascunho privado")}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                    />
                  )}
                </>
              )}
              <textarea
                rows={2}
                maxLength={2000}
                spellCheck={false}
                autoComplete="off"
                aria-label={prompt}
                placeholder={prompt}
                value={question}
                onChange={(e) => {
                  if (valid()) {
                    touch();
                    setQuestion(e.target.value);
                  }
                }}
              />
              {agent && (
                <p>
                  {t(
                    "Sends these selections, your question and the visible conversation to the workspace and its AI provider. Usage may incur charges. No tools, memory or external actions.",
                    "Envia seleções, pergunta e conversa visível ao workspace e ao provedor de IA. O uso pode gerar custos. Sem ferramentas, memória ou ações externas.",
                  )}
                </p>
              )}
              <button
                className="ol-send"
                type="button"
                disabled={!agent || !selectionFits(items) || !question.trim()}
                onClick={ask}
              >
                {t("Send to ", "Enviar para ")}
                {agent?.name ?? "Orbi"}
              </button>
            </>
          )}
        </fieldset>
      )}
      {busy && (
        <>
          <p role="status">{t("Working…", "Processando…")}</p>
          {partial && (
            <div className="ol-answer" aria-busy="true">
              <strong>{t("Draft in progress", "Resposta em andamento")}</strong>
              <p>{partial}</p>
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              active.current?.abort();
              active.current = undefined;
              setBusy(false);
              setPartial("");
              if (records.length) dropRecords();
              setProblem(
                t(
                  "Stopped. A request already sent may incur usage.",
                  "Interrompido. Uma chamada já enviada pode gerar custos.",
                ),
              );
            }}
          >
            {t("Stop", "Parar")}
          </button>
        </>
      )}
    </section>
  );
}
