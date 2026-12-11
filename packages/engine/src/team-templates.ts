import type { PubSub } from "@cyryx-orbit/adapters";
import { and, asc, type Database, eq, isNull, schema, sql } from "@cyryx-orbit/db";
import { serverText } from "@cyryx-orbit/i18n";
import type { AppLocale } from "@cyryx-orbit/i18n/locale";
import { takenHandles } from "./agents";
import { type AiStatusDeps, orgHasAi } from "./ai-status";
import type { AgentAppearance } from "./appearance";
import { addChannelMember, CHANNEL_NAME_PATTERN } from "./channels";
import type { ContextDeps } from "./context/summaries";
import { ConflictError } from "./errors";
import { publishMessageCreated } from "./events";
import { firstName } from "./format";
import { getMessage, insertMessage, messageView } from "./messages";
import { can, getMembership, requirePermission } from "./organizations";
import { enqueue } from "./outbox";
import { personLocale } from "./requester";
import { STANDARD_CREW, STANDARD_CREW_TEMPLATE, standardCrewInput, templateAgents } from "./standard-crew";
import { billingHold, closedRefusal, orgStanding, TEAM_HELLO_JOB } from "./standing";
import {
  channelPlaces,
  checkTeam,
  createTeam,
  postTeamCard,
  rightHandDm,
  type TeamDeps,
  type TeamParams,
} from "./team-proposals";
import { isPersonalWorkspace } from "./workspace-mode";

/**
 * "See team templates" (ADR 0137 §10): six business types, each a team of the same few agents, kept in code with its
 * words in `@cyryx-orbit/i18n` (`teamTemplates.*`, every language). "Create the team" makes it at once, as the right
 * hand's team card in its created state.
 */
export const BUSINESS_TEMPLATES = ["agency", "store", "clinic", "software", "support", "services"] as const;
/**
 * A personal workspace's templates (ADR 0159): areas of one person's life, each a few agents that work in their DM with
 * the person, so they make no channel.
 */
export const PERSONAL_TEMPLATES = ["life", "health", "studies", "home", "travel", "freelance"] as const;
/**
 * Every template: the standard team (ADR 0314), first in both galleries, then the business and personal ones. Either
 * list can be used in either mode, the mode only picks the one the gallery shows.
 */
export const TEAM_TEMPLATES = [STANDARD_CREW_TEMPLATE, ...BUSINESS_TEMPLATES, ...PERSONAL_TEMPLATES] as const;
export type TeamTemplateId = (typeof TEAM_TEMPLATES)[number];
export const isTeamTemplate = (v: unknown): v is TeamTemplateId => TEAM_TEMPLATES.includes(v as TeamTemplateId);
const isPersonalTemplate = (id: TeamTemplateId) => (PERSONAL_TEMPLATES as readonly string[]).includes(id);

type BusinessMember = "ida" | "cosmo" | "alya" | "lyra" | "tycho" | "nyx" | "orion" | "bianca";
type PersonalMember = "celeste" | "dione" | "lynx" | "maia" | "gaia" | "leda" | "rhea" | "vesta" | "rigel";
type Member = BusinessMember | PersonalMember;
type SkillKey = "voice" | "dunning" | "answers" | "proposal" | "schedule" | "review";

