import { AGENT_TABS } from "@cyryx-orbit/client/lib/agent-edit";

/**
 * Where an address inside a workspace that no page answers goes instead (`org.$orgId.$`): an old link, a bookmark
 * from before a page changed its name, the name a person sees on screen typed as an address (Team, Routines,
 * Knowledge…), or the space names the screens had before (Crew, Autopilot, Handbook…). Never removes a page: every
 * address that worked still works, these only add ways in. Null: nothing fits, the page says so with a way back.
 */
export type MovedPlace =
  /** A page of the workspace, under `/org/<id>/`, with what its address asks. */
  | { path: string; search?: Record<string, string> }
  /** The workspace's right hand (Kepler): its conversation. */
  | { rightHand: true };

/** The workspace's own pages, by the first part of their address: the same page, whatever comes after it. */
export const WORKSPACE_PAGES: ReadonlySet<string> = new Set([
  "home",
  "team",
  "routines",
  "dashboards",
  "notifications",
  "approvals",
  "proposals",
  "issues",
  "task-manager",
  "code",
  "calendar",
  "drive",
  "wiki",
  "skills",
  "members",
  "search",
  "threads",
  "unreads",
  "waiting",
  "connectors",
]);

/** Other names for those pages: the labels on screen, in English and Portuguese, and the names they had before. */
export const PAGE_ALIASES: Readonly<Record<string, string>> = {
  overview: "home",
  inicio: "home",
  start: "home",
  dashboard: "dashboards",
  telemetry: "dashboards",
  paineis: "dashboards",
  painel: "dashboards",
  crew: "team",
  equipe: "team",
  agents: "team",
  agentes: "team",
  orbis: "team",
  squads: "team",
  departments: "team",
  setores: "team",
  board: "team",
  quadro: "team",
  constellation: "team",
  "check-ins": "team",
  checkins: "team",
  checagens: "team",
  "fly-bys": "team",
  flybys: "team",
  autopilot: "routines",
  rotinas: "routines",
  routine: "routines",
  automations: "routines",
  handbook: "wiki",
  knowledge: "wiki",
  conhecimento: "wiki",
  files: "drive",
  arquivos: "drive",
  inbox: "notifications",
  "needs-you": "notifications",
  "precisa-de-voce": "notifications",
  activity: "notifications",
  atividade: "notifications",
  notificacoes: "notifications",
  aprovacoes: "approvals",
  improvements: "proposals",
  melhorias: "proposals",
  tasks: "issues",
  tarefas: "issues",
  monitor: "task-manager",
  "flight-deck": "task-manager",
  "task-monitor": "task-manager",
  playbooks: "skills",
  expertise: "skills",
  especialidades: "skills",
  habilidades: "skills",
  people: "members",
  pessoas: "members",
  membros: "members",
  agenda: "calendar",
  calendario: "calendar",
  busca: "search",
  buscar: "search",
  integrations: "connectors",
  integracoes: "connectors",
  conectores: "connectors",
  apps: "connectors",
  usage: "settings/usage",
  fuel: "settings/usage",
  uso: "settings/usage",
  billing: "settings/billing",
  plan: "settings/billing",
  plano: "settings/billing",
  account: "settings/account",
  conta: "settings/account",
  profile: "settings/account",
  perfil: "settings/account",
  me: "settings/account",
  devices: "settings/devices",
  computers: "settings/devices",
  dispositivos: "settings/devices",
  computadores: "settings/devices",
  invites: "settings/invites",
  convites: "settings/invites",
  roles: "settings/roles",
  audit: "settings/audit",
  auditoria: "settings/audit",
  vault: "settings/vault",
  cofre: "settings/vault",
  configuracoes: "settings",
  preferences: "settings",
  channels: "home",
  canais: "home",
  chats: "home",
  conversations: "home",
  conversas: "home",
  c: "home",
  dm: "home",
  dms: "home",
};

/** Kepler's names: the right hand's conversation. */
const RIGHT_HAND = new Set(["kepler", "navigator", "right-hand", "right_hand", "copilot"]);

/** The Second Brain's page before it moved into the Handbook (ADR 0310 addendum of 2026-12-09), with its tabs. */
const BRAIN = new Set(["brain", "second-brain", "segundo-cerebro"]);

/** Lowercase, without accents: `Início` and `inicio` are one name. */
const plain = (part: string) => decodeURIComponentSafe(part).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

function decodeURIComponentSafe(part: string) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/** The place an unmatched workspace address (`splat`: what follows `/org/<id>/`) leads to, or null. */
export function movedPlace(splat: string, search: Record<string, unknown> = {}): MovedPlace | null {
  const parts = splat.split("/").filter(Boolean);
  const [head, ...rest] = parts.map(plain);
  if (!head) return null;
  if (RIGHT_HAND.has(head)) return { rightHand: true };
  if (BRAIN.has(head)) {
    const tab = typeof search.tab === "string" ? search.tab : rest[0];
    return tab === "ask" || tab === "notes" ? { path: "wiki", search: { view: tab } } : { path: "wiki" };
  }
  // An agent's tab written as a part of the address (`agents/<id>/settings`): its page at that tab.
  if (head === "agents" || head === "agent" || head === "agentes") {
    const id = parts[1];
    if (!id || id === "new") return { path: "team" };
    const tab = rest[1];
    const at = AGENT_TABS.find((t) => t === tab && t !== "overview");
    return at ? { path: `agents/${id}`, search: { tab: at } } : { path: `agents/${id}` };
  }
  // A settings section with more after it (`settings/usage/x`): the section, which checks its own name.
  if (head === "settings") return rest[0] ? { path: `settings/${parts[1]}` } : { path: "settings" };
  if (WORKSPACE_PAGES.has(head)) return { path: head };
  const alias = PAGE_ALIASES[head];
  return alias ? { path: alias } : null;
}

/** The first part of an address outside a workspace that names one of its pages (`/team`, `/inbox`), or null. */
export function workspacePageOutside(splat: string): boolean {
  const head = plain(splat.split("/").filter(Boolean)[0] ?? "");
  return (
    head === "settings" ||
    head === "agents" ||
    WORKSPACE_PAGES.has(head) ||
    Object.hasOwn(PAGE_ALIASES, head) ||
    RIGHT_HAND.has(head) ||
    BRAIN.has(head)
  );
}

/** Sign-in and sign-up under the names people type for them. */
export function authPageOutside(splat: string): "/login" | "/signup" | null {
  const head = plain(splat.split("/").filter(Boolean)[0] ?? "");
  if (["signin", "sign-in", "log-in", "entrar", "acessar"].includes(head)) return "/login";
  if (["register", "sign-up", "cadastro", "cadastrar", "criar-conta"].includes(head)) return "/signup";
  return null;
}

/** The app itself under the names people try for it (`/org`, `/app`, `/workspace`): its start. */
export function appStartOutside(splat: string): boolean {
  const parts = splat.split("/").filter(Boolean);
  return parts.length === 1 && ["org", "app", "workspace", "workspaces", "orbit"].includes(plain(parts[0] ?? ""));
}
