import { useCallback, useEffect, useRef, useState } from "react";
import { pilotRequest } from "./request";
import "./commerce.css";

type Kind = "hotel" | "flight" | "product";
type Props = { orgId: string; locale: string };
type Words = (en: string, pt: string) => string;
type Offer = {
  kind: Kind;
  item: string;
  merchant: string;
  sku: string;
  itinerary: string;
  currency: "CAD" | "USD";
  quantity: number;
  units: number;
  unitCents: number;
  feeCents: number;
  taxCents: number;
  totalCents: number;
  available: number;
  cancellationFeeCents: number;
};
type Order = { id: string; selected: Offer; submittedAt: number };
type Receipt = Order & {
  code: string;
  verifiedAt: number;
  cancelledAt: number | null;
  refundedAt: number | null;
  refundCode: string | null;
  refundedCents: number;
};
type State = {
  simulated: true;
  writes: boolean;
  version: number;
  expiresAt: number;
  offers: Offer[];
  notice: "declined" | "sold-out" | "changed" | "expired" | null;
  request: { scenario: string } | null;
  review: { id: string; token: string; selected: Offer; previous: Offer | null; expiresAt: number } | null;
  pending: Order | null;
  receipts: Receipt[];
};
type Send = (command: Record<string, unknown>) => Promise<void>;
const money = (locale: string, o: Offer, cents: number) =>
  new Intl.NumberFormat(locale, { style: "currency", currency: o.currency, currencyDisplay: "code" }).format(
    cents / 100,
  );
const day = (n: number) => new Date(Date.now() + 86400000 * n).toISOString().slice(0, 10);