/** Each agent of the templates: its fixed name and look, its routine's schedule (cron, read as a rule) and skill. */
const MEMBERS: Record<Member, { name: string; look: AgentAppearance; cron: string; skill: SkillKey | null }> = {
  ida: {
    name: "Ida",
    look: { color: "rose", eyes: "happy", accessory: "rocket" },
    cron: "0 9 * * *",
    skill: "voice",
  },
  cosmo: {
    name: "Cosmo",
    look: { color: "amber", eyes: "round", accessory: "halo" },
    cron: "0 8 * * 1",
    skill: "dunning",
  },
  alya: {
    name: "Alya",
    look: { color: "green", eyes: "wide", accessory: "moon" },
    cron: "0 9 * * *",
    skill: "review",
  },
  lyra: {
    name: "Lyra",
    look: { color: "violet", eyes: "dots", accessory: "sparkle" },
    cron: "0 10 * * 1",
    skill: "voice",
  },
  tycho: {
    name: "Tycho",
    look: { color: "indigo", eyes: "round", accessory: "dish" },
    cron: "0 17 * * *",
    skill: "proposal",
  },
  nyx: {
    name: "Nyx",
    look: { color: "sky", eyes: "happy", accessory: "flag" },
    cron: "0 18 * * *",
    skill: "schedule",
  },
  orion: {
    name: "Orion",
    look: { color: "graphite", eyes: "sleepy", accessory: "aurora" },
    cron: "0 8 * * *",
    skill: null,
  },
  bianca: {
    name: "Bianca",
    look: { color: "teal", eyes: "dots", accessory: "armilla" },
    cron: "0 16 * * 5",
    skill: "answers",
  },
  // A personal workspace's agents (ADR 0159): routines on one person's clock.
  celeste: {
    name: "Celeste",
    look: { color: "violet", eyes: "happy", accessory: "sparkle" },
    // Every morning, before the day starts.
    cron: "0 7 * * *",
    skill: null,
  },
  dione: {
    name: "Dione",
    look: { color: "green", eyes: "round", accessory: "dish" },
    // On the 5th of each month, when most bills come.
    cron: "0 9 5 * *",
    skill: null,
  },
  lynx: {
    name: "Lynx",
    look: { color: "amber", eyes: "wide", accessory: "moon" },
    // Monday, Wednesday and Friday, early.
    cron: "0 6 * * 1,3,5",
    skill: null,
  },
  maia: {
    name: "Maia",
    look: { color: "rose", eyes: "dots", accessory: "flag" },
    // Sunday morning, before the week's shopping.
    cron: "0 10 * * 0",
    skill: null,
  },
  gaia: {
    name: "Gaia",
    look: { color: "indigo", eyes: "wide", accessory: "beacon" },
    // Weekday evenings.
    cron: "0 19 * * 1-5",
    skill: null,
  },
  leda: {
    name: "Leda",
    look: { color: "violet", eyes: "sleepy", accessory: "aurora" },
    cron: "0 18 * * 0",
    skill: null,
  },
  rhea: {
    name: "Rhea",
    look: { color: "teal", eyes: "happy", accessory: "rocket" },
    // Saturday morning.
    cron: "0 9 * * 6",
    skill: null,
  },
  vesta: {
    name: "Vesta",
    look: { color: "sky", eyes: "dots", accessory: "halo" },
    cron: "0 8 * * 1",
    skill: null,
  },
  rigel: {
    name: "Rigel",
    look: { color: "graphite", eyes: "round", accessory: "armilla" },
    // Every weekday morning.
    cron: "0 9 * * 1-5",
    skill: null,
  },
};

type MemberTemplateId = Exclude<TeamTemplateId, typeof STANDARD_CREW_TEMPLATE>;

const TEAMS: Record<MemberTemplateId, Member[]> = {
  agency: ["lyra", "tycho", "ida"],
  store: ["ida", "orion", "lyra"],
  clinic: ["nyx", "cosmo", "ida"],
  software: ["ida", "cosmo", "alya"],
  support: ["ida", "bianca"],
  services: ["nyx", "tycho", "cosmo"],
  life: ["celeste", "dione"],
  health: ["lynx", "maia"],
  studies: ["gaia", "leda"],
  home: ["rhea", "dione"],
  travel: ["vesta", "celeste"],
  freelance: ["rigel", "dione", "celeste"],
};

/**
 * Each template agent's expert playbooks (ADR 0275), its main one first: every one is born a complete expert of its job.
 */
const PLAYBOOKS_OF: Record<Member, string[]> = {
  ida: ["support-desk", "knowledge-base-curator", "customer-success"],
  cosmo: ["collections-specialist", "small-business-cfo"],
  alya: ["senior-engineer", "devops-reliability"],
  lyra: ["content-and-seo", "social-media-strategist", "direct-response-copywriter"],
  tycho: ["consultative-selling", "proposal-writer", "negotiation"],
  nyx: ["scheduling-desk", "support-desk"],
  orion: ["inventory-and-orders", "small-business-cfo"],
  bianca: ["knowledge-base-curator", "support-desk"],
  celeste: ["personal-productivity", "executive-assistant"],
  dione: ["personal-finance"],
  lynx: ["fitness-coach", "meal-planner"],
  maia: ["meal-planner", "fitness-coach"],
  gaia: ["learning-coach", "personal-productivity"],
  leda: ["writing-partner", "content-and-seo"],
  rhea: ["home-manager", "personal-productivity"],
  vesta: ["travel-planner", "personal-finance"],
  rigel: ["freelance-business", "proposal-writer", "collections-specialist"],
};

