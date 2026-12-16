import { readLensStream } from "@/features/master/lens-stream";

export type Caller = {
  agentId: string;
  name: string;
  target: string;
  model: string;
  provider: string;
  billing: "plan" | "api";
};
export type Exchange = { question: string; answer: string };
export type Line = { id: number; speaker?: Caller; guest?: string; text: string; combinedQuestion?: string };

// Adapted from OpenMausBot b121c5e src/lib/group-call.ts (Apache-2.0).
// Copyright 2026 Milind Soni and OpenMausBot contributors.
// Orbit resolves actual participants, handles Portuguese and rejects ambiguous names.
function heardName(name: string) {
  return name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("y", "i");
}

export function responders(text: string, members: Caller[], fallback: string, transcribed = false) {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (members.length === 1) return members;
  if (/(?:^|\s)@(?:everyone|todos|todas)\b/iu.test(trimmed)) return members;
  const byName = [...members].sort((a, b) => b.name.length - a.name.length);
  const names = byName.map((m) => m.name.replace(/[.*+?^$()|[\]\\]/g, "\\$&")).join("|");
  const explicit = new RegExp("(?:^|\\s)@(" + names + ")(?=[\\s,.!?:;]|$)", "giu");
  const tags = [...trimmed.matchAll(explicit)].map((m) => m[1]?.toLowerCase());
  if (!tags.length) {
    if (/^(?:(?:hey|oi|olá)\s+)?(?:everyone|everybody|all|todos|todas|pessoal)(?:[\s,:!-]|$)/iu.test(trimmed))
      return members;
    const spoken = new RegExp("^(?:(?:hey|oi|olá)\\s+)?(" + names + ")(?=[\\s,.!?:;-]|$)", "iu").exec(trimmed);
    if (spoken) tags.push(spoken[1]?.toLowerCase());
  }
  if (tags.length) {
    const matched = members.filter((m) => tags.includes(m.name.toLowerCase()));
    return matched.length === new Set(tags).size ? matched : [];
  }
  if (/(?:^|\s)@/u.test(trimmed)) return [];
  // Only use a spoken variant in direct address. Never guess a paid recipient.
  if (transcribed) {
    const address = trimmed.replace(/^(?:hey|oi|olá)[,，]?\s+/iu, "").match(/^([\p{L}\p{M}]+)(?=[,:!?]|$)/u)?.[1];
    if (address) {
      const exact = members.filter((m) => m.name.toLowerCase() === address.toLowerCase());
      if (exact.length) return exact.length === 1 ? exact : [];
      const key = heardName(address);
      const candidates = members.filter((m) => heardName(m.name) === key);
      if (candidates.length) return candidates.length === 1 && candidates[0]?.billing === "plan" ? candidates : [];
    }
  }
  return fallback === "everyone" ? members : members.filter((m) => m.target === fallback);
}

export type Contribution = { text: string; guest?: string };
/** Keep speech onset order across independent microphones and transcription requests. */
export function roomSpeech(deliver: (parts: Contribution[]) => void, onOverflow?: () => void) {
  type Pending = { signal: AbortSignal; guest?: string; text?: string; abort: () => void };
  const pending = new Set<Pending>();
  const reset = () => {
    for (const row of pending) row.signal.removeEventListener("abort", row.abort);
    pending.clear();
  };
  const flush = () => {
    const parts: Contribution[] = [];
    for (const row of pending) {
      if (row.signal.aborted) continue;
      if (row.text === undefined) return;
      if (row.text) parts.push({ text: row.text, guest: row.guest });
    }
    reset();
    if (parts.length) deliver(parts);
  };
  return {
    reset,
    start(signal: AbortSignal, guest?: string) {
      if (pending.size >= 16) {
        reset();
        onOverflow?.();
      }
      const row: Pending = { signal, guest, abort: () => queueMicrotask(flush) };
      pending.add(row);
      signal.addEventListener("abort", row.abort, { once: true });
      return (text: string) => {
        if (!pending.has(row) || signal.aborted) return;
        row.text = text.trim();
        flush();
      };
    },
  };
}

export function recent(lines: Line[]): Exchange[] {
  const exchanges: Exchange[] = [];
  let question = "";
  for (const line of lines) {
    if (!line.speaker) question = line.combinedQuestion ?? line.text;
    else if (question) exchanges.push({ question, answer: (line.speaker.name + ": " + line.text).slice(0, 8000) });
  }
  return exchanges.slice(-3);
}

export async function reply(
  path: string,
  to: Caller,
  members: Caller[],
  question: string,
  history: Exchange[],
  language: "pt" | "en",
  signal: AbortSignal,
  delta: (text: string) => void,
  spoken?: { callId: string; turnId: string },
) {
  const response = await fetch(path + "/live", {
    method: "POST",
    cache: "no-store",
    redirect: "error",
    signal,
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify({
      ...spoken,
      target: to.target,
      question,
      history,
      participants: members.map((m) => m.name),
      language,
      allowApi: to.billing === "api",
    }),
  });
  if (!response.ok) throw new Error("Call unavailable");
  const result =
    response.body && response.headers.get("Content-Type")?.startsWith("text/event-stream")
      ? await readLensStream(response.body, signal, delta)
      : await response.json();
  if (typeof result.answer !== "string" || !result.answer.trim() || result.answer.length > 8000)
    throw new Error("Incomplete reply");
  return result.answer.trim() as string;
}

// Keep a stable preferred voice per Orbi. Resolve collisions independently
// of invitation order so all eight participants sound different.
export function callVoice(members: Caller[], index: number) {
  const slots = new Map<string, number>();
  const used = new Set<number>();
  for (const id of [...new Set(members.map((m) => m.agentId))].sort().slice(0, 8)) {
    let slot = 0;
    for (const c of id) slot = (slot * 31 + c.charCodeAt(0)) % 8;
    while (used.has(slot)) slot = (slot + 1) % 8;
    used.add(slot);
    slots.set(id, slot);
  }
  return slots.get(members[index]?.agentId ?? "") ?? 0;
}
