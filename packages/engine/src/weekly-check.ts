/**
 * The right hand's weekly check (ADR 0137 §9): the routine a team card makes when it says "I tell you here how the
 * team's week went". Its prompt is fixed, so a routine is that check while its prompt is still one of these two: the
 * apps name it beside the right hand's own Team week card, which reports the same week, so the two read as one pair.
 */
export const WEEKLY_CHECK_PROMPT =
  "Write this week's check of the team for the person in this conversation, in their language: four numbers (runs, failed runs, approvals waiting, questions nobody answered), what worked, then one fix per problem (an agent stuck or in no channel, a budget near its limit, a request made by hand more than once), each as one of your cards. When there is nothing to say, write one short line.";

/**
 * The same in a personal workspace (ADR 0159): how the person's own agents did. An agent there may live in its DM
 * with no channel, which is no problem to fix.
 */
export const WEEKLY_CHECK_PROMPT_PERSONAL =
  "Write this week's look at how their agents did for the person in this conversation, in their language: four numbers (runs, failed runs, approvals waiting, questions nobody answered), what worked, then one fix per problem (an agent stuck, a budget near its limit, something they asked for by hand more than once), each as one of your cards. When there is nothing to say, write one short line.";

/** Whether a routine's prompt is the weekly check's, as a team card made it. */
export const isWeeklyCheck = (prompt: string) =>
  prompt === WEEKLY_CHECK_PROMPT || prompt === WEEKLY_CHECK_PROMPT_PERSONAL;