/** The agents of the business templates: the only ones with a channel each. */
const CHANNEL_MEMBERS = [...new Set(BUSINESS_TEMPLATES.flatMap((id) => TEAMS[id]))];

/** A template as the gallery shows it: its words in one language, and the team as its card would propose it. */
export interface TeamTemplateView {
  id: TeamTemplateId;
  name: string;
  sub: string;
  description: string;
  team: TeamParams;
}

/** A channel name in one language, or its English one where that language's isn't a valid name. */
const channelName = (locale: AppLocale, m: Member) => {
  const key = `teamTemplates.channels.${m}`;
  const name = serverText(locale, key);
  return CHANNEL_NAME_PATTERN.test(name) ? name : serverText("en", key);
};

/**
 * The template channel names this person can't use in `locale` (a private channel they aren't in, or one archived by
 * someone else): those get a free name instead, as taken handles do.
 */
async function blockedChannels(db: Database, orgId: string, userId: string, locale: AppLocale) {
  const names = [...new Set(CHANNEL_MEMBERS.map((m) => channelName(locale, m)))];
  return new Set((await channelPlaces(db, orgId, userId, names)).blocked);
}

/**
 * The tool's input for a template, in `locale`, with a free handle for each agent (`ida-2` when Ida is taken) and a
 * usable channel name (`financeiro-2` when #financeiro is a private channel this person isn't in). A personal
 * template's agents get no channel: each lives in its DM with the person (ADR 0159).
 */
function templateInput(id: MemberTemplateId, locale: AppLocale, org: string, taken: Set<string>, blocked: Set<string>) {
  const t = (key: string, vars: Record<string, string> = {}) => serverText(locale, key, { org, ...vars });
  const members = TEAMS[id];
  const handleOf = (m: Member) => {
    let h: string = m;
    for (let n = 2; taken.has(h); n++) h = `${m}-${n}`;
    return h;
  };
  const handles = new Map(members.map((m) => [m, handleOf(m)]));
  const channelOf = (m: Member) => {
    const base = channelName(locale, m);
    let name = base;
    for (let n = 2; blocked.has(name); n++) name = `${base}-${n}`;
    return name;
  };
  const skillKeys = [...new Set(members.flatMap((m) => (MEMBERS[m].skill ? [MEMBERS[m].skill] : [])))].slice(0, 2);
  const personal = isPersonalTemplate(id);
  return {
    lead: t(personal ? "teamTemplates.leadPersonal" : "teamTemplates.lead"),
    agents: members.map((m) => ({
      name: MEMBERS[m].name,
      handle: handles.get(m),
      role: t(`teamTemplates.agents.${m}.role`),
      line: t(`teamTemplates.agents.${m}.line`),
      look: MEMBERS[m].look,
      channel: personal ? "" : channelOf(m),
      routines: [
        {
          schedule: MEMBERS[m].cron,
          title: t(`teamTemplates.agents.${m}.routine`),
          prompt: t(`teamTemplates.agents.${m}.routine`),
        },
      ],
      first_task: t(`teamTemplates.agents.${m}.task`),
      playbooks: PLAYBOOKS_OF[m],
    })),
    skills: skillKeys.map((k) => ({
      title: t(`teamTemplates.skills.${k}.name`),
      line: t(`teamTemplates.skills.${k}.line`),
      agents: members.filter((m) => MEMBERS[m].skill === k).map((m) => handles.get(m)),
    })),
    approvals: t(personal ? "teamTemplates.approvalsPersonal" : "teamTemplates.approvals"),
    // The right hand's weekly check reports on a team's work: one person's agents don't need it (ADR 0159).
    weekly_check: !personal,
    template: id,
  };
}

async function orgName(db: Database, orgId: string) {
  const [org] = await db
    .select({ name: schema.organizations.name })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, orgId));
  return org?.name ?? "";
}

/**
 * The gallery (`GET …/team-templates`), for who may create agents, read in the person's language and time zone: a
 * personal workspace's templates there (ADR 0159), the business ones anywhere else.
 */
