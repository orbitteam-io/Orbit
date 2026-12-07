import { pushStrings } from "../push/messages";
import { oneLine, PUSH_BODY_MAX, PUSH_TITLE_MAX, type PushLocale, type PushTextInput } from "./input";

type Strings = ReturnType<typeof pushStrings>;
type Push = { title: string; body: string };

/** What every kind's words are made of: the input, its strings, and the parts most kinds share. */
interface Parts {
  input: PushTextInput;
  locale: PushLocale;
  s: Strings;
  /** Who did it, else "an agent" or "someone". */
  actor: string;
  /** What was said, else what stands in for it (a GIF, a cut reply, the server's English words). */
  text: string;
  /** The thing's title, else its label. */
  what: string;
}

const push = (title: string, body: string): Push => ({
  title: oneLine(title, PUSH_TITLE_MAX),
  body: oneLine(body, PUSH_BODY_MAX),
});

/** A trimmed optional text, "" when there is none. */
const trimmed = (value: string | null | undefined) => value?.trim() ?? "";

function partsOf(locale: PushLocale, input: PushTextInput): Parts {
  const s = pushStrings(locale);
  const actor = input.actorName?.trim() || (input.actorType === "agent" ? s.anAgent : s.someone);
  // A GIF, a sticker or a voice message alone (ADR 0091, ADR 0100) says what it was where its words would go.
  const sentMedia = new Map([
    ["gif", s.sentGif],
    ["sticker", s.sentSticker],
    ["voice", s.sentVoice],
  ]);
  const standIns = new Map([
    ["cut", s.cutBody],
    ["moved", s.movedBody],
  ]);
  const sent = input.media ? sentMedia.get(input.media) : "";
  const stood = input.standIn ? standIns.get(input.standIn) : "";
  const serverWords = locale === "en" ? input.serverText?.trim() : "";
  const text = input.text?.trim() || sent || stood || serverWords || "";
  const what = input.title?.trim() || input.label?.trim() || "";
  return { input, locale, s, actor, text, what };
}

function approval({ input, locale, s, actor, what }: Parts): Push {
  // Asked by a routine while nobody watched: its name leads, so the person knows where it comes from.
  const routine = input.routine?.trim();
  const from = (body: string) => (routine ? `${s.approvalFromRoutine(routine)}: ${body}` : body);
  // Its title is the tool's, in English: the apps word it (`approvalTitle`), a push in another language can't.
  const asked = locale === "en" ? what : "";
  if (!input.highRisk) return push(s.approvalTitle(actor), from(asked || s.approvalBody));
  // High risk and no title to show: the warning alone.
  const warning = asked ? s.approvalHighRisk(oneLine(asked, 120)) : s.approvalHighRiskBody;
  return push(s.approvalTitle(actor), from(warning));
}

function browserHandoff({ input, s, actor, text }: Parts): Push {
  // What the agent asked for, in its words. A desktop doesn't open on the phone: its body says where it does.
  if (input.screen === "desktop") {
    const title = input.reminder ? s.desktopHandoffReminderTitle : s.desktopHandoffTitle;
    return push(title(actor), text || s.desktopHandoffBody);
  }
  const title = input.reminder ? s.browserHandoffReminderTitle : s.browserHandoffTitle;
  return push(title(actor), text || s.browserHandoffBody);
}

function widgetFailed({ input, s, text, what }: Parts): Push {
  // The agent's own words when it said why, else its coded reason in words.
  const reason = input.reason ?? "";
  const personalWhy = input.personal ? s.widgetFailedReasonsPersonal[reason] : undefined;
  const why = personalWhy || s.widgetFailedReasons[reason];
  return push(s.widgetFailedTitle(what), text || why || s.widgetFailedBody);
}

