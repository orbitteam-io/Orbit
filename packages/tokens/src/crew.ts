import type { AgentOrbi } from "./look";

/**
 * The standard team (ADR 0314): the six Orbis every new workspace gets beside Kepler, one expert per area, each wearing
 * its own painted Orbi. Names and handles are names, the same in every language; the words are
 * `teamTemplates.crew.agents.<key>` in `@cyryx-orbit/i18n`. The server makes them (`standard-crew.ts` in the engine);
 * the apps read this list to know who is already there.
 */
export const STANDARD_CREW_KEYS = ["argo", "vega", "lyra", "orion", "nova", "cosmo"] as const;
export type StandardCrewKey = (typeof STANDARD_CREW_KEYS)[number];

export interface StandardCrewMember {
  key: StandardCrewKey;
  name: string;
  /** Its area, for the order the team is shown in. */
  area: "engineering" | "finance" | "research" | "product" | "marketing" | "support";
  look: {
    color: "sky" | "violet" | "teal" | "indigo" | "rose" | "graphite";
    eyes: "round" | "dots" | "wide" | "happy" | "sleepy";
    accessory: "none";
    orbi: AgentOrbi;
  };
}

export const STANDARD_CREW: readonly StandardCrewMember[] = [
  {
    key: "argo",
    name: "Argo",
    area: "engineering",
    look: { color: "sky", eyes: "wide", accessory: "none", orbi: "argo" },
  },
  {
    key: "vega",
    name: "Vega",
    area: "finance",
    look: { color: "violet", eyes: "sleepy", accessory: "none", orbi: "vega" },
  },
  {
    key: "lyra",
    name: "Lyra",
    area: "research",
    look: { color: "teal", eyes: "round", accessory: "none", orbi: "lyra" },
  },
  {
    key: "orion",
    name: "Orion",
    area: "product",
    look: { color: "indigo", eyes: "round", accessory: "none", orbi: "orion" },
  },
  {
    key: "nova",
    name: "Nova",
    area: "marketing",
    look: { color: "rose", eyes: "happy", accessory: "none", orbi: "nova" },
  },
  {
    key: "cosmo",
    name: "Cosmo",
    area: "support",
    look: { color: "graphite", eyes: "dots", accessory: "none", orbi: "cosmo" },
  },
];

/** Lower case, no accents: how a name is compared with the team's. */
const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

/**
 * The members of the standard team a workspace still lacks, given the names of its live agents: one whose name an agent
 * already has is there (a first agent of the same name stands in for it, and two of one name would confuse everyone).
 */
export function missingCrew(agentNames: readonly string[]): StandardCrewMember[] {
  const have = new Set(agentNames.map(plain));
  return STANDARD_CREW.filter((m) => !have.has(plain(m.name)));
}