export async function listTeamTemplates(
  deps: { db: Database; context?: ContextDeps },
  userId: string,
  orgId: string,
  preferred?: string | null,
): Promise<TeamTemplateView[]> {
  await requirePermission(deps.db, userId, orgId, "create_agents");
  const [locale, org, taken, personal] = await Promise.all([
    personLocale(deps.db, userId, preferred),
    orgName(deps.db, orgId),
    takenHandles(deps.db, orgId),
    isPersonalWorkspace(deps.db, orgId),
  ]);
  const blocked = personal ? new Set<string>() : await blockedChannels(deps.db, orgId, userId, locale);
  // Read only: no card goes anywhere yet.
  const place = { orgId, channelId: "", personId: userId };
  const view = (id: TeamTemplateId, team: TeamParams): TeamTemplateView => ({
    id,
    name: serverText(locale, `teamTemplates.${id}.name`),
    sub: serverText(locale, `teamTemplates.${id}.sub`),
    description: serverText(locale, `teamTemplates.${id}.desc`),
    team,
  });
  // The standard team first, with the members this workspace still lacks; gone once it has them all.
  const crew = await standardCrewInput(deps.db, orgId, locale);
  const first = crew ? [view(STANDARD_CREW_TEMPLATE, await checkTeam(deps, place, crew, locale))] : [];
  const rest = await Promise.all(
    (personal ? PERSONAL_TEMPLATES : BUSINESS_TEMPLATES).map(async (id) =>
      view(id, await checkTeam(deps, place, templateInput(id, locale, org, taken, blocked), locale)),
    ),
  );
  return [...first, ...rest];
}

/**
 * "Create the team" from a template (`POST …/team-templates/{id}/use`, ADR 0155 §6): the template's team, made at once
 * as the right hand's card in the person's DM with it, which then reads created with Undo. No model call and no
 * question after, so it works on a billing hold too. A step that fails leaves the card open with its reason, as
 * `createTeam` does for any team card.
 */
export async function useTeamTemplate(
  deps: TeamDeps & { context?: ContextDeps },
  userId: string,
  orgId: string,
  id: TeamTemplateId,
  preferred?: string | null,
) {
  await requirePermission(deps.db, userId, orgId, "create_agents");
  if (id === STANDARD_CREW_TEMPLATE) {
    const made = await addStandardCrew(deps, userId, orgId, preferred);
    if (!made) throw new ConflictError("The whole standard team is already here", "team_template.crew_complete");
    return made;
  }
  const [locale, org, taken, { kepler, dm }] = await Promise.all([
    personLocale(deps.db, userId, preferred),
    orgName(deps.db, orgId),
    takenHandles(deps.db, orgId),
    rightHandDm(deps.db, orgId, userId),
  ]);
  const blocked = isPersonalTemplate(id) ? new Set<string>() : await blockedChannels(deps.db, orgId, userId, locale);
  const params = await checkTeam(
    deps,
    { orgId, channelId: dm.id, personId: userId },
    templateInput(id, locale, org, taken, blocked),
    locale,
  );
  const made = await createTeamNow(deps, userId, orgId, { kepler, dm }, params);
  return { channelId: dm.id, messageId: made.messageId, state: made.card.state, error: made.card.error ?? null };
}

/**
 * The members of the standard team a workspace lacks (ADR 0314), made as the right hand's team card in the person's DM
 * with it, read as created with Undo, as a template's team is (`createTeamNow`): from the gallery, and for a new
 * workspace once its onboarding ends (`STANDARD_CREW_JOB`). Only who may create agents; null when there is nothing to
 * make (the whole team is there) or they may not.
 */
export async function addStandardCrew(
  deps: TeamDeps & { context?: ContextDeps },
  userId: string,
  orgId: string,
  preferred?: string | null,
) {
  const membership = await getMembership(deps.db, userId, orgId);
  if (!membership || !can(membership, "create_agents")) return null;
  const locale = await personLocale(deps.db, userId, preferred);
  const input = await standardCrewInput(deps.db, orgId, locale);
  if (!input) return null;
  const at = await rightHandDm(deps.db, orgId, userId);
  const params = await checkTeam(deps, { orgId, channelId: at.dm.id, personId: userId }, input, locale);
  const made = await createTeamNow(deps, userId, orgId, at, params);
  return { channelId: at.dm.id, messageId: made.messageId, state: made.card.state, error: made.card.error ?? null };
}

/**
 * A team made at once, as the right hand's card in the person's DM with it, which then reads created with Undo: a
 * template's (`useTeamTemplate`) and a first agent picked on the onboarding (ADR 0264). A step that fails leaves the
 * card open with its reason, as `createTeam` does for any team card. With no plan to wait for, the team says hi now; on
 * a hold, once the first plan starts.
 */
