import { chartSlices, smoothPath } from "@cyryx-orbit/ui/sky/chart";
import { sha256 } from "../crypto";
import { rasterOwnSvg } from "../live/svg";

/**
 * A reply's charts for an outside chat (ADR 0187 addendum of 2026-12-10). The apps draw a ```chart block as a card; a
 * chat app would show its JSON. Here the first few are drawn as pictures sent beside the words, each block's place in
 * the text keeping its title, and any other one becomes its title and one short line per point, so the numbers arrive
 * either way.
 */

/** Pictures per reply: past this a chat fills with images, and the rest go as lines. */
export const SURFACE_CHARTS_MAX = 3;
const MAX_POINTS = 24;
const MAX_SERIES = 3;
const WIDTH = 1200;
const HEIGHT = 720;

type Chart = {
  type: "bar" | "line" | "pie" | "number";
  title: string;
  subtitle: string | null;
  unit: string | null;
  labels: string[];
  series: { name: string; values: number[] }[];
  value: number | null;
  delta: string | null;
};

const FENCE = /```chart[^\S\n]*\n([\s\S]*?)\n?```/g;

const short = (v: unknown, max: number) =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : typeof v === "number" ? String(v) : null;

/** The block's JSON as a chart we can draw honestly, or null (it then stays as the agent wrote it). */
export function readChart(source: string): Chart | null {
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const type = o.type === "kpi" ? "number" : o.type;
  if (type !== "bar" && type !== "line" && type !== "pie" && type !== "number") return null;
  const title = short(o.title, 120);
  if (!title) return null;
  const labels = (Array.isArray(o.labels) ? o.labels : []).map((l) => short(l, 60));
  if (labels.length > MAX_POINTS || labels.some((l) => l === null)) return null;
  const series: Chart["series"] = [];
  for (const s of Array.isArray(o.series) ? o.series : []) {
    const values = (s as { values?: unknown } | null)?.values;
    if (!Array.isArray(values) || values.length !== labels.length) return null;
    if (!values.every((v) => typeof v === "number" && Number.isFinite(v))) return null;
    series.push({ name: short((s as { name?: unknown }).name, 40) ?? "", values: values as number[] });
  }
  if (series.length > MAX_SERIES) return null;
  const chart: Chart = {
    type,
    title,
    subtitle: short(o.subtitle, 160),
    unit: short(o.unit, 8),
    labels: labels as string[],
    series,
    value: null,
    delta: null,
  };
  if (type === "number") {
    if (typeof o.value !== "number" || !Number.isFinite(o.value)) return null;
    return { ...chart, value: o.value, delta: short(o.delta, 60) };
  }
  if (labels.length < 2 || series.length === 0) return null;
  if (type === "pie") {
    const values = series[0]?.values ?? [];
    if (series.length !== 1 || values.some((v) => v < 0) || values.reduce((a, b) => a + b, 0) <= 0) return null;
  }
  return chart;
}

const BEFORE = new Set(["R$", "US$", "$", "€", "£"]);

function valueText(value: number, unit: string | null, locale: string) {
  let n: string;
  try {
    n = new Intl.NumberFormat(locale, { maximumFractionDigits: Math.abs(value) < 10 ? 2 : 1 }).format(value);
  } catch {
    n = String(value);
  }
  if (!unit) return n;
  if (unit === "%") return `${n}%`;
  return BEFORE.has(unit) ? `${unit} ${n}` : `${n} ${unit}`;
}

