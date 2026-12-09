import { layoutGraph } from "../lib/wiki";
import type { BrainGraph, BrainNote, BrainTopic, BrainTopicKind } from "./types";

/** The constellation's topics shown at most: the ones with the most notes. */
export const CONSTELLATION_MAX = 120;

export interface Star {
  topic: BrainTopic;
  x: number;
  y: number;
  /** Radius by how many notes speak of it: 3 to 11. */
  r: number;
}

export interface StarLink {
  from: Star;
  to: Star;
  /** 0 to 1, by how many notes the two share. */
  weight: number;
}

/**
 * The Second Brain as a constellation (ADR 0310 §6): each topic, person and project a star sized by its notes,
 * linked to the ones its notes share, placed by the same small force layout as the wiki's graph. Deterministic:
 * the same brain always draws the same sky.
 */
export function constellation(graph: BrainGraph, width: number, height: number): { stars: Star[]; links: StarLink[] } {
  const topics = [...graph.topics].sort((a, b) => b.notes - a.notes).slice(0, CONSTELLATION_MAX);
  const shown = new Set(topics.map((t) => t.id));
  const edges = graph.links.filter((l) => shown.has(l.from) && shown.has(l.to));
  // Kept off the sky's edges so a star's glow and name never get cut.
  const padX = Math.min(72, width / 6);
  const padY = Math.min(44, height / 6);
  const placed = layoutGraph(
    { nodes: topics.map((t) => ({ slug: t.id })), edges: edges.map((e) => ({ from: e.from, to: e.to })) },
    width - 2 * padX,
    height - 2 * padY,
  ).map((p) => ({ ...p, x: p.x + padX, y: p.y + padY }));
  const most = Math.max(1, ...topics.map((t) => t.notes));
  const byId = new Map<string, Star>();
  topics.forEach((topic, i) => {
    const at = placed[i];
    if (!at) return;
    byId.set(topic.id, { topic, x: at.x, y: at.y, r: 3 + 8 * Math.sqrt(topic.notes / most) });
  });
  const heaviest = Math.max(1, ...edges.map((e) => e.notes));
  const links = edges
    .map((e) => ({ from: byId.get(e.from), to: byId.get(e.to), weight: e.notes / heaviest }))
    .filter((l): l is StarLink => !!l.from && !!l.to);
  return { stars: [...byId.values()], links };
}

/** The stars next to `id` (linked to it). */
export const neighbours = (links: StarLink[], id: string) =>
  new Set(
    links.flatMap((l) => (l.from.topic.id === id ? [l.to.topic.id] : l.to.topic.id === id ? [l.from.topic.id] : [])),
  );

/** A topic kind's i18n key: "Topic", "Person", "Project". */
export const topicKindKey = (kind: BrainTopicKind) => `secondBrain.kind.${kind}` as const;

/** A note's line under its title: its summary, else the start of its words. */
export function noteLine(note: BrainNote): string {
  if (note.summary) return note.summary;
  const text = note.body.replace(/\s+/g, " ").trim();
  return text.length > 160 ? `${text.slice(0, 159)}…` : text;
}

/** A link's host, for a note kept from a page. */
export function noteHost(note: Pick<BrainNote, "url">): string | null {
  if (!note.url) return null;
  try {
    return new URL(note.url).host.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** The answer's words, split around its citations: "as said [2]" → ["as said ", 2]. */
export function citedParts(answer: string): (string | number)[] {
  const parts: (string | number)[] = [];
  let last = 0;
  for (const m of answer.matchAll(/\[(\d{1,2})\]/g)) {
    const at = m.index ?? 0;
    if (at > last) parts.push(answer.slice(last, at));
    parts.push(Number(m[1]));
    last = at + m[0].length;
  }
  if (last < answer.length) parts.push(answer.slice(last));
  return parts;
}

/** What an import's source is called in its picker. */
export const IMPORT_SOURCES = ["notion", "obsidian", "google_docs", "files"] as const;

/** The files an import's picker accepts. */
export const IMPORT_ACCEPT = ".zip,.md,.markdown,.txt,.html,.htm,.docx";

/**
 * "Build with Kepler": a website as typed is fine when it looks like a domain, with or without its scheme, and empty is
 * fine too. The server reads it again (`handbookWebsite`).
 */
export function looksLikeWebsite(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  return /^(https?:\/\/)?[^\s/]+\.[^\s/]{2,}(\/\S*)?$/i.test(t);
}
