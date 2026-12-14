import type { TextWidgetSpec, WidgetSpec } from "./spec";

type Page = NonNullable<TextWidgetSpec["page"]>;
const escapeHtml = (s: unknown) =>
  String(s ?? "—")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const emphasis = (line: string) =>
  escapeHtml(line)
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\x60([^\x60\n]+)\x60/g, "<code>$1</code>");
const tags = new Set(
  "h1 h2 h3 h4 h5 h6 p div span b i strong em br hr code pre blockquote ul ol li details summary table thead tbody tfoot th tr td caption".split(
    " ",
  ),
);

/** Rebuild only known, attribute-free elements. No source tag or attribute reaches a browser verbatim. */
export function reportMarkup(page: Page): string {
  if (page.format === "markdown")
    return page.body
      .split(/\r?\n/)
      .map((line) => {
        const heading = /^(#{1,6})\s+(.+)/.exec(line);
        if (heading) return `<h${heading[1]?.length}>${emphasis(heading[2] ?? "")}</h${heading[1]?.length}>`;
        return line.trim() ? `<p>${emphasis(line.replace(/^[-*] /, "• "))}</p>` : "";
      })
      .join("\n");
  const stack: string[] = [];
  let out = "";
  for (const part of page.body.split(/(<[^<>]*>)/g)) {
    const tag = /^<(\/?)([a-zA-Z][\w-]*)(?:\s[^<>]*)?\/?>$/s.exec(part);
    if (!tag) {
      // Character references are decoded once by the HTML text tokenizer, never re-parsed as tags.
      out += escapeHtml(part).replace(/&amp;((?:#[0-9]+|#x[0-9a-f]+|[a-z][a-z0-9]*);)/gi, "&$1");
      continue;
    }
    const name = (tag[2] ?? "").toLowerCase();
    if (!tags.has(name)) continue;
    if (tag[1]) {
      if (stack.at(-1) === name) {
        out += `</${stack.pop()}>`;
      }
    } else if (stack.length < 32) {
      out += `<${name}>`;
      if (name !== "br" && name !== "hr") stack.push(name);
    }
  }
  return (
    out +
    stack
      .reverse()
      .map((n) => `</${n}>`)
      .join("")
  );
}

const grid = (cols: string[], rows: (string | number | null)[][]) =>
  `<div class="scroll"><table><thead><tr>${cols.map((c) => `<th scope="col">${escapeHtml(c)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((v) => `<td>${escapeHtml(v)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
const value = (m: { value: number; prefix?: string; suffix?: string }) =>
  escapeHtml([m.prefix, m.value, m.suffix].filter((x) => x !== undefined).join(" "));
function content(s: WidgetSpec): string {
  switch (s.kind) {
    case "text":
      return s.page ? reportMarkup(s.page) : s.items.map((x) => `<p>${emphasis(x)}</p>`).join("");
    case "table":
      return grid(s.columns, s.rows);
    case "list":
      return `<ul>${s.rows.map((r) => `<li>${escapeHtml(r.text)} ${escapeHtml(r.meta ?? "")}</li>`).join("")}</ul>`;
    case "kpi":
      return (
        `<strong>${value(s)}</strong> ${escapeHtml(s.delta?.text ?? "")}` +
        (s.spark ? grid(s.sparkLabels ?? s.spark.map((_, i) => String(i + 1)), [s.spark]) : "")
      );
    case "metrics":
      return `<dl>${s.metrics.map((m) => `<div><dt>${escapeHtml(m.label)}</dt><dd>${value(m)}</dd></div>`).join("")}</dl>`;
    case "goal":
      return `<progress max="100" value="${escapeHtml(s.pct)}"></progress> ${escapeHtml(s.pct)}% · ${escapeHtml(s.line)}`;
    case "line":
    case "bars": {
      const max = Math.max(1, ...s.values.map(Math.abs));
      const bars = s.values
        .map(
          (v, i) =>
            `<div class="series"><span>${escapeHtml(s.labels[i])}</span><meter min="0" max="${max}" value="${Math.abs(v)}"></meter><b>${escapeHtml(v)} ${escapeHtml(s.unit ?? "")}</b></div>`,
        )
        .join("");
      return bars;
    }
  }
}

/** Static allowlist. Never include prompts, links, connector names, internal IDs, actions or comments. */
export function reportDocument(
  title: string,
  about: string,
  widgets: readonly { title: string; spec: WidgetSpec | null; refreshedAt: string | null; status: string }[],
): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${escapeHtml(title)}</title><style>
  :root{color-scheme:light dark;font:16px/1.55 system-ui,sans-serif}body{max-width:900px;margin:auto;padding:clamp(16px,4vw,42px);overflow-wrap:anywhere}
  article{border-top:1px solid #8886;padding:16px 0;margin-top:24px}h1,h2,h3{line-height:1.2}small,dt{opacity:.75}
  .scroll,pre{overflow:auto}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{padding:8px;text-align:start;border-bottom:1px solid #8885}
  dl{display:flex;gap:24px;flex-wrap:wrap}dd,strong{font-weight:650}dd{font-size:1.6rem;margin:0}.series{display:grid;grid-template-columns:1fr 2fr 1fr;gap:10px;align-items:center}meter{width:100%}progress,meter{accent-color:#6963cc}
  </style></head><body><h1>${escapeHtml(title)}</h1>${about ? `<p>${escapeHtml(about)}</p>` : ""}${widgets.map((w) => `<article><h2>${escapeHtml(w.title)}</h2><small>${escapeHtml(w.status)} · ${escapeHtml(w.refreshedAt)}</small>${w.spec ? content(w.spec) : "—"}${w.spec && "note" in w.spec && w.spec.note ? `<p>${escapeHtml(w.spec.note)}</p>` : ""}</article>`).join("")}</body></html>`;
}