export async function createTeamNow(
  deps: TeamDeps,
  userId: string,
  orgId: string,
  at: Awaited<ReturnType<typeof rightHandDm>>,
  params: TeamParams,
) {
  const place = { orgId, channelId: at.dm.id, threadId: null, agentId: at.kepler.id, runId: null, hop: 0 };
  // The conversation hears of the card once it is made (or failed), so no device shows it open for a moment.
  const card = await postTeamCard(deps, place, params, userId, undefined, false);
  let made: Awaited<ReturnType<typeof createTeam>>;
  try {
    made = await createTeam(deps, userId, orgId, card.id);
  } finally {
    const now = await getMessage(deps.db, orgId, card.id);
    if (deps.pubsub && now) await publishMessageCreated(deps.pubsub, messageView(now));
  }
  // With no plan to wait for, the team can work now: it says hi (on a hold, once the first plan starts).
  if (made.card.state === "created" && (await billingHold(deps.db, orgId)) === null)
    await enqueue(deps.db, {
      orgId,
      kind: TEAM_HELLO_JOB,
      payload: { how: "created", userId },
      dedupeKey: `${TEAM_HELLO_JOB}:${orgId}`,
    });
  return { messageId: card.id, card: made.card, noAi: made.noAi };
}

/* ---------- The team's hello (ADR 0162) ---------- */

/** Between two lines in #general: one after the other, as people type. */
export const HELLO_GAP_MS = 1100;

/** The template agent an agent is, by its handle (`ida-2` is Ida's), or null for any other. */
const memberOf = (handle: string): Member | null => {
  const m = handle.replace(/-\d+$/, "");
  return m in MEMBERS ? (m as Member) : null;
};

/**
 * `TEAM_HELLO_JOB` (ADR 0162): the team says hi in #general, one line each, with no model call, once the team can work
 * (the first plan started, or a template team was made where no plan is waited for). Its first job lines the
 * greeters up, the right hand first, then each template agent in the order it was made, `HELLO_GAP_MS` apart; a custom
 * agent says nothing. Each greeter's job: a template agent joins #general answering only when called (`autoReply`
 * off), the right hand speaks there from no channel as always, then its line, marked `meta.greeting`, starting no run
 * and notifying nobody, in the language of whoever paid or made the team. The computer clause only while the
 * workspace's computer is still on its way. The plan brings no AI: while nothing here thinks, the right hand's line
 * asks for one instead of starting the work (the bar under the lines connects it).
 */
