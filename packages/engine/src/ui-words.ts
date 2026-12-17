import { serverText } from "@cyryx-orbit/i18n";
import { type AppLocale, DEFAULT_LOCALE } from "@cyryx-orbit/i18n/locale";

/**
 * The buttons, tabs and screens an agent may name to a person, by the app's own text key, so what it tells them to
 * press is the label they see, in the language their app shows. An agent that guesses a label (or translates an
 * English one itself) sends people looking for a button that isn't there. A label an agent may quote goes here and
 * nowhere else; `test/ui-words.test.ts` checks every key is real text in every language, and that the agent-facing
 * text of the engine quotes no button the app doesn't show.
 */
export const UI_WORDS = {
  settings: "settings.title",
  connectorsSection: "settings.section.connectors",
  devicesSection: "settings.section.devices",
  browseConnectors: "connectors.store.browse",
  connectByAddress: "connectors.otherConnect",
  serverApps: "settings.serverApps.title",
  turnOn: "settings.serverApps.turnOn",
  reconnect: "connectors.detail.reconnect",
  toolsAndAccess: "agentPage.tabs.access",
  undo: "agentActions.undo",
  downloadPdf: "artifacts.downloadPdf",
  dailySummary: "teamWeek.dayTitle",
  teamWeek: "teamWeek.title",
  connect: "actionCard.connect",
  useInBrowser: "connectors.browser.use",
  invite: "actionCard.invite.open",
  install: "actionCard.install_skill.open",
  updateSkill: "actionCard.update_skills.update",
  saveProxy: "actionCard.proxy.save",
  openPage: "rightHand.open.open",
  createTeam: "teamPlan.card.create",
  createAgents: "teamPlan.card.createPersonal",
  apply: "rightHand.card.apply",
  continueNow: "usageCard.continue",
  answerAnyway: "usageCard.answerAnyway",
  continueRun: "run.continueRun",
  goAhead: "costlyCard.go",
  resolveWidget: "widgets.failure.resolve",
} as const;
export type UiWord = keyof typeof UI_WORDS;

/** The label as the person's app shows it (English where their language has none yet). */
export function uiWord(word: UiWord, locale: AppLocale | null | undefined): string {
  return serverText(locale ?? DEFAULT_LOCALE, UI_WORDS[word]);
}

/** A label in quotes, as the agent should write it: "Criar o time". */
export const uiQuote = (word: UiWord, locale: AppLocale | null | undefined) => `"${uiWord(word, locale)}"`;

/** A way through the app's screens, each step as the person's app names it: Settings › Apps and connectors. */
export const uiPath = (words: readonly (UiWord | { text: string })[], locale: AppLocale | null | undefined) =>
  words.map((w) => (typeof w === "string" ? uiWord(w, locale) : w.text)).join(" › ");

/**
 * The labels the agent-wide rules name in English, glossed for a person whose app speaks another language. Kept short:
 * the line goes with every turn. Paths a tool's result names (Settings › Apps and connectors…) are built of these.
 */
const GLOSSED: readonly UiWord[] = ["undo", "downloadPdf", "connect", "settings", "connectorsSection", "dailySummary"];

/**
 * One line for the agent's notes on its person: the labels its rules and tools name in English, as this person's app
 * shows them, so it quotes "Desfazer" and not its own translation of "Undo". None for English.
 */
export function uiGlossLine(locale: AppLocale | null | undefined): string | null {
  if (!locale || locale === DEFAULT_LOCALE) return null;
  const pairs = GLOSSED.map((w) => [serverText(DEFAULT_LOCALE, UI_WORDS[w]), uiWord(w, locale)] as const).filter(
    ([en, theirs]) => en !== theirs,
  );
  if (pairs.length === 0) return null;
  return `Their app's labels (quote these, never your own translation): ${pairs.map(([en, theirs]) => `${en} = "${theirs}"`).join("; ")}.`;
}

/** What the app shows for an agent's card (`meta.actionCard.kind`), and the button a person uses on it, if one. */
const CARD_WORDS: Record<string, { what: string; button?: UiWord | ((personal: boolean) => UiWord) }> = {
  connect_ai: { what: "a card to connect an AI", button: "connect" },
  connect_app: { what: "a card to connect an app", button: "connect" },
  invite_people: { what: "a card to invite people", button: "invite" },
  install_skill: { what: "a card to install a skill", button: "install" },
  update_skills: { what: "a card to update skills", button: "updateSkill" },
  proxy_setup: { what: "a card to save a proxy", button: "saveProxy" },
  open_page: { what: "a card that opens a screen of the app", button: "openPage" },
  team_proposal: {
    what: "a card proposing agents",
    // A personal workspace's card says "Create the agents" (ADR 0159), as the apps' `modeKey` picks it.
    button: (personal) => (personal ? "createAgents" : "createTeam"),
  },
  agent_proposal: { what: "a card proposing a new agent (its button creates it, by its name)" },
  settings_proposal: { what: "a card proposing a settings change" },
  member_changes: { what: "a card proposing changes to people", button: "apply" },
  workspace_action: { what: "a card proposing a change to the workspace" },
  approvals: { what: "a card with the approvals waiting, each decided on it" },
  voice_setup: { what: "a card to turn on voice messages" },
  usage_paused: { what: "a card saying work waits for the plan or budget", button: "continueNow" },
  stretch_paused: { what: "a card saying work paused until a person lets it go on", button: "continueRun" },
  autonomy_proposal: { what: "a card asking before costly work", button: "goAhead" },
  person_limit: { what: "a card saying a person reached their monthly limit" },
  team_week: { what: "your summary card" },
};

/** Card states that mean nobody needs to press anything on it any more. */
const SETTLED = new Set([
  "created",
  "creating",
  "denied",
  "dismissed",
  "superseded",
  "undone",
  "applied",
  "declined",
  "done",
  "go",
  "not_now",
  "never",
  "always",
  "continued",
  "expired",
]);

/**
 * The line the agent reads after a card of its own in the conversation: the message's text is all the history keeps,
 * so without this it can't tell a card from words it wrote, nor which button the card has, nor that it was already
 * used. `now` decides an expired card.
 */
export function ownCardNote(
  meta: Record<string, unknown> | null | undefined,
  where: { locale?: AppLocale | null; personal?: boolean },
  now = new Date(),
): string {
  const { locale } = where;
  const card = meta?.actionCard as Record<string, unknown> | undefined;
  if (!card || typeof card.kind !== "string") return "";
  const words = CARD_WORDS[card.kind];
  const what = words?.what ?? "a card";
  const word = typeof words?.button === "function" ? words.button(where.personal === true) : words?.button;
  const button = word
    ? ` Its button reads ${uiQuote(word, locale)}.`
    : " Its buttons are on the card: say what to do there without naming a button.";
  const state = typeof card.state === "string" ? card.state : null;
  const expires = typeof card.expiresAt === "string" ? Date.parse(card.expiresAt) : Number.NaN;
  const settled =
    (state !== null && SETTLED.has(state)) ||
    typeof card.connectedAt === "string" ||
    typeof card.decidedAt === "string" ||
    (Number.isFinite(expires) && expires < now.getTime());
  const standing = settled
    ? " It is settled now: don't send anyone to it."
    : " Whether someone already used it shows only on the card: don't say it still waits unless you know.";
  return `(The message above is ${what} you posted, not words you said.${button}${standing})`;
}
