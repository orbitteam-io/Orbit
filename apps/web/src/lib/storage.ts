import { seenList } from "@cyryx-orbit/client/lib/seen-list";

const safe = (area: () => Storage) => ({
  get(key: string): string | null {
    try {
      return area().getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      area().setItem(key, value);
    } catch {
      // Not persisted.
    }
  },
  remove(key: string) {
    try {
      area().removeItem(key);
    } catch {
      // Ignore.
    }
  },
});

/** localStorage that never throws (private mode, blocked storage). */
export const storage = safe(() => localStorage);
/** sessionStorage (this tab only), the same way. */
export const sessionStore = safe(() => sessionStorage);

/** The JSON list of strings saved under `key` in `storage` (nothing, or anything else saved there: empty). */
export function storedStrings(key: string): string[] {
  try {
    const v = JSON.parse(storage.get(key) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export const STORAGE_KEYS = {
  theme: "orbit.theme",
  /** This tab has seen the launch stage's arrival from the stars (sessionStorage): it plays once a visit. */
  launchArrived: "orbit.launchArrived",
  /** JSON list of user ids: who has seen the microphone's first-press dialog where voice doesn't become text yet. */
  voiceSetupSeen: "orbit.voiceSetupSeen",
  lastOrg: "orbit.lastOrg",
  /** The last page shown in each workspace (JSON, by workspace id): where "Onde você parou" opens (ADR 0108). */
  lastPlace: "orbit.lastPlace",
  /** How this browser signed in last ("google", "github", "apple" or "email"): marked on the sign-in screen. */
  lastSignIn: "orbit.lastSignIn",
  /**
   * "1" after Sign out (or Switch account) by hand: on the server the desktop app runs here, the sign-in screen waits
   * for the owner's click instead of signing them in again at once. Any sign-in removes it.
   */
  signedOut: "orbit.signedOut",
  /**
   * sessionStorage, "1": the owner chose Forgot password › Continue on this Mac, so once signed in the app opens
   * "Create a new password" (ADR 0158).
   */
  newPasswordAsk: "orbit.newPasswordAsk",
  /**
   * sessionStorage: the new address typed in Sua conta › E-mail before signing in again instead of typing the code,
   * filled in again when the dialog comes back.
   */
  emailChangeAsk: "orbit.emailChangeAsk",
  /** sessionStorage: when this tab's window last traded the desktop app's sign-in (ms), for a deletion's proof. */
  thisMacSignedInAt: "orbit.thisMac.signedInAt",
  /** sessionStorage (JSON `{ to, at }`): the page to come back to after the desktop app signs the window in again. */
  thisMacReturn: "orbit.thisMac.return",
  /**
   * "1" once this window asked the desktop app for the Local Network permission as an Android phone started pairing
   * over Wi-Fi (ADR 0265): asked again only from that pairing's failure, never as the next one starts.
   */
  localNetworkAsked: "orbit.thisMac.localNetworkAsked",
  /** "0" when the person switched off the picture viewer's hover lens (on by default). */
  imageLens: "orbit.image.lens",
  /** A press on a file with its comments open marks it ("0" = it moves the file instead). */
  fileMarking: "orbit.file.marking",
  /** The Drive's view: "grid" (default) or "list". */
  driveView: "orbit.drive.view",
  /** Equipe's view (ADR 0148): "list" (default), "chart", "map", "sectors" or "usage". */
  teamView: "orbit.team.view",
  /** Prefix (`.<org id>`): "1" when the person said "Not now" to the standard team's offer there (ADR 0314). */
  crewOffer: "orbit.team.crewOffer",
  /** "1" when the person shrank the sidebar to its icon rail (desktop). */
  sidebarCollapsed: "orbit.sidebar.collapsed",
  /** Prefix (`.<user id>.<org id>`): the sidebar categories that person closed in that workspace (JSON array of ids). */
  sidebarSections: "orbit.sidebar.sections",
  /** Prefix (`.<user id>.<org id>`): "1" or "0", the person opened or closed a channel's members column there. */
  membersColumn: "orbit.members.column",
  /** Prefix (`.<user id>.<org id>`): "1" or "0", the person opened or closed the sidebar of a DM with an agent there. */
  dmSidebar: "orbit.dm.sidebar",
  /** Prefix (`.<user id>.<org id>`): "1" or "0", the person opened or closed a live file's conversation there. */
  liveTalk: "orbit.live.talk",
  /** Prefix (`.<user id>.<org id>`): the width (px) the person dragged a live file's conversation to there. */
  liveTalkWidth: "orbit.live.talkWidth",
  /** Prefix (`.<user id>.<org id>`): the width (px) the person dragged the sidebar to there (`SidebarGrip`). */
  sidebarWidth: "orbit.sidebar.width",
  /** The server release whose notice this browser already showed (`ServerUpdateNotice`). */
  serverUpdateSeen: "orbit.serverUpdate.seen",
  /** Offline-computer notices the person closed (`machineId@offlineSince`), until that computer comes back. */
  outagesDismissed: "orbit.outages.dismissed",
  /** The workspace computer's notice the person closed (`setupNoticeKey`), until its state changes. */
  setupNoticeHidden: "orbit.setup.hidden",
  /** The desktop app's right click: "ours" (default) or "system" (lib/context-menu.ts). */
  menuLook: "orbit.desktop.menu",
  /** Prefix (`.<message id>`, in `sessionStore`): the Connect dialog already opened by itself for that message. */
  noAiOpened: "orbit.noAi.opened",
  /** Prefix (`.<orgId>`, in `sessionStore`): this tab came back from paying and the hold hasn't lifted yet. */
  paidReturn: "orbit.billing.paid",
  /** Prefix (`.<orgId>`, in `sessionStore`): a paid return whose moment hasn't shown yet (`PaidReturn`, JSON). */
  paidMoment: "orbit.billing.moment",
  /** Prefix (`.<orgId>`, in `storage`): when this browser last showed that workspace's paid moment (ms). */
  paidMomentShown: "orbit.billing.momentShown",
  /** Prefix (`.<orgId>`, in `sessionStore`): what this tab last came back from buying there (`PaidReturn`, JSON). */
  paidPlan: "orbit.billing.bought",
  /** Prefix (`.<orgId>`, in `sessionStore`): the agents the onboarding imported there, with their models (JSON). */
  onboardingImports: "orbit.onboarding.imports",
  /**
   * In `sessionStore`: the install an agent's card opened in this tab (`CardInstall`, JSON), so the agent survives
   * connecting GitHub on its site, and a link that only names an agent turns nothing on (`cardInstallAgent`).
   */
  skillInstallFor: "orbit.skills.installFor",
  /** In `sessionStore`: the address this tab signed up with, when the server emailed it a confirmation link. */
  confirmationSent: "orbit.confirmation.sent",
  /** In `sessionStore`: Criar agente's steps as filled in, while a sign-in elsewhere reloads the app (lib/flow-return.ts). */
  newAgentDraft: "orbit.newAgent.draft",
  /** In `sessionStore`: the last page this tab showed outside a flow, where the flow's exits go (lib/return-to.ts). */
  flowReturn: "orbit.flow.return",
  /** In `sessionStore`: my messages waiting for the connection (the shared `outbox`), kept through a reload. */
  outbox: "orbit.outbox",
  /** In `sessionStore`: this tab is loading again as another of the browser's accounts (lib/accounts.ts, ADR 0183). */
  accountMoved: "orbit.accountMoved",
  /** When this browser's session last became another account's: the other tabs follow (lib/accounts.ts). */
  accountChanged: "orbit.accountChanged",
  /** The app icon this browser's tabs show (lib/app-icon.ts, ADR 0179); the desktop app keeps its own. */
  appIcon: "orbit.appIcon",
  /** The app's sounds on this device: "tactile", "sky", "pixel" or "off" (the default, lib/sounds.ts). */
  sounds: "orbit.sounds",
  /** In `sessionStore`, this tab's id; in `storage`, the tab the person used last (it plays sounds while hidden). */
  soundTab: "orbit.sounds.tab",
  /** The speed voice messages play at in this browser: "1" (default), "1.5" or "2" (lib/voice-speed.ts). */
  voiceSpeed: "orbit.voice.speed",
  /** How many times our notifications ask showed by itself in this browser (`usePushAsk`, ADR 0071). */
  pushOffers: "orbit.push.offers",
  /** In `sessionStore`: when the boot last reloaded because the app's files didn't load (index.html keeps a copy). */
  bootRetry: "orbit.bootRetry",
  /** In `sessionStore`: when the app last reloaded into a new version (`reloadForNewVersion`). */
  versionReload: "orbit.versionReload",
  /**
   * Prefix (`.<invitation token>`, in `sessionStore`): the request this tab made through an invitation link, its key,
   * name and email as JSON, so a reload keeps waiting for the answer (ADR 0090).
   */
  joinAsked: "orbit.join.asked",
  /** Prefix (`.<user id>.<org id>`): "1" once a newcomer closed their welcome in #general (ADR 0090). */
  arrivalClosed: "orbit.arrival.closed",
  /**
   * Prefix (`.<user id>.<org id>`): "1" once the welcome wizard was on screen there (ADR 0160, addendum of
   * 2026-11-26), so it opens once per person and workspace in this browser, whatever the address asks again.
   */
  welcomeSeen: "orbit.welcome.seen",
  /** Prefix (`.<user id>.<org id>`): the crew already greeted this person here, on their first visit (ADR 0280). */
  firstArrival: "orbit.arrival.first",
  /** Focus mode on this device: "on", or nothing (`lib/focus-mode.ts`, ADR 0280 addendum). */
  focusMode: "orbit.focus",
  /** The workspace's new look on this device: "v2", or nothing (`lib/shell-look.ts`, ADR 0311). */
  shellLook: "orbit.shell",
  shellPalette: "orbit.shell.palette",
  /** Prefix (`.<user id>`): that person's agent art on this device (`space` by default, or `dots`). */
  orbiStyle: "orbit.orbi.style",
  /** Prefix (`.<user id>.<org id>`): that person's recent searches there, newest first (JSON array, ADR 0123). */
  searchRecent: "orbit.search.recent",
  /**
   * Prefix (`.<user id>`): what that person typed in each conversation and didn't send (JSON by conversation,
   * `@cyryx-orbit/client/lib/composer-drafts`), forgotten on sign-out.
   */
  composerDrafts: "orbit.drafts",
} as const;

/** Who has seen the microphone's first-press dialog where voice doesn't become text yet (`useVoiceSetup`), by user id. */
export const voiceSetupSeen = seenList(
  () => storage.get(STORAGE_KEYS.voiceSetupSeen),
  (value) => storage.set(STORAGE_KEYS.voiceSetupSeen, value),
);
