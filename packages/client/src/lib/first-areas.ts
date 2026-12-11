import type { TFunction } from "i18next";
import type { RoutineInput } from "../api/types";
import { firstName } from "./format";
import { ROUTINE_TEMPLATES, type TemplateRule, templateRule } from "./routine-templates";

/**
 * The onboarding's first agent by the work it does (ADR 0264, addendum of 2026-11-27): a team's areas and a personal
 * workspace's (ADR 0159), each one agent with its own name and look, the apps it works in (connecting one brings its
 * routine, ADR 0242) and, for work that needs no app, the routine it starts with. Their words are
 * `onboarding.areas.list.<id>` in every language; the names are names, the same everywhere. An area the standard team
 * covers (ADR 0314) is that member's own name, so the team that joins once the onboarding ends finds it already there;
 * the other areas take names none of the team has.
 */
export const TEAM_AREAS = ["support", "sales", "finance", "marketing", "day", "tech"] as const;
export const PERSONAL_AREAS = ["life", "freelance", "study", "travel", "home", "health"] as const;
export type FirstArea = (typeof TEAM_AREAS)[number] | (typeof PERSONAL_AREAS)[number];

export interface FirstAreaLook {
  color: string;
  /** The world that picks its painted body (ADR 0280): each area's agent is one of the Orbis, by name and by face. */
  world?: string;
  eyes: string;
  accessory: string;
}

export interface FirstAreaDef {
  id: FirstArea;
  /** The agent's name. */
  name: string;
  /** Never the right hand's golden ring. */
  look: FirstAreaLook;
  /** Catalog connector ids, or `gmail` for the person's mailbox (ADR 0038), in the order the rows show them. */
  apps: readonly string[];
  /**
   * Work that starts without an app (the internet is enough): Continue works with nothing connected, and the agent is
   * made with this routine template on its own schedule, as connecting an app would bring one.
   */
  open?: { template: (typeof ROUTINE_TEMPLATES)[number]["key"]; rule: TemplateRule };
}

const weekdaysAt = (...times: string[]): TemplateRule => ({
  freq: "daily",
  interval: 1,
  byWeekday: ["MO", "TU", "WE", "TH", "FR"],
  times,
});

export const FIRST_AREAS: Record<FirstArea, FirstAreaDef> = {
  support: {
    id: "support",
    name: "Cosmo",
    look: { color: "graphite", world: "moon", eyes: "round", accessory: "halo" },
    apps: ["gmail", "zendesk", "intercom"],
  },
  sales: {
    id: "sales",
    name: "Halley",
    look: { color: "indigo", world: "giant", eyes: "round", accessory: "dish" },
    apps: ["hubspot", "gmail", "linkedin"],
  },
  finance: {
    id: "finance",
    name: "Vega",
    look: { color: "violet", world: "bands", eyes: "happy", accessory: "sparkle" },
    apps: ["stripe", "google-sheets"],
  },
  marketing: {
    id: "marketing",
    name: "Nova",
    look: { color: "rose", world: "twin", eyes: "wide", accessory: "aurora" },
    apps: ["instagram", "linkedin", "x"],
    open: { template: "mentions", rule: weekdaysAt("09:00") },
  },
  day: {
    id: "day",
    name: "Carina",
    look: { color: "green", world: "ice", eyes: "happy", accessory: "flag" },
    apps: ["gmail", "google-calendar", "notion"],
  },
  tech: {
    id: "tech",
    name: "Argo",
    look: { color: "sky", world: "ring", eyes: "wide", accessory: "moon" },
    apps: ["github", "sentry", "linear"],
  },
  life: {
    id: "life",
    name: "Celeste",
    look: { color: "rose", world: "lava", eyes: "dots", accessory: "rocket" },
    apps: ["gmail", "google-calendar", "drive"],
  },
  freelance: {
    id: "freelance",
    name: "Rigel",
    look: { color: "indigo", world: "double", eyes: "round", accessory: "halo" },
    apps: ["gmail", "stripe", "google-calendar"],
  },
  study: {
    id: "study",
    name: "Gaia",
    look: { color: "violet", world: "swirl", eyes: "dots", accessory: "corona" },
    apps: ["notion", "google-docs", "drive"],
  },
  travel: {
    id: "travel",
    name: "Vesta",
    look: { color: "sky", world: "ocean", eyes: "wide", accessory: "beacon" },
    apps: ["gmail", "google-calendar"],
  },
  home: {
    id: "home",
    name: "Rhea",
    look: { color: "green", world: "crystal", eyes: "happy", accessory: "rocket" },
    apps: ["google-sheets", "google-calendar"],
  },
  health: {
    id: "health",
    name: "Lynx",
    look: { color: "graphite", world: "asteroid", eyes: "round", accessory: "comet" },
    apps: ["google-calendar"],
  },
};

