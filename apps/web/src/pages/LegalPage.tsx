import {
  accountDeletionDocument,
  type LegalBlock,
  type LegalKind,
  legalDocument,
  legalInline,
} from "@cyryx-orbit/i18n/legal";
import { Logo, Select } from "@cyryx-orbit/ui";
import { Link } from "@tanstack/react-router";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { SupportLine } from "@/components/Standing";
import { type LocaleCode, locales, usePageT } from "@/i18n";
import { useDocumentTitle } from "@/lib/desktop";
import "./legal.css";

/**
 * Orbit Cloud's Terms of Use and Privacy Policy (`/terms`, `/privacy` on the Cloud): public pages, the same
 * text as the landing page's (`@cyryx-orbit/i18n/legal`), and how to delete an account (`/delete-account`, `deletion`,
 * the page the app stores ask for). They open in English wherever the reader is, and the switch shows the languages
 * that translated them.
 */
export function LegalPage({ kind }: { kind: LegalKind | "deletion" }) {
  const [lang, setLang] = useState<LocaleCode>("en");
  const t = usePageT(lang);
  const doc = kind === "deletion" ? accountDeletionDocument(lang) : legalDocument(kind, lang);
  const otherKind: LegalKind = kind === "privacy" ? "terms" : "privacy";
  const other = legalDocument(otherKind, lang);
  const updated = new Intl.DateTimeFormat(lang, { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(`${doc.updated}T00:00:00Z`),
  );
  useDocumentTitle(`${doc.title} · Orbit`);

  return (
    <div className="legal" lang={lang}>
      <header className="legal__bar">
        <Link to="/" aria-label={t("legal.home")}>
          <Logo size={24} />
        </Link>
        <Select
          size="sm"
          aria-label={t("shell.language")}
          value={lang}
          onValueChange={(v) => setLang(v as LocaleCode)}
          options={locales.map((l) => ({ value: l.code, label: l.label }))}
        />
      </header>
      <main className="page page--narrow">
        <header className="legal__head">
          <h1 className="page-title">{doc.title}</h1>
          <p className="page-sub">{doc.summary}</p>
          <p className="legal__date">{t("legal.updated", { date: updated })}</p>
          {doc.courtesy && <p className="legal__courtesy">{doc.courtesy}</p>}
        </header>
        <nav className="legal__toc" aria-label={t("legal.contents")}>
          <ol>
            {doc.sections.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`}>{s.heading}</a>
              </li>
            ))}
          </ol>
        </nav>
        <article className="md legal__doc">
          {doc.sections.map((s) => (
            <Fragment key={s.id}>
              <h2 id={s.id}>{s.heading}</h2>
              {s.blocks.map((b, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the text is fixed, its order never changes
                <Block key={i} block={b} />
              ))}
            </Fragment>
          ))}
        </article>
        <footer className="legal__foot">
          <Link to={otherKind === "privacy" ? "/privacy" : "/terms"}>{other.title}</Link>
        </footer>
      </main>
    </div>
  );
}

/** `/terms` or `/privacy` on a server with no page of its own for it, and where to ask. */
export function NoLegalPage({ kind }: { kind: LegalKind }) {
  const { t } = useTranslation();
  return (
    <div className="legal">
      <header className="legal__bar">
        <Link to="/" aria-label={t("legal.home")}>
          <Logo size={24} />
        </Link>
      </header>
      <main className="page page--narrow">
        <header className="legal__head">
          <h1 className="page-title">{t(`legal.none.${kind}`)}</h1>
          <p className="page-sub">
            <SupportLine />
          </p>
        </header>
      </main>
    </div>
  );
}

function Block({ block }: { block: LegalBlock }) {
  if (typeof block === "string") return <Inline line={block} />;
  return (
    <ul>
      {block.list.map((item) => (
        <li key={item}>
          <Inline line={item} bare />
        </li>
      ))}
    </ul>
  );
}

function Inline({ line, bare }: { line: string; bare?: boolean }) {
  const parts = legalInline(line).map((p, i) =>
    p.kind === "bold" ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: pieces of one fixed line
      <strong key={i}>{p.text}</strong>
    ) : p.kind === "link" ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: pieces of one fixed line
      <a key={i} href={p.href} className="ac-link">
        {p.text}
      </a>
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: pieces of one fixed line
      <Fragment key={i}>{p.text}</Fragment>
    ),
  );
  return bare ? parts : <p>{parts}</p>;
}
