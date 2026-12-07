/** What a wall in front of a page says, rather than its content: a captcha, a bot check, a sign-in gate. */
const WALL =
  /captcha|unusual traffic|not a robot|are you a robot|verify you are human|access denied|enable javascript and cookies|anomaly-modal|\/sorry\/index/i;

/** Whether a page is such a wall, by what its first 5,000 characters say. */
export const blockedPage = (text: string) => WALL.test(text.slice(0, 5000));
