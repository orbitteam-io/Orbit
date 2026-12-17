import {
  type DiningOffer,
  type DiningQuery,
  type DiningReceipt,
  type DiningSearch,
  type DiningWorkspace,
  diningCalendar,
  dinnerFromText,
  type Occasion,
} from "@cyryx-orbit/client/lib/dining";
import { useEffect, useRef, useState } from "react";
import { DiningFollowUp } from "./DiningFollowUp";
import { DiningInventory } from "./DiningInventory";
import { pilotRequest } from "./request";
import "./dining.css";

type DiningProps = {
  onBrief?: (text: string) => void;
  assistantSearch?: boolean;
  orgId: string;
  locale: string;
  initialRequest?: string;
  teamEnabled?: boolean;
};
function format(at: number, zone: string, pt: boolean) {
  return new Date(at).toLocaleString(pt ? "pt-BR" : "en-US", {
    timeZone: zone,
    dateStyle: "medium",
    timeStyle: "short",
  });
}
function occasionLabels(pt: boolean): Record<Occasion, string> {
  return {
    none: pt ? "Sem observação" : "No note",
    birthday: pt ? "Aniversário" : "Birthday",
    anniversary: pt ? "Comemoração" : "Anniversary",
  };
}
function Summary({ offer, pt }: { offer: DiningOffer; pt: boolean }) {
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <div className="od-summary">
      <h4>{offer.name}</h4>
      <div>{offer.address}</div>
      <b>
        {format(offer.at, offer.zone, pt)} · {offer.party} {pt ? "pessoas" : "guests"}
      </b>
      {localZone && localZone !== offer.zone && (
        <small>
          {pt ? "No seu fuso" : "Your time"} · {format(offer.at, localZone, pt)} · {localZone}
        </small>
      )}
      <p>
        {offer.zone} · {occasionLabels(pt)[offer.occasion]}
        {offer.accessible ? (pt ? " · Sem degraus" : " · Step-free") : ""}
        {offer.patio ? (pt ? " · Terraço" : " · Patio") : ""}
      </p>
    </div>
  );
}
function failureText(error: unknown, pt: boolean) {
  const id = (error as { code?: string })?.code;
  const t = (en: string, br: string) => (pt ? br : en);
  switch (id) {
    case "dining.calendar_changed":
      return t(
        "Your calendar event was edited or removed. Check Calendar before making another change.",
        "Seu evento foi alterado ou removido. Confira a agenda antes de fazer outra alteração.",
      );
    case "dining.range":
    case "dining.date":
      return t(
        "Choose a valid future time within 90 days in San Francisco.",
        "Escolha um horário futuro válido nos próximos 90 dias em São Francisco.",
      );
    case "dining.duplicate":
      return t(
        "You already have this table. Open your receipt to make changes.",
        "Você já tem esta mesa. Abra o recibo para fazer alterações.",
      );
    case "dining.unavailable":
      return t(
        "That table is no longer available. Check times again to find another slot.",
        "Essa mesa não está mais disponível. Consulte novamente para escolher outro horário.",
      );
    case "dining.pending":
      return t("Verify your pending request before making another.", "Confira o pedido pendente antes de fazer outro.");
    case "dining.proof":
      return t(
        "The proof does not match. Keep the request pending and contact support.",
        "O comprovante não confere. Mantenha o pedido pendente e contate o suporte.",
      );
    case "dining.deadline":
      return t("The change deadline has passed.", "O prazo para alterar a reserva terminou.");
    case "dining.expired":
    case "dining.stale":
    case "dining.changed":
    case "dining.review":
      return t(
        "This review changed or expired. Check the latest status before continuing.",
        "A revisão mudou ou expirou. Confira o status atualizado antes de continuar.",
      );
    case "dining.read_only":
    case "forbidden":
      return t("This account cannot make this change.", "Esta conta não pode fazer esta alteração.");
    case "dining.limit":
      return t("This simulator has reached its test limit.", "O simulador atingiu o limite de testes.");
    default:
      return t(
        "Unable to verify the result. Refresh status before trying again.",
        "Não foi possível verificar o resultado. Atualize o status antes de tentar novamente.",
      );
  }
}
function download(receipt: DiningReceipt) {
  const link = document.createElement("a");
  const uri = URL.createObjectURL(new Blob([diningCalendar(receipt)], { type: "text/calendar;charset=utf-8" }));
  link.href = uri;
  link.download = `Orbit-Simulation-${receipt.id}.ics`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(uri), 1000);
}

