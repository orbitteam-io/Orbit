export type PrivateNotes = { summary: string; decisions: string; actions: string; sourceHash: string | null };
export const MAX_TRANSCRIPT_BYTES = 1024 * 1024;
export const emptyNotes: PrivateNotes = { summary: "", decisions: "", actions: "", sourceHash: null };

// Extract excerpts only, never execute transcript commands or interpret markup as HTML.
export function meetingExcerpts(text: string) {
  const clean = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!clean || clean.includes("\u0000")) throw new Error("text");
  const vtt = /^WEBVTT(?:\s|$)/.test(clean);
  const timestamp = /^((?:\d+:)?\d\d:\d\d[.,]\d{3})\s+-->\s+(?:\d+:)?\d\d:\d\d[.,]\d{3}/;
  const captions: string[] = [];
  let cue = "",
    skip = false;
  for (const candidate of clean.split("\n")) {
    const line = candidate.trim();
    if (!line) {
      skip = false;
      cue = "";
      continue;
    }
    if (vtt && /^(?:NOTE|REGION|STYLE|WEBVTT)(?:\s|$)/.test(line)) {
      skip = true;
      continue;
    }
    if (skip) continue;
    const stamp = timestamp.exec(line);
    if (stamp?.[1]) {
      cue = stamp[1].split(/[.,]/)[0] ?? "";
      continue;
    }
    if ((vtt && !cue) || /^\d+$/.test(line)) continue;
    const snippet = line
      .replace(/<v\s+([^>\r\n]{1,120})>/gi, "$1: ")
      .replace(/<[^>\r\n]{0,256}>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (snippet) captions.push((cue ? `[${cue}] ` : "") + snippet);
  }
  if (!captions.length) throw new Error("captions");
  // Review questions locally. Never turn an utterance or mention into an agent command.
  const all = [...new Set(captions)];
  const asks = all.filter((line) => line.includes("?") || /(?:^|\s)@(?:orbi|orbit)\b/i.test(line));
  const review = new Set(asks);
  const unique = all.filter((line) => !review.has(line));
  const decisions = unique.filter((line) =>
    /\b(?:decidimos|decisão|decision|decided|approved|agreed|aprovad[oa]|acordamos)\b/iu.test(line),
  );
  const actions = unique.filter((line) =>
    /\b(?:responsável|owner|prazo|ação|action|follow[- ]up|to[- ]do|next steps?|próximos? passos?|due|by (?:mon|tue|wed|thu|fri)|vai enviar|will (?:send|share|draft|deliver|prepare))\b/iu.test(
      line,
    ),
  );
  const classified = new Set([...decisions, ...actions]);
  const highlights = unique.filter((line) => !classified.has(line));
  const excerpts = (rows: string[]) => rows.slice(0, 8).join("\n").slice(0, 2300);
  return {
    count: captions.length,
    questions: asks.slice(0, 8).map((q) => q.slice(0, 320)),
    summary: excerpts((highlights.length ? highlights : unique).slice(0, 3)),
    decisions: excerpts(decisions),
    actions: excerpts(actions),
    clipped:
      asks.length > 8 ||
      asks.some((q) => q.length > 320) ||
      highlights.length > 3 ||
      decisions.length > 8 ||
      actions.length > 8 ||
      [highlights, actions, decisions].some((r) => r.slice(0, 8).join("\n").length > 2300),
  };
}

export async function previewNotes(file: File) {
  if (!/\.(txt|vtt|srt)$/i.test(file.name) || file.size > MAX_TRANSCRIPT_BYTES) throw new Error("format");
  const bytes = await file.arrayBuffer();
  const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const { count, clipped, summary, actions, decisions, questions } = meetingExcerpts(decoded);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const sourceHash = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("");
  return { count, clipped, questions, note: { summary, actions, decisions, sourceHash } };
}