function joinRequest({ input, s }: Parts): Push {
  // The name the person typed, never their note: approving happens in the app, never from the notification.
  const who = input.title?.trim() || s.someone;
  const by = input.suggestedBy?.trim();
  const place = input.label?.trim() || "";
  // A personal workspace's name ("Personal") reads as no place: theirs is "your workspace".
  if (input.personal) {
    return push(by ? s.joinSuggestionTitlePersonal(by, who) : s.joinRequestTitlePersonal(who), s.joinRequestBody);
  }
  if (by) return push(s.joinSuggestionTitle(by, who, place), s.joinRequestBody);
  return push(s.joinRequestTitle(who, place), s.joinRequestBody);
}

function usageLimit({ input, s, actor }: Parts): Push {
  // Percentages only for the person; who decides reads the person's name (ADR 0141).
  switch (input.status) {
    case "warning":
      return push(s.usageWarningTitle(Math.round(input.percent ?? 80)), s.usageMineBody);
    case "reached_notify":
      return push(s.usageReachedMineTitle, s.usageMineBody);
    case "reached":
      return push(s.usageReachedTitle(actor), s.openBody);
    case "request":
      return push(s.usageRequestTitle(actor), s.usageRequestBody);
    case "raised":
      return push(s.usageRaisedTitle(actor), s.usageRaisedBody);
    default:
      return push(s.usageRefusedTitle(actor), s.openBody);
  }
}

