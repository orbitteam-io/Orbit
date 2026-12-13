import { AGENT_ORBIS, type AgentOrbi, orbiOwnColor } from "@cyryx-orbit/tokens/look";

/** The existing persisted IDs are the contract across clients. No new fields in the agent record. */
export const orbitCollections = ["Celestial", "Cosmic"] as const;
export type OrbitCollection = (typeof orbitCollections)[number];
export function orbitCollection(id?: AgentOrbi): OrbitCollection {
  return id?.startsWith("orb-") ? "Cosmic" : "Celestial";
}

/** Keep saved looks intact. The retired variants share their silhouettes with Cosmic 01–25. */
export function visibleOrbi(id: AgentOrbi): AgentOrbi {
  if (!/^orb-(2[6-9]|[34][0-9]|50)$/.test(id)) return id;
  return `orb-${String(Number(id.slice(4)) - 25).padStart(2, "0")}` as AgentOrbi;
}

export const activeOrbis = AGENT_ORBIS.filter((id) => visibleOrbi(id) === id);
export const collectionMembers = (family: OrbitCollection) =>
  activeOrbis.filter((id) => orbitCollection(id) === family);

export function displayColor(id: AgentOrbi, color?: string) {
  const visible = visibleOrbi(id);
  return visible !== id && color?.toLowerCase() === orbiOwnColor(id) ? orbiOwnColor(visible) : color;
}

/** Centres of the black displays in the 6 transparent sprites. Only the navigator may have a ring. */
export const displays = {
  argo: [59, 55, "#43baff"],
  vega: [50, 55, "#c583ff"],
  lyra: [51, 56, "#39ffeb"],
  orion: [50, 48, "#8798ff"],
  nova: [49, 50, "#ff7898"],
  cosmo: [50, 54, "#bde0ff"],
} as const;

export type Celestial = keyof typeof displays;
export function celestial(id?: string): id is Celestial {
  return !!id && Object.hasOwn(displays, id);
}

// Some legacy body colours coincide. Spread the 25 numbered swatches around the spectrum.
// Keep the stored value for a picked body identical to the standard client's native colour.
export function numberedTint(id: AgentOrbi, color?: string) {
  if (color && color.toLowerCase() !== orbiOwnColor(id)) return color;
  return `hsl(${(Number(id.slice(4)) * 137.508 + 57) % 360},78%,62%)`;
}
