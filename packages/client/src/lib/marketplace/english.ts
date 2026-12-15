import { STANDARD_CREW, type StandardCrewKey } from "@cyryx-orbit/tokens/crew";
import { profiles } from "./catalog";

const roles: Record<StandardCrewKey, readonly [string, string]> = {
  argo: ["Engenharia", "Engineering"],
  vega: ["Finanças", "Finance"],
  lyra: ["Pesquisa", "Research"],
  orion: ["Produto", "Product"],
  nova: ["Marketing", "Marketing"],
  cosmo: ["Suporte", "Support"],
};
const byName = new Map(profiles.map((profile) => [profile.name, profile]));
const byPortrait = new Map(profiles.map((profile) => [profile.portrait, profile]));
const crew = new Map(STANDARD_CREW.map((member) => [member.name, member.key]));

type Copy = { name: string; role: string; instructions?: string; appearance?: { portrait?: number } | null };

/** Translate exact, unedited template fields for display only. Keep the query cache and persisted copy intact. */
export function englishAgentCopy<T extends Copy>(agent: T): T {
  const id = agent.appearance?.portrait;
  const profile = id ? byPortrait.get(id) : byName.get(agent.name);
  if (profile && (id || agent.instructions === profile.pt.instructions || agent.role === profile.pt.role)) {
    const role = agent.role === profile.pt.role ? profile.en.role : agent.role;
    const instructions = agent.instructions === profile.pt.instructions ? profile.en.instructions : agent.instructions;
    if (role !== agent.role || instructions !== agent.instructions)
      return { ...agent, role, ...(instructions !== undefined ? { instructions } : {}) };
  }
  const key = crew.get(agent.name);
  if (!id && key && agent.role === roles[key][0] && agent.role !== roles[key][1])
    return { ...agent, role: roles[key][1] };
  return agent;
}
