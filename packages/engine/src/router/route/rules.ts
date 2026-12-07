/**
 * The numbers and markers `routeMessage` decides with (ADR 0074, 0093, 0095, 0112, 0137). Each one is also read by
 * tests and receipts through `router.ts`.
 */

/**
 * The conversation the router reads before a message: the newest `messages` of the channel (or of the thread) from
 * the last `maxAgeMs`, each cut to `charsPerMessage`, the oldest left out past `chars` in all, plus the message a
 * reply sits under. About 1,500 tokens at most: under US$ 0.0002 a decision on Gyro or Claude Haiku 5.5.
 */
export const ROUTER_SLICE = { messages: 12, maxAgeMs: 30 * 60_000, charsPerMessage: 500, chars: 4000 };

/**
 * Messages of one person this close together are one thing said in parts ("boa tarde walter", "como esta hoje") and
 * are read together (`RouterDeps.quietMs`). Nothing ever waits for it.
 */
export const ROUTER_QUIET_MS = 2500;

/** A follow-up goes to an agent other than the one just spoken to only when the router is this much surer of it. */
export const NAMED_OVER_CONTINUITY = 0.3;

/**
 * From this tie-break confidence (`RoutingResult.best`) a message fits that agent better, and the agent the person
 * last talked to doesn't keep it. Gyro's Choice moves the scores by 0.1 at most, so they rarely show it: Gyro gave
 * Tycho 0.83 for a routine either agent could make ("me de bom dia todo dia ás 8:30 da manha", 2026-10-31, where the
 * person expected Alya), and its only picks above 0.9 in that workspace that fortnight were clear in the scores too.
 */
export const CLEAR_CHOICE = 0.9;

/** An agent's message brings in one more agent only when it clearly should (ADR 0034). */
export const AGENT_CHIME_IN_SCORE = 0.75;

/** What a decision's `reason` starts with when the router kept the person with the agent they talk to. */
export const FOLLOW_UP = "follow-up";

/** Nobody got the message for no reason another marker gives, and its need-any-agent score is under the gate. */
export const UNDER_NEED_GATE = "under need gate";

/** Nobody got the message: the default pick it would have had was past the hour's cap (`DEFAULT_PICKS_PER_HOUR`). */
export const DEFAULT_CAP = "default cap";

/** A default pick's `strategy` (R5). Decisions made before ADR 0137 may also say `rule:coordinator`. */
export const DEFAULT_STRATEGY = "rule:default";

/** The pick for a person alone with two or more agents that nobody took (ADR 0137 §5). It shares the default's cap. */
export const ALONE_STRATEGY = "rule:alone";

/**
 * The meta keys of an agent's line that the server wrote rather than the agent said: approval and action cards,
 * question and secret cards, coded lines, notices, a work's status and closing report, a stopped or cut run. Another
 * agent chiming in on one of these only adds noise (ADR 0034).
 */
export const SYSTEM_LINE_META = [
  "approvalId",
  "actionCard",
  "questionId",
  "secretRequestId",
  "bodyCode",
  "notice",
  "noAi",
  "sayNow",
  "workUpdate",
  "workEnd",
  "brainUnavailable",
  "brainInterrupted",
  "canceled",
  "interrupted",
] as const;

/** Social reactions that answer someone (thanks, an ok, affection) and never the room. */
export const ANSWERS_SOMEONE: ReadonlySet<string> = new Set(["+1", "🙏", "❤️", "❤"]);
/** Hello, good morning, good night: said to the room they get no reaction, only when they speak to an agent. */
export const GREETING_MARKS: ReadonlySet<string> = new Set(["👋", "☀", "🌙"]);
/** Thanks, an ok, a congratulation to one agent: these say something, so the quiet window never holds them back. */
export const ALWAYS_WORTH_IT: ReadonlySet<string> = new Set(["🙏", "+1", "🎉"]);

/** One agent's social reaction per person and conversation in this long at most (an agent's own `react` aside). */
export const SOCIAL_REACTION_WINDOW_MS = 12 * 3600_000;

/** From this need-any-agent score, a person's message the policy gave nobody is for the agents (R5). */
export const DEFAULT_NEED = 0.25;

/** The most words a thanks, an ok or a sign-off takes ("ありがとうございます" counts five). */
export const ACK_MAX_WORDS = 5;

/** Under this need-any-agent score the step heard that no agent is needed: a rule's follow-up then picks nobody. */
export const NO_AGENT_NEED = 0.1;

/** How long an agent's question to a person (`@person …?`) takes that person's next message as its answer. */
export const ASKED_REPLY_WINDOW_MS = 2 * 3600_000;

/** Another person's message this recent, right before, means people are talking among themselves (R5). */
export const PEOPLE_WINDOW_MS = 5 * 60_000;

/** Default picks (R5 and the alone rule) a channel may make in a rolling hour: a runaway such as a bot stops here. */
export const DEFAULT_PICKS_PER_HOUR = 6;