export async function sayTeamHello(
  deps: { db: Database; pubsub?: PubSub; workspaceComputer?: unknown } & Partial<
    Pick<AiStatusDeps, "gateway" | "machines">
  >,
  orgId: string,
  payload: Record<string, unknown>,
) {
  const { agents, channelMembers, channels, machineProvisioning, messages, organizationMembers, users } = schema;
  // Suspended, or deleted before its lines went out: nothing to greet.
  if (closedRefusal(await orgStanding(deps.db, orgId))) return;
  // A personal workspace's #general is out of sight while the person is alone in it (ADR 0159), and its template
  // agents have no hello lines: its agents live in their DMs with the person.
  if (await isPersonalWorkspace(deps.db, orgId)) return;
  const how = payload.how === "paid" ? "paid" : "created";
  const [general] = await deps.db
    .select({ id: channels.id, creator: channels.createdByUserId })
    .from(channels)
    .where(and(eq(channels.orgId, orgId), eq(channels.name, "general"), isNull(channels.archivedAt)));
  if (!general) return;
  if (typeof payload.agentId !== "string") {
    // Paid: in the language of whoever made the workspace (#general's creator) while they own it, else an owner's.
    const owners = await deps.db
      .select({ userId: organizationMembers.userId })
      .from(organizationMembers)
      .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.role, "owner")));
    const userId =
      typeof payload.userId === "string"
        ? payload.userId
        : (owners.find((o) => o.userId === general.creator) ?? owners[0])?.userId;
    if (!userId) return;
    const rows = await deps.db
      .select({ id: agents.id, handle: agents.handle, builtin: agents.builtin, createdAt: agents.createdAt })
      .from(agents)
      .where(and(eq(agents.orgId, orgId), isNull(agents.archivedAt)))
      .orderBy(asc(agents.createdAt));
    // A first agent or a proposed one that only shares a template agent's handle says nothing.
    const { crew, untemplated } = await templateAgents(deps.db, orgId);
    const made = rows.flatMap((a) => {
      const member = a.builtin ? null : (crew.get(a.id) ?? (untemplated.has(a.id) ? null : memberOf(a.handle)));
      return member ? [{ ...a, member, at: a.createdAt.getTime() }] : [];
    });
    // A team is made in one transaction, so its agents share a creation time: among them, their template's order (the
    // standard team's own, ADR 0314).
    const rank = (a: (typeof made)[number]) => {
      if (crew.has(a.id)) return STANDARD_CREW.findIndex((m) => m.key === a.member);
      const group = made.filter((b) => b.at === a.at).map((b) => b.member as Member);
      return (Object.values(TEAMS).find((team) => group.every((m) => team.includes(m))) ?? group).indexOf(
        a.member as Member,
      );
    };
    const greeters = [
      ...rows.filter((a) => a.builtin === "right_hand"),
      ...made.sort((a, b) => a.at - b.at || rank(a) - rank(b)),
    ];
    const now = Date.now();
    for (const [i, a] of greeters.entries()) {
      await enqueue(deps.db, {
        orgId,
        kind: TEAM_HELLO_JOB,
        payload: { agentId: a.id, userId, how },
        dedupeKey: `${TEAM_HELLO_JOB}:${orgId}:${a.id}`,
        runAt: new Date(now + i * HELLO_GAP_MS),
      });
    }
    return;
  }
  const agentId = payload.agentId;
  const userId = String(payload.userId);
  const [agent] = await deps.db
    .select({ handle: agents.handle, builtin: agents.builtin })
    .from(agents)
    .where(and(eq(agents.id, agentId), eq(agents.orgId, orgId), isNull(agents.archivedAt)));
  // A standard team's member says its own line (ADR 0314), whatever template agent shares its handle.
  const made = agent && !agent.builtin ? await templateAgents(deps.db, orgId) : null;
  const crewMember = made?.crew.get(agentId) ?? null;
  const member = made && !crewMember && !made.untemplated.has(agentId) ? memberOf(agent?.handle ?? "") : null;
  if (!agent || (!agent.builtin && !member && !crewMember)) return;
  const [said] = await deps.db
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        eq(messages.channelId, general.id),
        eq(messages.authorAgentId, agentId),
        sql`${messages.meta}->>'greeting' = 'true'`,
      ),
    )
    .limit(1);
  if (said) return;
  // A seat someone already gave it in #general keeps its own auto-reply.
  const [seated] =
    member || crewMember
      ? await deps.db
          .select({ agentId: channelMembers.agentId })
          .from(channelMembers)
          .where(and(eq(channelMembers.channelId, general.id), eq(channelMembers.agentId, agentId)))
          .limit(1)
      : [];
  if ((member || crewMember) && !seated)
    await addChannelMember(deps.db, userId, orgId, general.id, { agentId, autoReply: false }, deps);
  const [[person], [computer], locale] = await Promise.all([
    deps.db.select({ name: users.name }).from(users).where(eq(users.id, userId)),
    deps.db
      .select({ state: machineProvisioning.state })
      .from(machineProvisioning)
      .where(eq(machineProvisioning.orgId, orgId)),
    personLocale(deps.db, userId),
  ]);
  const keplerWord =
    how !== "paid" ? "created" : deps.workspaceComputer && computer?.state !== "ready" ? "starting" : "ready";
  const thinks =
    member !== null ||
    crewMember !== null ||
    !deps.gateway ||
    (await orgHasAi({ db: deps.db, gateway: deps.gateway, machines: deps.machines }, orgId));
  const first = firstName(person?.name ?? "");
  const body = crewMember
    ? serverText(locale, `teamTemplates.crew.agents.${crewMember}.hello`, { first })
    : member
      ? serverText(locale, `teamTemplates.agents.${member}.hello`, { first })
      : serverText(locale, `teamTemplates.hello.${thinks ? "kepler" : "keplerNoAi"}.${keplerWord}`);
  const message = await insertMessage(deps.db, {
    orgId,
    channelId: general.id,
    author: { type: "agent", agentId, runId: null, hop: 0, stretchId: null },
    body,
    meta: { greeting: true },
  });
  if (deps.pubsub) await publishMessageCreated(deps.pubsub, messageView(message));
}