/** The chart as words: its title, then each point on a line ("Jan: 12 · 15" for several series). */
export function chartLines(chart: Chart, locale: string): string {
  if (chart.type === "number" && chart.value !== null) {
    return [`**${chart.title}**`, valueText(chart.value, chart.unit, locale), chart.delta].filter(Boolean).join("\n");
  }
  const named = chart.series.length > 1;
  const legend = named
    ? chart.series
        .map((s) => s.name)
        .filter(Boolean)
        .join(" · ")
    : "";
  const rows = chart.labels.map(
    (label, i) => `${label}: ${chart.series.map((s) => valueText(s.values[i] ?? 0, chart.unit, locale)).join(" · ")}`,
  );
  return [`**${chart.title}**`, ...(legend ? [legend] : []), ...rows].join("\n");
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const r1 = (v: number) => Math.round(v * 10) / 10;

const INK = "#eef1f8";
const MUTED = "#98a2b8";
const RULE = "#262f45";
const FONT = `font-family="Geist, sans-serif"`;

/** The chart drawn as the dark chart card: title, plot, labels, and a legend for several series or a pie. */
export function chartSvg(chart: Chart, locale: string): string {
  const tones = chartSlices("sky", true);
  const parts: string[] = [];
  const text = (x: number, y: number, s: string, size: number, fill = INK, extra = "") =>
    parts.push(`<text x="${r1(x)}" y="${r1(y)}" font-size="${size}" fill="${fill}" ${FONT} ${extra}>${xml(s)}</text>`);
  parts.push(`<rect width="${WIDTH}" height="${HEIGHT}" rx="40" fill="#0e1322"/>`);
  parts.push(
    `<rect x="1" y="1" width="${WIDTH - 2}" height="${HEIGHT - 2}" rx="39" fill="none" stroke="${RULE}" stroke-width="2"/>`,
  );
  text(64, 96, chart.title, 40, INK, `font-weight="700"`);
  if (chart.subtitle) text(64, 140, chart.subtitle, 26, MUTED);
  const top = chart.subtitle ? 196 : 168;
  if (chart.type === "number" && chart.value !== null) {
    text(
      WIDTH / 2,
      420,
      valueText(chart.value, chart.unit, locale),
      150,
      INK,
      `font-weight="700" text-anchor="middle"`,
    );
    if (chart.delta) text(WIDTH / 2, 500, chart.delta, 34, MUTED, `text-anchor="middle"`);
    return frame(parts);
  }
  if (chart.type === "pie") {
    const values = chart.series[0]?.values ?? [];
    const total = values.reduce((a, b) => a + b, 0);
    const cx = 340;
    const cy = (top + HEIGHT - 40) / 2 + 10;
    const outer = Math.min(220, (HEIGHT - 40 - top) / 2);
    const inner = outer * 0.58;
    let at = -Math.PI / 2;
    values.forEach((v, i) => {
      const sweep = total > 0 ? (v / total) * Math.PI * 2 : 0;
      if (sweep <= 0) return;
      const end = at + Math.min(sweep, Math.PI * 2 - 0.0001);
      const big = sweep > Math.PI ? 1 : 0;
      const p = (r: number, a: number) => `${r1(cx + r * Math.cos(a))},${r1(cy + r * Math.sin(a))}`;
      parts.push(
        `<path d="M${p(outer, at)} A${outer},${outer} 0 ${big} 1 ${p(outer, end)} L${p(inner, end)} A${inner},${inner} 0 ${big} 0 ${p(inner, at)} Z" fill="${tones[i % tones.length]}" stroke="#0e1322" stroke-width="4"/>`,
      );
      at += sweep;
    });
    const rows = Math.min(chart.labels.length, 10);
    const step = Math.min(52, (HEIGHT - 80 - top) / Math.max(rows, 1));
    chart.labels.slice(0, rows).forEach((label, i) => {
      const y = top + 30 + i * step;
      const share = total > 0 ? ((values[i] ?? 0) / total) * 100 : 0;
      parts.push(`<rect x="660" y="${r1(y - 20)}" width="24" height="24" rx="7" fill="${tones[i % tones.length]}"/>`);
      text(700, y, label, 26);
      text(1136, y, valueText(Math.round(share * 10) / 10, "%", locale), 26, MUTED, `text-anchor="end"`);
    });
    return frame(parts);
  }
  // Bars and lines share the frame: rules with their values on the left, labels under the plot.
  const all = chart.series.flatMap((s) => s.values);
  // Rules on round values: a step of 1, 2, 2.5 or 5 times a power of ten, the plot stretched to the next one.
  const span = Math.max(0, ...all) - Math.min(0, ...all) || 1;
  const power = 10 ** Math.floor(Math.log10(span / 4));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * power * 4 >= span) ?? 10) * power;
  const low = Math.floor(Math.min(0, ...all) / step) * step;
  const high = Math.max(low + step, Math.ceil(Math.max(0, ...all) / step) * step);
  const rules = Math.round((high - low) / step);
  const left = 150;
  const right = WIDTH - 64;
  const legend = chart.series.length > 1;
  const plotTop = top + (legend ? 56 : 16);
  const bottom = HEIGHT - 96;
  const y = (v: number) => bottom - ((v - low) / (high - low || 1)) * (bottom - plotTop);
  for (let k = 0; k <= rules; k++) {
    const v = low + step * k;
    parts.push(
      `<line x1="${left}" x2="${right}" y1="${r1(y(v))}" y2="${r1(y(v))}" stroke="${RULE}" stroke-width="2"/>`,
    );
    text(left - 16, y(v) + 9, valueText(v, chart.unit, locale), 22, MUTED, `text-anchor="end"`);
  }
  if (legend) {
    let x = left;
    chart.series.forEach((s, i) => {
      parts.push(`<rect x="${r1(x)}" y="${top + 4}" width="22" height="22" rx="6" fill="${tones[i % tones.length]}"/>`);
      text(x + 32, top + 23, s.name || "—", 24);
      x += 64 + Math.min(260, (s.name || "—").length * 14);
    });
  }
  const count = chart.labels.length;
  const slot = (right - left) / count;
  const every = Math.ceil(count / 12);
  chart.labels.forEach((label, i) => {
    if (i % every !== 0) return;
    const cut = label.length > 14 ? `${label.slice(0, 13)}…` : label;
    text(left + slot * (i + 0.5), bottom + 40, cut, 22, MUTED, `text-anchor="middle"`);
  });
  if (chart.type === "bar") {
    const group = slot * 0.72;
    const width = group / chart.series.length;
    chart.series.forEach((s, j) => {
      s.values.forEach((v, i) => {
        const x = left + slot * i + (slot - group) / 2 + width * j;
        const a = y(Math.max(v, 0));
        const b = y(Math.min(v, 0));
        const h = Math.max(2, b - a);
        parts.push(
          `<rect x="${r1(x + 2)}" y="${r1(a)}" width="${r1(Math.max(2, width - 4))}" height="${r1(h)}" rx="${r1(Math.min(8, (width - 4) / 3))}" fill="${tones[j % tones.length]}"/>`,
        );
      });
    });
  } else {
    chart.series.forEach((s, j) => {
      const points = s.values.map((v, i) => [left + slot * (i + 0.5), y(v)] as [number, number]);
      parts.push(
        `<path d="${smoothPath(points)}" fill="none" stroke="${tones[j % tones.length]}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`,
      );
      if (count <= 12) {
        for (const [px, py] of points)
          parts.push(
            `<circle cx="${r1(px)}" cy="${r1(py)}" r="7" fill="#0e1322" stroke="${tones[j % tones.length]}" stroke-width="4"/>`,
          );
      }
    });
  }
  return frame(parts);
}