/** The look of an agent the person makes on "Other": one of its own, none of the areas'. */
export const CUSTOM_LOOK: FirstAreaLook = { color: "amber", eyes: "round", accessory: "comet" };

/** The area key of "Other" (`area=custom`), kept on the first delivery so a reload comes back to the same step. */
export const CUSTOM_AREA = "custom";

export const isFirstArea = (v: unknown): v is FirstArea => typeof v === "string" && Object.hasOwn(FIRST_AREAS, v);

/** The areas a workspace's mode offers, in their order. */
export const areasFor = (personal: boolean): readonly FirstArea[] => (personal ? PERSONAL_AREAS : TEAM_AREAS);

/**
 * The places the next agents could take around the first one on the plan's band, and the "Later:" line under it: four
 * other areas of the same list (never the first one's).
 */
export function nextAreas(personal: boolean, first: string | null): FirstArea[] {
  const list = personal ? PERSONAL_AREAS.slice(1) : (["sales", "finance", "marketing", "tech", "support"] as const);
  return list.filter((a) => a !== first).slice(0, 4);
}

/** The mailbox among an area's apps: connected through the mail flow (ADR 0038), not the catalog's. */
export const MAILBOX_APP = "gmail";

/** What `POST …/first-agents/start` takes for an area, in the person's language. */
export function areaAgentInput(t: TFunction, area: FirstArea, org: string) {
  const def = FIRST_AREAS[area];
  const words = (key: "role" | "instructions" | "task") =>
    t(`onboarding.areas.list.${area}.${key}`, { org, name: def.name });
  return {
    area,
    name: def.name,
    role: words("role"),
    instructions: words("instructions"),
    appearance: def.look,
    task: words("task"),
    apps: def.apps.filter((a) => a !== MAILBOX_APP),
  };
}

/**
 * The routine an area that needs no app starts with (`open`): its template's words, in the person's DM with the agent,
 * on the area's schedule from today in `timezone` (`today`: YYYY-MM-DD), reporting as its template does.
 */
export function openAreaRoutine(
  t: TFunction,
  area: FirstArea,
  pick: { agentId: string; timezone: string; today: string },
): RoutineInput | null {
  const open = FIRST_AREAS[area].open;
  if (!open) return null;
  const template = ROUTINE_TEMPLATES.find((x) => x.key === open.template);
  const rule = templateRule({ rule: open.rule }, { start: pick.today, timezone: pick.timezone });
  return {
    name: t(`routines.presets.${open.template}.name`),
    agentId: pick.agentId,
    prompt: t(`routines.presets.${open.template}.prompt`),
    target: { type: "dm" },
    trigger: {
      type: "schedule",
      rule: {
        freq: rule.freq,
        interval: rule.interval,
        times: rule.times,
        timezone: rule.timezone,
        start: rule.start,
        until: null,
        count: null,
        ...(rule.byWeekday?.length ? { byWeekday: [...rule.byWeekday] } : {}),
      },
    },
    report: template && "report" in template ? template.report : "when_new",
  };
}

/** Mail services where an address names a person, not a company: the workspace takes the person's first name. */
const WEBMAIL = new Set([
  "gmail",
  "googlemail",
  "outlook",
  "hotmail",
  "live",
  "msn",
  "yahoo",
  "ymail",
  "icloud",
  "me",
  "mac",
  "aol",
  "proton",
  "protonmail",
  "pm",
  "gmx",
  "web",
  "mail",
  "yandex",
  "zoho",
  "qq",
  "163",
  "126",
  "naver",
  "daum",
  "uol",
  "bol",
  "terra",
  "ig",
  "globo",
  "libero",
  "orange",
  "free",
  "laposte",
  "wanadoo",
  "t-online",
  "freenet",
  "seznam",
  "wp",
  "o2",
  "interia",
  "fastmail",
  "hey",
  "tutanota",
  "tuta",
]);

/** Second-level labels that are a country's, not a company's ("acme.com.br", "acme.co.uk"). */
const SECOND_LEVEL = new Set(["com", "co", "net", "org", "gov", "edu", "ac", "ne", "or", "go"]);

/**
 * The workspace's name, read from the work e-mail's domain ("ana@acme.com.br" → "Acme"), or the person's first name
 * for a webmail address (ADR 0162, the name step folded into the work step's footer). Empty when neither says one.
 */
export function workspaceNameOf(email: string, personName: string): string {
  const domain = email.split("@")[1]?.trim().toLowerCase() ?? "";
  const labels = domain.split(".").filter(Boolean);
  // The registrable label: the one before the public suffix ("acme" in mail.acme.com.br).
  while (labels.length > 2 && SECOND_LEVEL.has(labels[labels.length - 2] ?? "")) labels.pop();
  const company = labels.length >= 2 ? (labels[labels.length - 2] ?? "") : "";
  if (company && !WEBMAIL.has(company)) {
    const words = company.split(/[-_]+/).filter(Boolean);
    return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
  }
  return firstName(personName);
}