function Summary({ offer: o, locale, t }: { offer: Offer; locale: string; t: Words }) {
  const price = (n: number) => money(locale, o, n);
  const fee = o.kind === "product" ? t("Shipping", "Frete") : t("Fees", "Taxas");
  return (
    <>
      <div className="oc-meta">
        <span>{o.merchant}</span> <span>{o.sku}</span>
      </div>
      <h4>{o.item}</h4>
      <p>
        {o.kind === "product" ? t("Estimated delivery in ", "Entrega prevista em ") : ""}
        {o.itinerary}
      </p>
      <dl>
        <div>
          <dt>{t("Units available", "Unidades disponíveis")}</dt>
          <dd>{o.available}</dd>
        </div>
        <div>
          <dt>{o.kind === "hotel" ? t("Rooms × nights", "Quartos × diárias") : t("Quantity", "Quantidade")}</dt>
          <dd>
            {o.quantity}
            {o.kind === "hotel" ? " × " + o.units / o.quantity : ""}
          </dd>
        </div>
        <div>
          <dt>
            {o.units} × {price(o.unitCents)}
          </dt>
          <dd>{price(o.units * o.unitCents)}</dd>
        </div>
        <div>
          <dt>{fee}</dt>
          <dd>{price(o.feeCents)}</dd>
        </div>
        <div>
          <dt>{t("Taxes", "Impostos")}</dt>
          <dd>{price(o.taxCents)}</dd>
        </div>
        <div className="oc-total">
          <dt>{t("Final total", "Total final")}</dt>
          <dd>{price(o.totalCents)}</dd>
        </div>
      </dl>
      <p>
        {o.cancellationFeeCents
          ? t("Cancellation fee ", "Taxa de cancelamento ") + price(o.cancellationFeeCents)
          : t("Free cancellation", "Cancelamento gratuito")}
      </p>
    </>
  );
}
function Checkout({
  check,
  t,
  locale,
  send,
  expired,
}: {
  check: NonNullable<State["review"]>;
  t: Words;
  locale: string;
  send: Send;
  expired: boolean;
}) {
  const [approved, setApproved] = useState(false);
  const o = check.selected;
  return (
    <div className="oc-panel">
      <h4>
        {check.previous
          ? t("Offer changed. Review again.", "A oferta mudou. Revise novamente.")
          : t("Review the simulated order", "Confira o pedido simulado")}
      </h4>
      {check.previous && (
        <p role="alert">
          {t(
            "The old approval expired. No purchase was made.",
            "A aprovação anterior perdeu a validade. Nenhuma compra foi realizada.",
          )}
        </p>
      )}
      <div className="oc-options">
        {check.previous && (
          <div className="oc-option oc-before">
            <strong>{t("Previous offer", "Oferta anterior")}</strong>
            <Summary offer={check.previous} locale={locale} t={t} />
          </div>
        )}
        <div className="oc-option">
          {check.previous && <strong>{t("New offer", "Nova oferta")}</strong>}
          <Summary offer={o} locale={locale} t={t} />
        </div>
      </div>
      <label className="oc-check">
        <input type="checkbox" disabled={expired} checked={approved} onChange={(e) => setApproved(e.target.checked)} />
        {t(
          "I reviewed the seller, currency, final amount and conditions for this simulation.",
          "Conferi o vendedor, a moeda, o valor final e as condições da simulação.",
        )}
      </label>
      <div className="oc-row">
        <button
          type="button"
          className="oc-primary"
          disabled={expired || !approved}
          onClick={() => void send({ op: "confirm", id: check.id, token: check.token, approve: "CONFIRM_SIMULATION" })}
        >
          {t("Confirm simulation", "Confirmar simulação")} · {money(locale, o, o.totalCents)}
        </button>
        <button type="button" onClick={() => void send({ op: "discard" })}>
          {t("Discard offer", "Descartar oferta")}
        </button>
      </div>
    </div>
  );
}
function RecordView({
  r,
  t,
  locale,
  send,
  enabled,
}: {
  r: Receipt;
  t: Words;
  locale: string;
  send: Send;
  enabled: boolean;
}) {
  const [review, setReview] = useState(false);
  const cancel = r.cancelledAt === null;
  const refunded = r.refundedAt !== null;
  const o = r.selected;
  const refund = money(locale, o, o.totalCents - o.cancellationFeeCents);
  const status = refunded
    ? t("Refunded", "Estornado")
    : cancel
      ? t("Confirmed", "Confirmado")
      : t("Cancelled · refund outstanding", "Cancelado · estorno pendente");
  const action = cancel
    ? t("Cancel test order", "Cancelar pedido de teste")
    : t("Issue simulated refund", "Simular estorno");
  const when = (date: number) => new Date(date).toLocaleString(locale);
  return (
    <article className="oc-option">
      <div className="oc-meta">
        <strong>{status}</strong>
        <time>{when(r.verifiedAt)}</time>
      </div>
      <h4>
        {o.item} · {money(locale, o, o.totalCents)}
      </h4>
      <p>
        {o.merchant} · {o.itinerary}
      </p>
      <code>{r.code}</code>
      {r.cancelledAt !== null && (
        <p>
          {t("Cancelled on ", "Cancelado em ")}
          {when(r.cancelledAt)}
        </p>
      )}
      {r.refundedAt !== null && (
        <>
          <p>
            {t("Refunded ", "Estorno de ")}
            {money(locale, o, r.refundedCents)} · {when(r.refundedAt)}
          </p>
          <code>{r.refundCode}</code>
        </>
      )}
      {enabled &&
        !refunded &&
        (review ? (
          <div className="oc-feedback">
            <p>
              {cancel
                ? t(
                    "Cancelling keeps the payment recorded until you request a separate refund.",
                    "O pagamento fica registrado após o cancelamento até você solicitar o estorno.",
                  )
                : t(
                    "Return this amount to the simulated payment method.",
                    "Devolver o valor ao meio de pagamento simulado.",
                  )}
            </p>
            <p>
              {t("Cancellation fee ", "Taxa de cancelamento ")}
              {money(locale, o, o.cancellationFeeCents)} · {t("Refund due ", "Estorno devido ")}
              {refund}
            </p>
            <div className="oc-row">
              <button
                type="button"
                onClick={() =>
                  void send({
                    op: cancel ? "cancel" : "refund",
                    id: r.id,
                    approve: cancel ? "CANCEL_SIMULATION" : "REFUND_SIMULATION",
                  })
                }
              >
                {cancel
                  ? t("Confirm cancellation", "Confirmar cancelamento")
                  : t("Confirm refund", "Confirmar estorno")}
              </button>
              <button type="button" onClick={() => setReview(false)}>
                {t("Back", "Voltar")}
              </button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setReview(true)}>
            {action}
          </button>
        ))}
    </article>
  );
}