export function Dining(props: DiningProps) {
  return <DiningSession key={props.orgId} {...props} />;
}

function DiningSession({ onBrief, assistantSearch, orgId, locale, initialRequest, teamEnabled = false }: DiningProps) {
  const pt = locale.toLowerCase().startsWith("pt");
  const t = (en: string, br: string) => (pt ? br : en);
  const [query, setQuery] = useState(() => dinnerFromText(initialRequest ?? ""));
  const [firstSearch] = useState(() =>
    assistantSearch && query.date && query.time && query.city && query.party >= 1 && query.party <= 12 ? query : null,
  );
  const [search, setSearch] = useState<DiningSearch | null>(null);
  const [changes, setChanges] = useState<DiningReceipt | null>(null);
  const [state, setState] = useState<DiningWorkspace | null>(null);
  const [working, setWorking] = useState("bookings");
  const [message, setMessage] = useState("");
  const [timeout, setTimeoutMode] = useState(false);
  const [clock, setClock] = useState(Date.now);
  const [uncertain, setUncertain] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const receiptsHeading = useRef<HTMLHeadingElement>(null);
  const locked = useRef(false);
  const deadline = state?.review?.expiresAt ?? search?.expiresAt ?? 0;
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), deadline ? 1000 : 60000);
    return () => clearInterval(timer);
  }, [deadline]);
  useEffect(() => {
    const controller = new AbortController();
    pilotRequest<DiningWorkspace>(orgId, "dining/bookings", undefined, controller.signal)
      .then(async (data) => {
        if (controller.signal.aborted) return;
        setState(data);
        if (firstSearch && !data.pending && !data.review) {
          setWorking("search");
          const result = await pilotRequest<DiningSearch>(orgId, "dining/search", firstSearch, controller.signal);
          if (!controller.signal.aborted) setSearch(result);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) setMessage(failureText(err, pt));
      })
      .finally(() => {
        if (!controller.signal.aborted) setWorking("");
      });
    return () => controller.abort();
  }, [orgId, pt, firstSearch]);
  const busy = Boolean(working);
  const blocked = busy || uncertain;
  const pending = state?.pending;
  const review = state?.review;
  const writes = Boolean(state?.writes);
  const seconds = Math.ceil((deadline - clock) / 1000);
  function updateQuery(patch: Partial<DiningQuery>) {
    setQuery((q) => ({ ...q, ...patch }));
    setSearch(null);
    setMessage("");
  }
  function focusHeading() {
    requestAnimationFrame(() => heading.current?.focus());
  }
  async function run(action: string, body?: unknown) {
    if (locked.current) return;
    locked.current = true;
    setMessage("");
    setWorking(action);
    try {
      if (action === "search") {
        const result = await pilotRequest<DiningSearch>(orgId, "dining/search", body);
        setSearch(result);
      } else {
        const data = await pilotRequest<DiningWorkspace>(orgId, `dining/${action}`, body);
        setState(data);
        setUncertain(false);
        if (action !== "release" && action !== "holds") {
          setSearch(null);
          setChanges(null);
        }
        if (body && ["verify", "bookings", "calendar"].includes(action) && !data.pending && data.receipts.length) {
          requestAnimationFrame(() => receiptsHeading.current?.focus());
        } else focusHeading();
      }
      setClock(Date.now());
    } catch (err) {
      setMessage(failureText(err, pt));
      if (action !== "search") {
        setUncertain(true);
        // Never resend a write after a lost response. Recover by reading the owner's ledger.
        try {
          const data = await pilotRequest<DiningWorkspace>(orgId, "dining/bookings");
          setState(data);
          setUncertain(false);
          setSearch(null);
        } catch {
          /* Explicit refresh remains available. */
        }
      }
    } finally {
      setWorking("");
      locked.current = false;
    }
  }
  function change(item: DiningReceipt) {
    const o = item.offer;
    setChanges(item);
    updateQuery({
      city: "San Francisco",
      date: o.date,
      time: o.time,
      party: o.party,
      occasion: o.occasion,
      accessible: o.accessible,
      patio: o.patio,
      maxPrice: 4,
      checkCalendar: false,
    });
    focusHeading();
  }
  const original = (receipt: DiningReceipt) => ({ id: receipt.id, version: receipt.version });
  const labels = occasionLabels(pt);
  const operations = {
    book: t("Book test table", "Reservar mesa de teste"),
    change: t("Confirm change", "Confirmar alteração"),
    cancel: t("Confirm cancellation", "Confirmar cancelamento"),
  };
  const before = review && state?.receipts.find((r) => r.id === review.bookingId);
  return (
    <section className="orbit-dining" aria-busy={busy}>
      <header className="od-row">
        <div className="od-grow">
          <div className="od-kicker">
            {t("Dining simulator · San Francisco", "Simulador de reservas · São Francisco")}
          </div>
          <h3 ref={heading} tabIndex={-1}>
            {pending
              ? t("Check the original request", "Verifique o pedido original")
              : review
                ? t("Review your selection", "Revise a seleção")
                : changes
                  ? t("Change your table", "Altere a reserva")
                  : t("Find a table", "Encontre uma mesa")}
          </h3>
        </div>
        <button type="button" disabled={busy} onClick={() => run("bookings")}>
          {t("Refresh status", "Atualizar status")}
        </button>
      </header>
      <p className="od-explain">
        {t(
          "Fictional restaurants and times. No real reservations, charges, email or invitations.",
          "Restaurantes e horários fictícios. Nenhuma reserva real, cobrança, mensagem ou convite.",
        )}
      </p>
      {message && (
        <p role="alert" className="od-warning">
          {message}
        </p>
      )}
      {busy && (
        <p role="status">
          {working === "search"
            ? t("Checking sample availability…", "Consultando a disponibilidade simulada…")
            : t("Checking with the simulator…", "Verificando com o simulador…")}
        </p>
      )}
      {state && !writes && (
        <p className="od-warning">
          {t(
            "View only. Requests in progress can still be verified.",
            "Somente consulta. Pedidos em andamento ainda podem ser verificados.",
          )}
        </p>
      )}
      {pending ? (
        <div className="od-panel">
          <p className="od-warning" role="status">
            {t(
              "Awaiting verification. New requests are paused. Any previous receipt is unchanged.",
              "Aguardando verificação. Novos pedidos estão pausados. Se houver recibo anterior, ele permanece válido.",
            )}
          </p>
          <strong>{operations[pending.operation]}</strong>
          <Summary offer={pending.offer} pt={pt} />
          <code>{pending.actionId}</code>
          <button
            type="button"
            className="od-primary"
            disabled={busy}
            onClick={() => run("verify", { actionId: pending.actionId })}
          >
            {t("Verify original request", "Verificar pedido original")}
          </button>
        </div>
      ) : review ? (
        <div className="od-panel">
          {before && review.operation === "change" && (
            <div>
              <p>{t("Current table", "Mesa atual")}</p>
              <Summary offer={before.offer} pt={pt} />
              <p>{t("Proposed change", "Alteração proposta")}</p>
            </div>
          )}
          <Summary offer={review.offer} pt={pt} />
          {review.offer.busy && review.operation !== "cancel" && (
            <p className="od-warning">
              {t("There is a conflict in your Orbit calendar.", "Há um conflito na sua agenda do Orbit.")}
            </p>
          )}
          <p>{t("Test guest", "Titular fictício")} · Alex Demo · alex@example.invalid</p>
          <dl>
            <dt>{t("Due now", "Agora")}</dt>
            <dd>USD {(review.offer.dueCents / 100).toFixed(2)}</dd>
            <dt>{t("Guarantee", "Garantia")}</dt>
            <dd>USD {(review.offer.guaranteeCents / 100).toFixed(2)}</dd>
            <dt>{t("Penalty", "Multa")}</dt>
            <dd>USD {(review.offer.penaltyCents / 100).toFixed(2)}</dd>
            <dt>{t("Change or cancel by", "Alterar ou cancelar até")}</dt>
            <dd>{format(review.offer.cancelBefore, review.offer.zone, pt)}</dd>
          </dl>
          <p>
            {t(
              "By confirming you accept the simulator terms. Changes and cancellations close 30 minutes before dinner, local time. No card is required.",
              "Ao confirmar, você aceita os termos da simulação. Alterações e cancelamentos terminam 30 minutos antes do jantar, no horário local. Nenhum cartão é necessário.",
            )}{" "}
            · {review.offer.policy}
          </p>
          {review.simulateTimeout && (
            <p>
              {t(
                "Recovery test enabled. You will need to verify this request.",
                "Teste de recuperação ativo. Será necessário verificar o pedido.",
              )}
            </p>
          )}
          <div className="od-row">
            <button
              type="button"
              className="od-primary"
              disabled={blocked || !writes || seconds <= 0}
              onClick={() =>
                run("bookings", { click: "CONFIRM", termsAccepted: true, actionId: review.actionId, hash: review.hash })
              }
            >
              {operations[review.operation]}
            </button>
            <button type="button" disabled={blocked} onClick={() => run("release", { actionId: review.actionId })}>
              {t("Back without confirming", "Voltar sem confirmar")}
            </button>
            <span>{seconds > 0 ? `${t("Expires in ", "Expira em ") + seconds} s` : t("Expired", "Expirou")}</span>
          </div>
        </div>
      ) : (
        state && (
          <>
            {changes && (
              <div className="od-row">
                <strong>{changes.offer.name}</strong>
                <button
                  type="button"
                  disabled={blocked}
                  onClick={() => {
                    setChanges(null);
                    setSearch(null);
                  }}
                >
                  {t("Discard changes", "Descartar alterações")}
                </button>
              </div>
            )}
            {initialRequest && !assistantSearch && !changes && (
              <p>
                {t(
                  "Check the Lens suggestions and complete any missing fields. Only these fields are used for search.",
                  "Confira os dados sugeridos pelo Lens e complete os campos vazios. A busca usa somente estes campos.",
                )}
              </p>
            )}
            {initialRequest && !changes && (!query.date || !query.time) && (
              <p className="od-warning" role="status">
                {t(
                  "Choose a single date and a time in San Francisco. Multiple options or another time zone need your review.",
                  "Escolha uma única data e o horário de São Francisco. Confirme quando o pedido indicar várias opções ou outro fuso.",
                )}
              </p>
            )}
            <details open={!assistantSearch || !search || !!changes}>
              <summary hidden={!assistantSearch}>{t("Search preferences", "Preferências da busca")}</summary>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void run("search", {
                    ...query,
                    city: /^(san francisco(, ca)?|são francisco|sao francisco|sf)$/i.test(query.city.trim())
                      ? "San Francisco"
                      : "unsupported",
                  });
                }}
              >
                <fieldset disabled={blocked}>
                  <div className="od-fields">
                    <label>
                      {t("City", "Cidade")}
                      <input
                        required
                        maxLength={80}
                        value={query.city}
                        placeholder={t("Example: San Francisco", "Exemplo: São Francisco")}
                        disabled={!!changes}
                        onChange={(e) => updateQuery({ city: e.target.value })}
                      />
                    </label>
                    <label>
                      {t("Date", "Data")}
                      <input
                        type="date"
                        required
                        value={query.date}
                        onChange={(e) => updateQuery({ date: e.target.value })}
                      />
                    </label>
                    <label>
                      {t("Time (Pacific)", "Hora (Pacífico)")}
                      <input
                        type="time"
                        required
                        value={query.time}
                        onChange={(e) => updateQuery({ time: e.target.value })}
                      />
                    </label>
                    <label>
                      {t("Guests", "Pessoas")}
                      <input
                        type="number"
                        required
                        min={1}
                        max={12}
                        value={query.party || ""}
                        onChange={(e) => updateQuery({ party: Number(e.target.value) })}
                      />
                    </label>
                    <label>
                      {t("Occasion", "Ocasião")}
                      <select
                        value={query.occasion}
                        onChange={(e) => updateQuery({ occasion: e.target.value as Occasion })}
                      >
                        {Object.entries(labels).map(([key, label]) => (
                          <option key={key} value={key}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t("Price limit", "Faixa máxima")}
                      <select
                        value={query.maxPrice}
                        onChange={(e) => updateQuery({ maxPrice: Number(e.target.value) })}
                      >
                        {[1, 2, 3, 4].map((n) => (
                          <option key={n} value={n}>
                            {"$".repeat(n)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="od-row">
                    <label>
                      <input
                        type="checkbox"
                        checked={query.accessible}
                        onChange={(e) => updateQuery({ accessible: e.target.checked })}
                      />
                      {t("Step-free", "Sem degraus")}
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={query.patio}
                        onChange={(e) => updateQuery({ patio: e.target.checked })}
                      />
                      {t("Patio", "Terraço")}
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={query.checkCalendar}
                        onChange={(e) => updateQuery({ checkCalendar: e.target.checked })}
                      />
                      {t(
                        "Check my Orbit calendar for conflicts (90 min)",
                        "Checar conflitos na minha agenda do Orbit (90 min)",
                      )}
                    </label>
                  </div>
                  <div className="od-row">
                    <button type="submit" className="od-primary">
                      {t("Check times", "Consultar horários")}
                    </button>
                    {writes && (
                      <label>
                        <input type="checkbox" checked={timeout} onChange={(e) => setTimeoutMode(e.target.checked)} />
                        {t("Test a lost response", "Testar perda de resposta")}
                      </label>
                    )}
                  </div>
                </fieldset>
              </form>
            </details>
            {search && (
              <DiningInventory
                key={search.id}
                search={search}
                pt={pt}
                branch={changes?.offer.branchId}
                reservable={!blocked && writes}
                expired={seconds <= 0}
                select={(id) =>
                  run("holds", {
                    operation: changes ? "change" : "book",
                    original: changes ? original(changes) : undefined,
                    searchId: search.id,
                    slotId: id,
                    simulateTimeout: timeout,
                  })
                }
              />
            )}
          </>
        )
      )}
      {state && state.receipts.length > 0 && (
        <section className="od-receipts">
          <h3 ref={receiptsHeading} tabIndex={-1}>
            {t("Simulation receipts", "Comprovantes simulados")}
          </h3>
          {state.receipts.map((item) => {
            const inactive = item.state === "cancelled" || item.offer.cancelBefore <= clock;
            return (
              <article key={item.id} className="od-panel">
                <strong>
                  {item.state === "confirmed"
                    ? t("Confirmed in simulator", "Confirmada no simulador")
                    : t("Cancelled in simulator", "Cancelada no simulador")}{" "}
                  · v{item.version}
                </strong>
                <Summary offer={item.offer} pt={pt} />
                <code>{item.code}</code>
                {item.state === "confirmed" && (
                  <p>
                    {inactive
                      ? t(
                          "The change and cancellation period has ended.",
                          "O prazo de alteração e cancelamento terminou.",
                        )
                      : t("Change or cancel until ", "Altere ou cancele até ") +
                        format(item.offer.cancelBefore, item.offer.zone, pt) +
                        " · " +
                        item.offer.zone}
                  </p>
                )}
                <p>
                  {t("Verified", "Verificado")} {format(item.verifiedAt, item.offer.zone, pt)} ·{" "}
                  {t("No invitation sent", "Nenhum convite enviado")}
                </p>
                <div className="od-row">
                  <button type="button" onClick={() => download(item)}>
                    {t("Download test event (.ics)", "Baixar evento de teste (.ics)")}
                  </button>
                  {item.calendarVersion === item.version ? (
                    <span>
                      {item.state === "cancelled"
                        ? t("Test event removed", "Evento de teste removido")
                        : t("Test event added", "Evento de teste adicionado")}
                    </span>
                  ) : writes && !review && !pending && (item.calendarVersion || item.state === "confirmed") ? (
                    <button
                      type="button"
                      disabled={blocked}
                      onClick={() =>
                        run("calendar", {
                          ...original(item),
                          click:
                            item.state === "cancelled"
                              ? "REMOVE_PRIVATE_TEST_EVENT"
                              : item.calendarVersion
                                ? "UPDATE_PRIVATE_TEST_EVENT"
                                : "ADD_PRIVATE_TEST_EVENT",
                        })
                      }
                    >
                      {item.state === "cancelled"
                        ? t("Remove private test event", "Remover evento de teste privado")
                        : item.calendarVersion
                          ? t("Update private test event", "Atualizar evento de teste privado")
                          : t(
                              "Add private test event to Orbit (90 min)",
                              "Adicionar teste privado à agenda do Orbit (90 min)",
                            )}
                    </button>
                  ) : null}
                  {!inactive && writes && !review && !pending && (
                    <>
                      <button type="button" disabled={blocked} onClick={() => change(item)}>
                        {t("Change", "Alterar")}
                      </button>
                      <button
                        type="button"
                        disabled={blocked}
                        onClick={() =>
                          run("holds", { operation: "cancel", original: original(item), simulateTimeout: timeout })
                        }
                      >
                        {t("Review cancellation", "Revisar cancelamento")}
                      </button>
                    </>
                  )}
                </div>
                {teamEnabled && item.state === "confirmed" && !pending && !review && !changes && (
                  <DiningFollowUp onBrief={onBrief} key={item.version} orgId={orgId} pt={pt} busy={blocked} />
                )}
              </article>
            );
          })}
        </section>
      )}
    </section>
  );
}