/** Each kind's words. A kind not listed reads as a plain notification (`plainPush`). */
const BY_KIND = new Map<string, (parts: Parts) => Push>([
  ["approval", approval],
  ["agent_question", ({ s, actor, text }) => push(s.questionTitle(actor), text || s.questionBody)],
  ["mention", ({ s, actor, text }) => push(s.mentionTitle(actor), text || s.openBody)],
  ["dm", ({ s, actor, text }) => push(actor, text || s.openBody)],
  // What it answered, from its first words: the person asked and closed the tab.
  ["agent_reply", ({ s, actor, text }) => push(s.replyTitle(actor), text || s.openBody)],
  // Only its name: the reason it stopped may carry technical details.
  ["mission_stopped", ({ s, what }) => push(s.missionStoppedTitle, what || s.openBody)],
  ["routine_failed", ({ s, what }) => push(s.routineFailedTitle, what || s.routineFailedBody)],
  ["run_failed", ({ s, actor }) => push(s.runFailedTitle(actor), s.routineFailedBody)],
  // Its name only: the app says why, in the person's words.
  ["routine_paused", ({ s, what }) => push(s.routinePausedTitle, what || s.routinePausedBody)],
  // The right hand's name (what the workspace calls it).
  ["right_hand_paused", ({ s, actor }) => push(s.rightHandPausedTitle(actor), s.rightHandPausedBody)],
  [
    "agent_unreached",
    ({ input, s, actor, what }) =>
      push(
        s.agentUnreachedTitle(actor),
        what || (input.personal ? s.agentUnreachedBodyPersonal : s.agentUnreachedBody),
      ),
  ],
  // The computer's name (what the person calls it), else the routine's.
  [
    "routine_stalled",
    ({ s, text, what }) => push(s.routineStalledTitle, text ? s.routineStalledBody(text) : what || s.openBody),
  ],
  // The routine's name, then when it runs (the push has no time zone to say the hour in).
  [
    "routine_waiting_plan",
    ({ s, what }) => push(s.routineWaitingPlanTitle, [what, s.routineWaitingPlanBody].filter(Boolean).join(" · ")),
  ],
  // `title`: the plan's name; `label`: the agent's.
  [
    "plan_reset_unknown",
    ({ input, s, actor }) =>
      push(s.planResetUnknownTitle(input.title?.trim() || "AI"), s.planResetUnknownBody(input.label?.trim() || actor)),
  ],
  // Its name and who connected it: if nobody here expected it, it can be removed at once.
  [
    "machine_connected",
    ({ input, s, what }) =>
      push(
        input.personal ? s.machineConnectedTitlePersonal : s.machineConnectedTitle,
        [what, input.actorName?.trim()].filter(Boolean).join(" · ") || s.openBody,
      ),
  ],
  [
    "computer_ready",
    ({ input, s }) => push(input.personal ? s.computerReadyTitlePersonal : s.computerReadyTitle, s.computerReadyBody),
  ],
  ["browser_handoff", browserHandoff],
  // What it is for, in the agent's words: the value is typed in the app, sealed there, never here.
  ["secret_request", ({ s, actor, text, what }) => push(s.secretTitle(actor), text || what || s.secretBody)],
  // What the agent saw, in its words; never in the chat (ADR 0135 §6).
  ["widget_alert", ({ s, actor, text, what }) => push(s.widgetAlertTitle(actor, what), text || s.openBody)],
  ["widget_failed", widgetFailed],
  ["proposal_waiting", ({ s, actor }) => push(s.proposalWaitingTitle(actor), s.dashboardProposalBody(""))],
  // Only the board's name: publishing happens in the app, never from the notification.
  ["dashboard_proposal", ({ s, actor, what }) => push(s.dashboardProposalTitle(actor), s.dashboardProposalBody(what))],
  ["join_request", joinRequest],
  // The computer's name as it said it; letting it in happens in the app, never from the notification.
  [
    "device.join_request",
    ({ input, s }) =>
      push(s.deviceJoinRequestTitle(input.label?.trim() || s.someone, trimmed(input.title)), s.deviceJoinRequestBody),
  ],
  // The agent's name, whom it works for (`title`) and the device's name (`label`); what it does in `text`.
  [
    "device.in_use",
    ({ input, s, actor, text }) =>
      push(s.deviceInUseTitle(actor, trimmed(input.title), trimmed(input.label)), text || s.deviceInUseBody),
  ],
  [
    "device.access_request",
    ({ input, s, actor }) =>
      push(s.deviceAccessTitle(actor, trimmed(input.title), trimmed(input.label)), s.deviceAccessBody),
  ],
  [
    "device.tool_request",
    ({ input, s, actor }) => push(s.deviceToolTitle(actor, trimmed(input.label)), s.deviceToolBody),
  ],
  ["device.cli_request", ({ input, s, actor }) => push(s.deviceCliTitle(actor, trimmed(input.label)), s.deviceCliBody)],
  // The folder (`title`) and the computer (`label`): it is allowed there, never from the notification.
  [
    "device.folder_request",
    ({ input, s, actor }) =>
      push(s.deviceFolderTitle(actor, trimmed(input.title), trimmed(input.label)), s.deviceFolderBody),
  ],
  [
    "admin_ask",
    ({ input, s, actor }) => {
      const place = input.reason === "webhook" ? input.title : input.label;
      return push(s.adminAskTitle(actor, input.reason ?? "", trimmed(place)), s.openBody);
    },
  ],
  [
    "device.waiting",
    ({ input, s, actor }) =>
      push(s.deviceWaitingTitle(input.title?.trim() || actor, trimmed(input.label)), s.deviceWaitingBody),
  ],
  ["usage_limit", usageLimit],
  // The right hand's name, then its whole sentence: what is wrong and the one way out, in the person's language.
  ["team_watch", ({ s, actor, text }) => push(actor, text || s.openBody)],
  // The agent's name, then its pause line in the person's language.
  ["budget_paused", ({ s, actor, text }) => push(actor, text || s.openBody)],
]);

/** A notification no kind words on its own: who did it (or "waiting for you") and what was said. */
const plainPush = ({ input, s, actor, text, what }: Parts) =>
  push(input.waiting ? s.waitingTitle : actor, text || what || s.openBody);

/**
 * Title and body of one push, in the device's language. A reminder of everything left unread says how many things
 * wait, over the line of the one it opens.
 */
export function renderPush(locale: PushLocale, input: PushTextInput): Push {
  const parts = partsOf(locale, input);
  const one = (BY_KIND.get(input.kind) ?? plainPush)(parts);
  if (!input.still || input.still < 1) return one;
  return { title: oneLine(parts.s.teamWatchStill(input.still), PUSH_TITLE_MAX), body: one.title };
}
