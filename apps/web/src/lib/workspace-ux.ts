import type { AppNotification } from "@cyryx-orbit/client";
import { isVisible } from "@cyryx-orbit/client/lib/notifications";

export interface Squad {
  id: string;
  name: string;
  ids: string[];
}
export function readSquads(raw: string | null): Squad[] {
  try {
    const data: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(data)) return [];
    const seen = new Set<string>();
    return data.flatMap((g) => {
      if (
        !g ||
        typeof g.id !== "string" ||
        !/^[\w-]{1,80}$/.test(g.id) ||
        typeof g.name !== "string" ||
        !g.name.trim() ||
        !Array.isArray(g.ids) ||
        seen.has(g.id)
      )
        return [];
      seen.add(g.id);
      return [
        {
          id: g.id,
          name: g.name.trim().slice(0, 48),
          ids: g.ids.filter((x: unknown): x is string => typeof x === "string"),
        },
      ];
    });
  } catch {
    return [];
  }
}
// This is a private arrangement of shortcuts. Never change a channel, ACL, owner or credential.
export function saveSquad(groups: Squad[], next: Squad) {
  const taken = new Set(next.ids);
  return [
    ...groups.filter((g) => g.id !== next.id).map((g) => ({ ...g, ids: g.ids.filter((id) => !taken.has(id)) })),
    next,
  ];
}
export function openQuestions(items: readonly AppNotification[], now = Date.now()) {
  const byAgent = new Map<string, AppNotification>();
  for (const n of items) {
    if (
      n.kind !== "agent_question" ||
      !n.waiting ||
      !isVisible(n, now) ||
      (n.latest.expiresAt && Date.parse(n.latest.expiresAt) <= now)
    )
      continue;
    const id = n.actors.find((actor) => actor.type === "agent")?.id ?? n.source.agentId;
    if (!id) continue;
    const prev = byAgent.get(id);
    if (!prev || prev.updatedAt < n.updatedAt) byAgent.set(id, n);
  }
  return byAgent;
}
