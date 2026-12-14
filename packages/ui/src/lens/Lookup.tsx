import { useRef, useState } from "react";
import type { LensRecord, LensSource } from "./selection";

type Props = {
  pt: boolean;
  full: boolean;
  selected: LensRecord[];
  search: (source: LensSource, query: string, show: (items: LensRecord[]) => void) => void;
  choose: (record: LensRecord) => void;
};
export function Lookup({ pt, full, selected, search, choose }: Props) {
  const t = (en: string, br: string) => (pt ? br : en);
  const revision = useRef(0);
  const [source, setSource] = useState<LensSource>("wiki");
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<LensRecord[]>();
  const kinds: Record<LensSource, string> = {
    wiki: t("Wiki pages", "Páginas da wiki"),
    message: t("Channel messages", "Mensagens de canais"),
    event: t("Shared events", "Eventos compartilhados"),
  };
  const detail = {
    wiki: t(
      "Matches page titles and text. Only pages both you and the selected Orbi can read are available.",
      "Busca em títulos e textos de páginas visíveis para você e o Orbi escolhido.",
    ),
    message: t(
      "Top-level messages by people in shared public channels from the past 90 days.",
      "Mensagens principais de pessoas em canais públicos compartilhados nos últimos 90 dias.",
    ),
    event: t(
      "Search event titles from 30 days ago to 60 days ahead. You and the Orbi must both be invited.",
      "Busca por título de 30 dias atrás até 60 dias à frente. Você e o Orbi devem estar entre os convidados.",
    ),
  };
  return (
    <details
      className="ol-lookup"
      onToggle={(e) => {
        if (!e.currentTarget.open) {
          revision.current++;
          setTerm("");
          setResults(undefined);
        }
      }}
    >
      <summary>{t("Find a workspace source", "Buscar uma fonte no workspace")}</summary>
      <p>
        {t(
          "Only your search term and choices go to this workspace. No AI call. Select an excerpt, review it and press Send to include it in a question.",
          "Somente o termo e as escolhas vão para o workspace. A busca não usa IA. Selecione um trecho, revise e clique em Enviar para incluí-lo na pergunta.",
        )}
      </p>
      <label>
        {t("Source", "Fonte")}
        <select
          value={source}
          onChange={(e) => {
            setSource(e.target.value as LensSource);
            setTerm("");
            setResults(undefined);
          }}
        >
          {(["wiki", "message", "event"] as const).map((s) => (
            <option key={s} value={s}>
              {kinds[s]}
            </option>
          ))}
        </select>
      </label>
      <small>{detail[source]}</small>
      <div className="ol-row">
        <input
          type="search"
          spellCheck={false}
          autoComplete="off"
          aria-label={t("Search term", "Termo de busca")}
          placeholder={t("At least two characters", "Pelo menos dois caracteres")}
          maxLength={120}
          value={term}
          onChange={(e) => {
            setTerm(e.target.value);
            setResults(undefined);
          }}
        />
        <button
          type="button"
          disabled={full || term.trim().length < 2}
          onClick={() => {
            setResults(undefined);
            const current = ++revision.current;
            search(source, term.trim(), (items) => {
              if (current === revision.current) setResults(items);
            });
          }}
        >
          {t("Search workspace", "Buscar no workspace")}
        </button>
      </div>
      {results && (
        <p role="status">
          {!results.length
            ? t(
                "No accessible results. Check permissions or refine your search.",
                "Nenhum resultado disponível. Confira as permissões ou refine a busca.",
              )
            : results.length > 1
              ? t(
                  "Several records match. Choose the exact excerpt you mean.",
                  "Há vários resultados. Escolha o trecho correto.",
                )
              : t("Review the excerpt before selecting it.", "Revise o trecho antes de selecioná-lo.")}
        </p>
      )}
      {results?.map((r) => {
        const included = selected.some(
          (s) =>
            r.ref.source === s.ref.source &&
            r.ref.id === s.ref.id &&
            r.ref.occurrence === s.ref.occurrence &&
            r.ref.offset === s.ref.offset,
        );
        return (
          <div className="ol-item" key={r.ref.proof}>
            <strong>{r.title}</strong>
            <small className="ol-version">{r.version}</small>
            <p dir="auto" className="ol-excerpt">
              {r.excerpt}
            </p>
            <button
              type="button"
              disabled={included || full}
              onClick={() => {
                choose(r);
                setResults(undefined);
                setTerm("");
              }}
            >
              {included ? t("Selected", "Selecionado") : t("Add this excerpt", "Adicionar este trecho")}
            </button>
          </div>
        );
      })}
    </details>
  );
}
