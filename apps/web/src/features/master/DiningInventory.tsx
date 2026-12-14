import type { Conditions, DiningSearch, DiningVenue } from "@cyryx-orbit/client/lib/dining";
import { useId, useRef, useState } from "react";

type Props = {
  search: DiningSearch;
  pt: boolean;
  branch?: string;
  reservable: boolean;
  expired: boolean;
  select: (id: string) => void;
};
function conditions(pt: boolean): Record<Conditions, string> {
  return {
    standard: "",
    deposit: pt ? "Depósito de US$ 25" : "$25 deposit",
    card: pt ? "Exige cartão · US$ 0 agora" : "Card required · $0 now",
    login: pt ? "Login obrigatório" : "Sign-in required",
    enquiry: pt ? "Apenas consulta" : "Availability only",
  };
}

export function DiningInventory({ search, pt, branch, reservable, expired, select }: Props) {
  const [expanded, setExpanded] = useState<string[]>([]);
  const [map, setMap] = useState(false);
  const [listView, setListView] = useState(false);
  const [nearOnly, setNearOnly] = useState(false);
  const [openOnly, setOpenOnly] = useState(false);
  const [ordering, sortBy] = useState("default");
  const [cuisine, filter] = useState("");
  const [compare, toggleCompare] = useState(false);
  const matches = search.venues.filter((v) => !branch || v.id === branch);
  const venues = matches
    .filter((v) => !cuisine || cuisine === v.cuisine)
    .filter(
      (v) => (!nearOnly || v.miles <= 1) && (!openOnly || v.slots.some((slot) => slot.conditions === "standard")),
    );
  // Sort the local projection only. The original provider search and offer IDs remain unchanged.
  if (ordering === "distance") venues.sort((a, b) => a.miles - b.miles);
  if (ordering === "rating") venues.sort((a, b) => b.rating - a.rating || b.reviews - a.reviews);
  if (ordering === "price") venues.sort((a, b) => a.price - b.price || a.miles - b.miles);
  const [chosen, setActive] = useState<string>();
  const active = venues.find((v) => v.id === chosen)?.id ?? venues[0]?.id;
  const list = useRef<HTMLDivElement>(null);
  const prefix = useId();
  const t = (en: string, br: string) => (pt ? br : en);
  const reasons: Record<DiningVenue["status"], string> = {
    available: "",
    full: t("Fully booked for this party", "Sem mesas para este grupo"),
    call: t("Call the restaurant to check", "Consulte diretamente por telefone"),
    uncovered: t("Outside provider coverage", "Sem cobertura do fornecedor"),
    outside_window: t("No slots within two hours", "Sem horários no intervalo de duas horas"),
  };
  const labels = conditions(pt);
  const cuisines = {
    Italian: t("Italian", "Italiana"),
    Japanese: t("Japanese", "Japonesa"),
    French: t("French", "Francesa"),
    Thai: t("Thai", "Tailandesa"),
  };
  function go(id: string | undefined) {
    if (!id) return;
    setActive(id);
    const card = document.getElementById(prefix + id);
    card?.focus({ preventScroll: true });
    if (listView) card?.scrollIntoView?.({ block: "nearest" });
    else if (list.current && card) list.current.scrollLeft = card.offsetLeft - 4;
  }
  if (!matches.length)
    return (
      <p className="od-explain" role="status">
        {search.query.city === "unsupported"
          ? t(
              "The simulator only covers San Francisco. Other cities have no connected inventory.",
              "O simulador cobre somente São Francisco. Não há inventário conectado em outras cidades.",
            )
          : t(
              "No matching venue. Try another time or adjust your filters.",
              "Nenhum local compatível. Tente outro horário ou ajuste os filtros.",
            )}
      </p>
    );
  const index = Math.max(
    0,
    venues.findIndex((venue) => venue.id === active),
  );
  return (
    <section aria-label={t("Availability", "Disponibilidade")} className="od-inventory">
      <div className="od-row">
        <div className="od-grow">
          <h3>
            {search.query.date} · {search.query.party} {t("guests", "pessoas")}
          </h3>
          <p>
            {search.zone} · {t("Simulated at", "Simulado às")}{" "}
            {new Date(search.checkedAt).toLocaleTimeString(pt ? "pt-BR" : "en-US", { timeZone: search.zone })}
          </p>
        </div>
        <button type="button" aria-pressed={listView} onClick={() => setListView((v) => !v)}>
          {listView ? t("Show cards", "Ver cartões") : t("Show list", "Ver lista")}
        </button>
        <button type="button" aria-pressed={compare} onClick={() => toggleCompare(!compare)}>
          {compare ? t("Hide comparison", "Ocultar comparação") : t("Compare", "Comparar")}
        </button>
        <button type="button" aria-pressed={map} onClick={() => setMap(!map)}>
          {map ? t("Hide map", "Ocultar mapa") : t("Show map", "Ver mapa")}
        </button>
        <button
          type="button"
          disabled={index === 0}
          aria-label={t("Previous restaurant", "Restaurante anterior")}
          onClick={() => go(venues[index - 1]?.id)}
        >
          ←
        </button>
        <button
          type="button"
          disabled={!venues.length || index === venues.length - 1}
          aria-label={t("Next restaurant", "Próximo restaurante")}
          onClick={() => go(venues[index + 1]?.id)}
        >
          →
        </button>
      </div>
      <div className="od-row">
        <label>
          {t("Sort by", "Ordenar por")}{" "}
          <select value={ordering} onChange={(e) => sortBy(e.target.value)}>
            <option value="default">{t("Recommended order", "Ordem sugerida")}</option>
            <option value="distance">{t("Distance", "Distância")}</option>
            <option value="price">{t("Lowest price", "Menor preço")}</option>
            <option value="rating">{t("Highest rating", "Melhor avaliação")}</option>
          </select>
        </label>
        {!branch && (
          <label>
            {t("Cuisine", "Cozinha")}{" "}
            <select value={cuisine} onChange={(e) => filter(e.target.value)}>
              <option value="">{t("All cuisines", "Todas")}</option>
              {[...new Set(matches.map((x) => x.cuisine))].map((c) => (
                <option key={c} value={c}>
                  {cuisines[c]}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          <input type="checkbox" checked={nearOnly} onChange={(e) => setNearOnly(e.target.checked)} />
          {t("Within 1 mile", "Até 1 milha")}
        </label>
        <label>
          <input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} />
          {t("With a standard slot", "Com horário sem exigências")}
        </label>
        <span role="status">
          {venues.length
            ? venues.length + t(" venues", " locais")
            : t("No matches. Clear a filter.", "Nenhum resultado. Desmarque um filtro.")}
        </span>
      </div>
      {compare && venues.length > 0 && (
        <div className="od-compare">
          <table>
            <caption>
              {t("Simulation · Choose a row to view its card", "Simulação · Selecione uma linha para ver o cartão")}
            </caption>
            <thead>
              <tr>
                <th scope="col">{t("Restaurant", "Restaurante")}</th>
                <th scope="col">{t("Price", "Preço")}</th>
                <th scope="col">{t("Rating", "Nota")}</th>
                <th scope="col">{t("Distance", "Distância")}</th>
                <th scope="col">{t("Standard times", "Horários sem exigências")}</th>
              </tr>
            </thead>
            <tbody>
              {venues.map((v, i) => (
                <tr key={v.id} data-active={v.id === active}>
                  <th scope="row">
                    <button type="button" aria-pressed={v.id === active} onClick={() => go(v.id)}>
                      {i + 1} · {v.name} · {v.branch}
                    </button>
                  </th>
                  <td>{"$".repeat(v.price)}</td>
                  <td>
                    ★ {v.rating} ({v.reviews})
                  </td>
                  <td>{v.miles} mi</td>
                  <td>
                    {expired
                      ? t("Expired", "Expirado")
                      : v.slots
                          .filter((s) => s.conditions === "standard")
                          .map((s) => s.time + (s.busy ? t(" (busy)", " (ocupado)") : ""))
                          .join(" · ") || "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {map && venues.length > 0 && (
        <div className="od-map">
          <span>{t("Illustrative positions · no route data", "Posições ilustrativas · sem dados de rota")}</span>
          {venues.map((venue, i) => (
            <button
              type="button"
              key={venue.id}
              style={{ left: `${venue.coords[0]}%`, top: `${venue.coords[1]}%` }}
              aria-controls={prefix + venue.id}
              aria-pressed={active === venue.id}
              aria-label={`${venue.name} · ${venue.branch}`}
              onClick={() => go(venue.id)}
            >
              {i + 1}
            </button>
          ))}
        </div>
      )}
      {expired && (
        <p role="status" className="od-warning">
          {t(
            "Inventory expired. Search again for updated times.",
            "A consulta expirou. Busque novamente para atualizar os horários.",
          )}
        </p>
      )}
      <div
        className={listView ? "od-list" : "od-carousel"}
        ref={list}
        onScroll={(event) => {
          if (listView) return;
          const node = event.currentTarget;
          const first = node.firstElementChild;
          if (!first || node.scrollWidth <= node.clientWidth) return;
          const next = venues[Math.round(node.scrollLeft / (first.clientWidth + 12))];
          const selected = document.getElementById(prefix + active);
          if (
            selected &&
            selected.offsetLeft >= node.scrollLeft - 1 &&
            selected.offsetLeft + selected.offsetWidth <= node.scrollLeft + node.clientWidth + 1
          )
            return;
          if (next) setActive(next.id);
        }}
      >
        {venues.map((venue, i) => {
          const all = expanded.includes(venue.id);
          return (
            <article
              key={venue.id}
              tabIndex={-1}
              id={prefix + venue.id}
              data-chosen={active === venue.id}
              aria-label={venue.name + " · " + venue.branch}
              className="od-card"
              onFocus={() => setActive(venue.id)}
            >
              <div className="od-card-title">
                <div className="od-kicker">
                  {i + 1} · {venue.branch} ·{" "}
                  {venue.open ? t("Open now", "Aberto agora") : t("Closed now", "Fechado agora")}
                </div>
                <h4>{venue.name}</h4>
                <div>
                  {cuisines[venue.cuisine]} · {"$".repeat(venue.price)} · {venue.miles} mi
                </div>
              </div>
              <p>{venue.address}</p>
              <p>
                ★ {venue.rating} ({venue.reviews}) · {t("Sample ratings", "Avaliações simuladas")}
              </p>
              <p>
                {venue.accessible ? t("Step-free", "Sem degraus") : t("Stairs", "Com degraus")} ·{" "}
                {venue.patio ? t("Patio", "Terraço") : t("Indoors", "Salão")}
              </p>
              {venue.slots.length === 0 ? (
                <strong>{reasons[venue.status]}</strong>
              ) : (
                <>
                  <div className="od-times">
                    {venue.slots.slice(0, all ? undefined : 3).map((s) => (
                      <button
                        type="button"
                        key={s.id}
                        aria-label={[
                          venue.name,
                          venue.branch,
                          s.time,
                          labels[s.conditions],
                          s.busy ? t("Calendar conflict", "Conflito na agenda") : "",
                        ].join(" ")}
                        onClick={() => select(s.id)}
                        disabled={!reservable || expired || s.conditions !== "standard"}
                      >
                        <b>{s.time}</b>
                        {s.conditions !== "standard" && <small>{labels[s.conditions]}</small>}
                        {s.busy !== null && (
                          <small className={s.busy ? "od-busy" : ""}>
                            {s.busy ? t("Busy", "Ocupado") : t("Free", "Livre")}
                          </small>
                        )}
                      </button>
                    ))}
                  </div>
                  {venue.slots.length > 3 && (
                    <button
                      className="od-plain"
                      type="button"
                      aria-expanded={all}
                      onClick={() =>
                        setExpanded(all ? expanded.filter((id) => id !== venue.id) : [...expanded, venue.id])
                      }
                    >
                      {all ? t("Show fewer", "Ver menos") : `${t("All times", "Ver horários")} (${venue.slots.length})`}
                    </button>
                  )}
                </>
              )}
            </article>
          );
        })}
      </div>
      <p>
        {t(
          "Distances from the sample hotel. Card, deposit, sign-in and enquiry-only slots cannot be booked in this simulator.",
          "Distâncias a partir do hotel fictício. Horários que exigem cartão, depósito ou login e horários de consulta não permitem reserva neste simulador.",
        )}
      </p>
    </section>
  );
}
