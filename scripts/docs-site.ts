/**
 * Writes the docs pages of the public site (`DOCS_SITE`, the landing) from the help pages in `packages/i18n/src/help`,
 * so every link the apps, the installer and the server's messages give (`docsUrl`, `helpDocsUrl`, `INSTALL_DOCS_URL`)
 * opens a page: `docs/` and `docs/<slug>/` in English, the same under each language's folder (`pt/`, `zh/`, `es/`…)
 * for the pages it translated, the Terms of Use and Privacy Policy (`terms/`, `privacy/`, `pt/termos/`,
 * `pt/privacidade/`, from `packages/i18n/src/legal`, which the app shows at its own `/terms` and `/privacy`) and
 * `download/`. Static HTML, no script, the site's own look.
 *   bun scripts/docs-site.ts <site folder>
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DOCS_SITE, docsUrl } from "../packages/i18n/src/docs";
import { HELP, HELP_PAGES, type HelpBlock, type HelpSlug, helpInline } from "../packages/i18n/src/help";
import { type LegalKind, legalDocuments, legalInline } from "../packages/i18n/src/legal";
import { type AppLocale, LOCALE_CODES, localeInfo } from "../packages/i18n/src/locale";

const out = process.argv[2];
if (!out) {
  console.error("usage: bun scripts/docs-site.ts <site folder>");
  process.exit(2);
}

const SLUGS = Object.keys(HELP_PAGES) as HelpSlug[];

/**
 * The guides to running Orbit on one's own servers come with a license to do so (ADR 0274), so they stay in the repository
 * and off the public site: no page lists or links them, and their addresses answer with a short note in their stead,
 * since the installer, the setup and the apps of a licensed server still link there (`INSTALL_DOCS_URL`).
 */
const LICENSED: ReadonlySet<HelpSlug> = new Set<HelpSlug>(["install-on-a-server", "run-on-your-computer"]);
const LICENSE_CONTACT = "contact@orbitteam.io";