export function Commerce(props: Props) {
  return <CommerceSession key={props.orgId} {...props} />;
}
function CommerceSession({ orgId, locale }: Props) {
  const t: Words = (en, pt) => (locale.startsWith("pt") ? pt : en);
  const [state, setState] = useState<State>();
  const [kind, setKind] = useState<Kind>("hotel");
  const [quantity, quantitySet] = useState(1);
  const [nights, setNights] = useState(2);
  const [date, setDate] = useState(() => day(7));
  const [scenario, setScenario] = useState("normal");
  const [busy, setBusy] = useState(true);
  const [failure, setFailure] = useState<number>();
  const [expired, setExpired] = useState(false);
  const active = useRef<AbortController | null>(null);
  const perform = useCallback(
    async (command?: Record<string, unknown>) => {
      if (active.current) return;
      const controller = new AbortController();
      active.current = controller;
      setBusy(true);
      setFailure(undefined);
      try {
        const data = await pilotRequest<State>(orgId, "commerce", command, controller.signal);
        if (data.simulated !== true) throw new Error("Simulation unavailable");
        if (!controller.signal.aborted) {
          setState(data);
          setExpired(data.expiresAt !== 0 && Date.now() >= data.expiresAt);
        }
      } catch (e) {
        if (!controller.signal.aborted) {
          setState(undefined);
          setFailure((e as { status?: number })?.status ?? 0);
        }
      } finally {
        if (active.current === controller) {
          active.current = null;
          setBusy(false);
        }
      }
    },
    [orgId],
  );
  // A fresh session is mounted on workspace changes. A request is never replayed automatically.
  useEffect(() => {
    void perform();
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [perform]);
  useEffect(() => {
    if (!state?.expiresAt) return;
    const timer = setTimeout(() => setExpired(true), Math.max(0, state.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [state?.expiresAt]);

  const send: Send = (command) => perform({ ...command, version: state?.version });
  const options = [
    ["normal", t("Normal checkout", "Compra normal")],
    ["price", t("Price changes", "Mudança de preço")],
    ["merchant", t("Seller changes", "Outro vendedor")],
    ["terms", t("Fee changes", "Mudança de tarifa de cancelamento")],
    ["currency", t("Currency changes", "Mudança de moeda")],
    ["itinerary", t("Date or delivery changes", "Mudança na data ou na entrega")],
    ["sold-out", t("Sold out", "Esgotado")],
    ["declined", t("Interruption and rejection", "Interrupção e recusa")],
    ["timeout", t("Response interrupted", "Resposta interrompida")],
  ] as const;
  const chosen = state?.request?.scenario;
  const search = () =>
    send({
      op: "quote",
      request: {
        selection: { kind, quantity, ...(kind === "product" ? {} : { date }), ...(kind === "hotel" ? { nights } : {}) },
        scenario,
      },
    });
  const receiptMode = !!state && !state.pending && !state.review && !state.offers.length;
  return (
    <section
      className="orbit-commerce"
      aria-label={t("Travel and shopping trial", "Teste de viagens e compras")}
      aria-busy={busy}
    >
      <div className="oc-row oc-title">
        <h3>{t("Travel and shopping", "Viagens e compras")}</h3>
        <button type="button" disabled={busy} onClick={() => void perform()}>
          {t("Refresh status", "Atualizar estado")}
        </button>
      </div>
      <p className="oc-note">
        {t(
          "Local simulation. All offers, stock and receipts are fictional. No card, payment or live reservation.",
          "Simulação local. Ofertas, estoque e comprovantes são fictícios. Nenhum cartão, cobrança ou reserva real.",
        )}
      </p>
      {busy && <p role="status">{t("Checking simulation…", "Consultando simulação…")}</p>}
      {failure !== undefined && (
        <div className="oc-feedback" role="alert">
          {failure === 403
            ? t("Access changed. Check your permissions.", "Seu acesso mudou. Confira suas permissões.")
            : failure === 409
              ? t(
                  "The offer or order changed. Refresh before continuing.",
                  "A oferta ou o pedido mudou. Atualize antes de continuar.",
                )
              : t(
                  "The result could not be verified. Refresh status before trying again.",
                  "Não foi possível verificar o resultado. Atualize o estado antes de tentar novamente.",
                )}
        </div>
      )}
      {state && (
        <>
          {!state.writes && (
            <p role="status">
              {t(
                "Read only. A pending result can still be checked.",
                "Somente leitura. Ainda é possível consultar um resultado pendente.",
              )}
            </p>
          )}
          <fieldset disabled={busy}>
            {state.pending ? (
              <div className="oc-panel" role="status">
                <h4>{t("Awaiting verification", "Aguardando verificação")}</h4>
                <p>
                  {t(
                    "A response was lost. All new orders are paused. Check the original protocol to retrieve its result.",
                    "A resposta foi interrompida. Novos pedidos estão bloqueados. Consulte o protocolo original para recuperar o resultado.",
                  )}
                </p>
                <code>{state.pending.id}</code>
                <p>
                  {state.pending.selected.item} ·{" "}
                  {money(locale, state.pending.selected, state.pending.selected.totalCents)}
                </p>
                <button type="button" onClick={() => void send({ op: "verify", id: state.pending?.id })}>
                  {t("Check original order", "Consultar pedido original")}
                </button>
              </div>
            ) : (
              state.writes && (
                <>
                  {(state.notice === "expired" || expired) && (
                    <p role="alert">
                      {t("This quote expired. Start a fresh search.", "A cotação venceu. Faça uma nova busca.")}
                    </p>
                  )}
                  {state.notice === "declined" && (
                    <p role="alert">
                      {t(
                        "The supplier declined the original request. No purchase was made.",
                        "O fornecedor recusou o pedido original. Nenhuma compra foi realizada.",
                      )}
                    </p>
                  )}
                  {state.notice === "sold-out" && (
                    <p role="alert">{t("Sold out. No order was placed.", "Esgotado. Nenhum pedido foi registrado.")}</p>
                  )}
                  {(state.review || state.offers.length > 0) && (
                    <div className="oc-meta">
                      <span>{options.find(([k]) => k === chosen)?.[1]}</span>
                      <span>
                        {t("Valid until ", "Válida até ")}
                        {new Date(state.expiresAt).toLocaleTimeString(locale)}
                      </span>
                    </div>
                  )}
                  {state.review ? (
                    <Checkout
                      key={state.review.id}
                      check={state.review}
                      t={t}
                      locale={locale}
                      send={send}
                      expired={expired}
                    />
                  ) : state.offers.length ? (
                    <div className="oc-panel">
                      <div className="oc-options">
                        {state.offers.map((o, index) => (
                          <article key={o.sku} className="oc-option">
                            <Summary offer={o} locale={locale} t={t} />
                            <button
                              type="button"
                              disabled={expired || o.quantity > o.available}
                              onClick={() => void send({ op: "select", index })}
                            >
                              {o.quantity > o.available
                                ? t("Insufficient inventory", "Estoque insuficiente")
                                : t("Review", "Conferir")}{" "}
                              · {o.item}
                            </button>
                          </article>
                        ))}
                      </div>
                      <div>
                        <button type="button" onClick={() => void send({ op: "discard" })}>
                          {t("New search", "Nova busca")}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <form
                      className="oc-panel"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void search();
                      }}
                    >
                      <fieldset className="oc-row" aria-label={t("Category", "Categoria")}>
                        {(["hotel", "flight", "product"] as const).map((v, i) => (
                          <button type="button" key={v} aria-pressed={kind === v} onClick={() => setKind(v)}>
                            {[t("Hotels", "Hotéis"), t("Flights", "Voos"), t("Shopping", "Compras")][i]}
                          </button>
                        ))}
                      </fieldset>
                      <p>
                        {kind === "hotel"
                          ? t("San Francisco · nightly rates", "São Francisco · valor por diária")
                          : kind === "flight"
                            ? t(
                                "Miami to San Francisco · one way · local times",
                                "Miami para São Francisco · só ida · horários locais",
                              )
                            : t(
                                "Travel backpacks · compare shipping and style",
                                "Mochilas de viagem · compare frete e modelo",
                              )}
                      </p>
                      <div className="oc-fields">
                        {kind !== "product" && (
                          <label>
                            {kind === "hotel" ? t("Check-in", "Entrada") : t("Departure", "Partida")}
                            <input
                              type="date"
                              min={day(1)}
                              max={day(180)}
                              value={date}
                              required
                              onChange={(e) => setDate(e.target.value)}
                            />
                          </label>
                        )}
                        {kind === "hotel" && (
                          <label>
                            {t("Nights", "Diárias")}
                            <select value={nights} onChange={(e) => setNights(Number(e.target.value))}>
                              {Array.from({ length: 14 }, (_, i) => i + 1).map((n) => (
                                <option key={n}>{n}</option>
                              ))}
                            </select>
                          </label>
                        )}
                        <label>
                          {kind === "hotel"
                            ? t("Rooms", "Quartos")
                            : kind === "flight"
                              ? t("Passengers", "Passageiros")
                              : t("Quantity", "Quantidade")}
                          <select value={quantity} onChange={(e) => quantitySet(Number(e.target.value))}>
                            {[1, 2, 3, 4].map((n) => (
                              <option key={n}>{n}</option>
                            ))}
                          </select>
                        </label>
                        <label>
                          {t("Test condition", "Cenário de teste")}
                          <select value={scenario} onChange={(e) => setScenario(e.target.value)}>
                            {options.map(([value, title]) => (
                              <option key={value} value={value}>
                                {title}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <div>
                        <button className="oc-primary" type="submit">
                          {t("Compare offers", "Comparar ofertas")}
                        </button>
                      </div>
                    </form>
                  )}
                </>
              )
            )}
            {state.receipts.length > 0 && (
              <>
                <h4>{t("Your simulated receipts", "Seus comprovantes simulados")}</h4>
                {state.receipts.map((r) => (
                  <RecordView
                    key={r.id + "-" + state.version}
                    r={r}
                    t={t}
                    locale={locale}
                    send={send}
                    enabled={state.writes && receiptMode}
                  />
                ))}
              </>
            )}
          </fieldset>
        </>
      )}
    </section>
  );
}
