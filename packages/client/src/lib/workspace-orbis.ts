import { AGENT_PORTRAIT_MAX, normalizeAppearance } from "@cyryx-orbit/tokens/look";
import type { Agent } from "../api/types";

function seed(id: string) {
  let h = 2166136261;
  for (const char of id) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
  return (h >>> 0) + AGENT_PORTRAIT_MAX + 1;
}

// Real catalog portraits and explicit bodies win over automatic looks. Retired Cosmic
// artwork 26–50 shares its silhouettes with 1–25. Kepler is never a candidate.
function bodyOf(agent: Agent) {
  const { portrait, orbi } = normalizeAppearance(agent.appearance);
  if (portrait) return "portrait-" + portrait;
  if (!orbi) return;
  if (!orbi.startsWith("orb-")) return orbi;
  return "cosmic-" + ((Number(orbi.slice(4)) - 1) % 25);
}

/** Resolve before filtering the roster. The query cache and the stored appearance stay untouched. */
export function workspaceOrbis(list: Agent[]): Agent[] {
  const owners = new Map<string, Agent>();
  const bodies = new Map<string, string>();
  const generated = new Map<string, number>();
  const used = new Set<number>();
  const ordered = list
    .filter((a) => a.builtin !== "right_hand")
    .sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? "") || a.id.localeCompare(b.id));
  for (const agent of ordered) {
    const body = bodyOf(agent);
    if (!body) continue;
    bodies.set(agent.id, body);
    const owner = owners.get(body);
    if (!owner || (agent.name.trim().toLowerCase() === body && owner.name.trim().toLowerCase() !== body))
      owners.set(body, agent);
  }
  for (const agent of ordered) {
    const body = bodies.get(agent.id);
    if (body && owners.get(body) === agent) continue;
    let portrait = seed(agent.id);
    while (used.has(portrait)) portrait++;
    used.add(portrait);
    generated.set(agent.id, portrait);
  }
  return list.map((agent) => {
    const workspacePortrait = generated.get(agent.id);
    return workspacePortrait ? { ...agent, workspacePortrait } : agent;
  });
}