/** The few words of the pages' frame, per language. */
const FRAME: Record<AppLocale, { docs: string; all: string; invite: string; other: string }> = {
  en: { docs: "Docs", all: "All pages", invite: "Request an invite", other: "Other languages" },
  "pt-BR": { docs: "Documentação", all: "Todas as páginas", invite: "Pedir convite", other: "Outros idiomas" },
  es: { docs: "Documentación", all: "Todas las páginas", invite: "Pedir invitación", other: "Otros idiomas" },
  fr: { docs: "Documentation", all: "Toutes les pages", invite: "Demander une invitation", other: "Autres langues" },
  de: { docs: "Dokumentation", all: "Alle Seiten", invite: "Einladung anfragen", other: "Andere Sprachen" },
  it: { docs: "Documentazione", all: "Tutte le pagine", invite: "Chiedi un invito", other: "Altre lingue" },
  nl: { docs: "Documentatie", all: "Alle pagina's", invite: "Uitnodiging aanvragen", other: "Andere talen" },
  ja: { docs: "ドキュメント", all: "すべてのページ", invite: "招待をリクエスト", other: "ほかの言語" },
  ko: { docs: "문서", all: "모든 페이지", invite: "초대 요청", other: "다른 언어" },
  "zh-Hans": { docs: "文档", all: "所有页面", invite: "申请邀请", other: "其他语言" },
  id: { docs: "Dokumentasi", all: "Semua halaman", invite: "Minta undangan", other: "Bahasa lain" },
  tr: { docs: "Belgeler", all: "Tüm sayfalar", invite: "Davet iste", other: "Diğer diller" },
  pl: { docs: "Dokumentacja", all: "Wszystkie strony", invite: "Poproś o zaproszenie", other: "Inne języki" },
  ru: { docs: "Документация", all: "Все страницы", invite: "Запросить приглашение", other: "Другие языки" },
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** The address as a path on this site, so the pages work on a preview host too. */
const local = (url: string) => (url.startsWith(DOCS_SITE) ? url.slice(DOCS_SITE.length) || "/" : url);
const pageUrl = (locale: AppLocale, slug?: string) =>
  local(docsUrl(HELP[locale][slug as HelpSlug] || !slug ? locale : "en", slug));

/** `/help/<slug>#id` inside a page reads as that page in the same language; a licensed guide's, as no link. */
function href(raw: string, locale: AppLocale): string | null {
  const help = /^\/help\/([\w-]+)(#[\w-]+)?$/.exec(raw);
  if (help) return LICENSED.has(help[1] as HelpSlug) ? null : pageUrl(locale, help[1]) + (help[2] ?? "");
  return raw;
}

function inline(line: string, locale: AppLocale) {
  return helpInline(line)
    .map((p) => {
      if (p.kind === "bold") return `<b>${esc(p.text)}</b>`;
      if (p.kind === "code") return `<code>${esc(p.text)}</code>`;
      if (p.kind === "link") {
        const to = href(p.href, locale);
        if (to === null) return esc(p.text);
        const outside = /^https?:/.test(to) && !to.startsWith(DOCS_SITE);
        return `<a href="${esc(to)}"${outside ? ' rel="noopener"' : ""}>${esc(p.text)}</a>`;
      }
      return esc(p.text);
    })
    .join("");
}

function block(b: HelpBlock, locale: AppLocale) {
  if (typeof b === "string") return `<p>${inline(b, locale)}</p>`;
  if ("list" in b) return `<ul>${b.list.map((li) => `<li>${inline(li, locale)}</li>`).join("")}</ul>`;
  return `<pre><code>${esc(b.code)}</code></pre>`;
}

const STYLE = `
:root { color-scheme: dark; --space: #06070a; --surface: #0f1014; --line: rgba(255,255,255,.09); --ink: #f4f2ed; --muted: #a7a49c; --faint: #6f6d67; --argo: #2f6bff;
  --sans: "Geist", "Segoe UI", system-ui, -apple-system, sans-serif; --mono: "Geist Mono", ui-monospace, "SF Mono", Menlo, monospace; }
* { box-sizing: border-box; }
body { margin: 0; background: radial-gradient(1200px 600px at 70% -10%, rgba(47,107,255,.16), transparent 60%), var(--space); color: var(--ink); font: 16px/1.65 var(--sans); }
a { color: #9db6ff; text-underline-offset: 3px; }
.top { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: 16px; padding: 14px 16px; border-bottom: 1px solid var(--line); background: rgba(6,7,10,.82); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); }
.top__in { display: flex; align-items: center; gap: 16px; width: 100%; max-width: 1080px; margin: 0 auto; }
.brand { color: var(--ink); text-decoration: none; font-weight: 600; font-size: 19px; letter-spacing: -.04em; }
.crumb { color: var(--muted); text-decoration: none; font-size: 14px; }
.top .cta { margin-left: auto; display: inline-flex; align-items: center; height: 36px; padding: 0 14px; border-radius: 10px; background: linear-gradient(180deg,#fff,#dedbd3); color: #0c0d10; font-weight: 600; font-size: 14px; text-decoration: none; white-space: nowrap; }
main { max-width: 760px; margin: 0 auto; padding: 48px 16px 96px; }
h1 { margin: 0; font-size: clamp(32px, 5vw, 46px); line-height: 1.08; letter-spacing: -.035em; }
.summary { margin: 14px 0 0; color: var(--muted); font-size: 18px; }
h2 { margin: 48px 0 0; font-size: 22px; letter-spacing: -.02em; scroll-margin-top: 80px; }
h2 a { color: inherit; text-decoration: none; }
p, ul, pre { margin: 14px 0 0; }
ul { padding-left: 22px; }
li + li { margin-top: 6px; }
code { font: .9em var(--mono); padding: .1em .35em; border-radius: 6px; background: rgba(255,255,255,.07); overflow-wrap: anywhere; }
pre { padding: 14px 16px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); overflow-x: auto; }
pre code { padding: 0; background: none; overflow-wrap: normal; }
.pages { list-style: none; padding: 0; margin: 32px 0 0; display: grid; gap: 10px; }
.pages a { display: block; padding: 16px 18px; border: 1px solid var(--line); border-radius: 14px; background: rgba(15,16,20,.7); color: var(--ink); text-decoration: none; }
.pages a:hover { border-color: rgba(255,255,255,.22); }
.pages b { display: block; font-weight: 600; }
.pages span { display: block; margin-top: 2px; color: var(--muted); font-size: 14.5px; }
.langs { margin-top: 64px; padding-top: 20px; border-top: 1px solid var(--line); font-size: 14px; color: var(--faint); }
.langs a { color: var(--muted); margin-right: 12px; display: inline-block; }
`;

function frame(
  locale: AppLocale,
  title: string,
  body: string,
  others: { locale: AppLocale; url: string }[],
  canonical: string,
  hidden = false,
) {
  const f = FRAME[locale];
  const alternates = others
    .map((o) => `<link rel="alternate" hreflang="${o.locale}" href="${DOCS_SITE}${o.url}">`)
    .join("");
  const langs = others
    .filter((o) => o.locale !== locale)
    .map((o) => `<a href="${o.url}" hreflang="${o.locale}" lang="${o.locale}">${esc(localeInfo(o.locale).native)}</a>`)
    .join("");
  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Orbit</title>
${hidden ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${DOCS_SITE}${canonical}">${alternates}`}
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500&display=swap">
<style>${STYLE}</style>
</head>
<body>
<header class="top"><div class="top__in">
  <a class="brand" href="/">orbit</a>
  <a class="crumb" href="${pageUrl(locale)}">${esc(f.docs)}</a>
  <a class="cta" href="/#invite">${esc(f.invite)}</a>
</div></header>
<main>
${body}
${langs ? `<nav class="langs" aria-label="${esc(f.other)}">${langs}</nav>` : ""}
</main>
</body>
</html>
`;
}

function write(path: string, html: string) {
  const dir = join(out, path);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), html);
}

let count = 0;
for (const locale of LOCALE_CODES) {
  const pages = HELP[locale];
  const have = SLUGS.filter((s) => pages[s]);
  if (have.length === 0) continue;
  const f = FRAME[locale];
  const indexOthers = LOCALE_CODES.filter((l) => SLUGS.some((s) => HELP[l][s])).map((l) => ({
    locale: l,
    url: pageUrl(l),
  }));
  const list = SLUGS.map((slug) => {
    if (LICENSED.has(slug)) return "";
    const doc = pages[slug] ?? HELP.en[slug];
    if (!doc) return "";
    return `<li><a href="${pageUrl(locale, slug)}"><b>${esc(doc.title)}</b><span>${esc(doc.summary)}</span></a></li>`;
  }).join("");
  write(
    pageUrl(locale),
    frame(locale, f.docs, `<h1>${esc(f.docs)}</h1>\n<ul class="pages">${list}</ul>`, indexOthers, pageUrl(locale)),
  );
  count++;
  for (const slug of have) {
    const doc = pages[slug];
    if (!doc) continue;
    if (LICENSED.has(slug)) {
      const note = `<h1>Orbit on your own servers</h1>
<p class="summary">This guide comes with a license to run Orbit on your own servers. To ask for one, write to <a href="mailto:${LICENSE_CONTACT}">${LICENSE_CONTACT}</a>.</p>`;
      write(pageUrl(locale, slug), frame(locale, "Orbit on your own servers", note, [], pageUrl(locale, slug), true));
      count++;
      continue;
    }
    const others = LOCALE_CODES.filter((l) => HELP[l][slug]).map((l) => ({ locale: l, url: pageUrl(l, slug) }));
    const sections = doc.sections
      .map(
        (s) =>
          `<h2 id="${esc(s.id)}"><a href="#${esc(s.id)}">${esc(s.heading)}</a></h2>\n${s.blocks.map((b) => block(b, locale)).join("\n")}`,
      )
      .join("\n");
    const body = `<h1>${esc(doc.title)}</h1>\n<p class="summary">${inline(doc.summary, locale)}</p>\n${sections}`;
    write(pageUrl(locale, slug), frame(locale, doc.title, body, others, pageUrl(locale, slug)));
    count++;
  }
}

/** Where a legal page lives: English at the root, Portuguese in its own words, the rest under their folder. */
const FOLDER: Partial<Record<AppLocale, string>> = { en: "", "pt-BR": "pt/", "zh-Hans": "zh/" };
const LEGAL_PATH: Record<LegalKind, Partial<Record<AppLocale, string>>> = {
  terms: { "pt-BR": "termos" },
  privacy: { "pt-BR": "privacidade" },
};
const legalUrl = (kind: LegalKind, locale: AppLocale) =>
  `/${FOLDER[locale] ?? `${locale}/`}${LEGAL_PATH[kind][locale] ?? kind}`;
const legalLine = (line: string) =>
  legalInline(line)
    .map((p) =>
      p.kind === "bold"
        ? `<b>${esc(p.text)}</b>`
        : p.kind === "link"
          ? `<a href="${esc(p.href)}">${esc(p.text)}</a>`
          : esc(p.text),
    )
    .join("");
for (const kind of ["terms", "privacy"] as const) {
  const docs = legalDocuments[kind];
  const others = LOCALE_CODES.filter((l) => docs[l]).map((l) => ({ locale: l, url: legalUrl(kind, l) }));
  for (const { locale, url } of others) {
    const doc = docs[locale];
    if (!doc) continue;
    const sections = doc.sections
      .map(
        (s) =>
          `<h2 id="${esc(s.id)}"><a href="#${esc(s.id)}">${esc(s.heading)}</a></h2>\n${s.blocks
            .map((b) =>
              typeof b === "string"
                ? `<p>${legalLine(b)}</p>`
                : `<ul>${b.list.map((li) => `<li>${legalLine(li)}</li>`).join("")}</ul>`,
            )
            .join("\n")}`,
      )
      .join("\n");
    const body = `<h1>${esc(doc.title)}</h1>\n<p class="summary">${legalLine(doc.summary)}</p>\n${
      doc.courtesy ? `<p><i>${esc(doc.courtesy)}</i></p>\n` : ""
    }<p class="summary"><time datetime="${esc(doc.updated)}">${esc(doc.updated)}</time></p>\n${sections}`;
    write(url, frame(locale, doc.title, body, others, url));
    count++;
  }
}

/** Where to get Orbit: the browser while the desktop and phone apps are in beta, and a license for one's own servers (ADR 0274). */
write(
  "download",
  frame(
    "en",
    "Download",
    `<h1>Download Orbit</h1>
<p class="summary">Orbit Cloud runs in any browser. The desktop and phone apps are in beta and are not available for download yet.</p>
<ul class="pages">
<li><a href="https://app.orbitteam.io/login"><b>Open Orbit in the browser</b><span>Sign in to your workspace on Orbit Cloud</span></a></li>
<li><a href="mailto:contact@orbitteam.io"><b>Your own servers</b><span>Orbit is available by license: write to contact@orbitteam.io</span></a></li>
</ul>`,
    [{ locale: "en", url: "/download" }],
    "/download",
  ),
);
count++;
console.log(`${count} pages written to ${out}`);