const frame = (parts: string[]) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">${parts.join("")}</svg>`;

/** A chart's picture id: the same for the same message and place, shaped as the ids files have. */
export function chartFileId(messageId: string, index: number): string {
  const h = sha256(`surface-chart:${messageId}:${index}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Drawn pictures kept a while, so listing a reply and sending it draw each chart once. */
const drawn = new Map<string, Uint8Array>();
const KEEP = 64;

async function pictureOf(id: string, chart: Chart, locale: string): Promise<Uint8Array | null> {
  const key = `${id}:${locale}`;
  const kept = drawn.get(key);
  if (kept) return kept;
  const png = await rasterOwnSvg(chartSvg(chart, locale), { width: WIDTH });
  if (!png) return null;
  if (drawn.size >= KEEP) drawn.delete(drawn.keys().next().value as string);
  drawn.set(key, png);
  return png;
}

export type ChartPicture = { id: string; name: string; contentType: "image/png"; size: number };

/**
 * A reply's words and chart pictures for an outside chat: up to `SURFACE_CHARTS_MAX` charts drawn (`pictures`, where
 * this process can draw) with their title left in the text, the rest written as lines. A block that isn't a chart
 * stays as written.
 */
export async function chartsFor(
  messageId: string,
  body: string,
  locale: string,
  pictures: boolean,
): Promise<{ text: string; files: ChartPicture[] }> {
  if (!body.includes("```chart")) return { text: body, files: [] };
  const files: ChartPicture[] = [];
  const found = [...body.matchAll(FENCE)];
  let text = "";
  let from = 0;
  for (const [index, match] of found.entries()) {
    const chart = readChart(match[1] ?? "");
    text += body.slice(from, match.index);
    from = (match.index ?? 0) + match[0].length;
    if (!chart) {
      text += match[0];
      continue;
    }
    const id = chartFileId(messageId, index);
    const png = pictures && files.length < SURFACE_CHARTS_MAX ? await pictureOf(id, chart, locale) : null;
    if (png) {
      files.push({ id, name: `chart-${files.length + 1}.png`, contentType: "image/png", size: png.byteLength });
      text += `**${chart.title}**`;
    } else {
      text += chartLines(chart, locale);
    }
  }
  return { text: text + body.slice(from), files };
}

/** The bytes of one of a reply's chart pictures, by its id; null when the reply has no such chart. */
export async function chartPictureBytes(messageId: string, body: string, locale: string, id: string) {
  const found = [...body.matchAll(FENCE)];
  for (const [index, match] of found.entries()) {
    if (chartFileId(messageId, index) !== id) continue;
    const chart = readChart(match[1] ?? "");
    return chart ? pictureOf(id, chart, locale) : null;
  }
  return null;
}
