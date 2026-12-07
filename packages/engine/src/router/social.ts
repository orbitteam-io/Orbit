import { normalizeReaction } from "../context/feedback";
import { hasQuestionMark } from "../format";

/** The only reactions a step may pick for a social message (`RoutingResult.social`), with when each one fits. */
export const SOCIAL_REACTIONS: Record<string, string> = {
  "🌙": "Says good night, or that they are off to sleep.",
  "☀️": "Says good morning.",
  "👋": "Says hi, good afternoon, or bye.",
  "🎉": "Congratulates or celebrates.",
  "🙏": "Thanks.",
  "❤️": "Shows affection.",
  "👍": "An ok, an acknowledgement, or cheers.",
};

/** An emoji without spaces around it nor its variation selector. */
export const bareEmoji = (emoji: string) => emoji.trim().replace(/\uFE0F/g, "");

/** The `SOCIAL_REACTIONS` emoji meant, written with or without its variation selector ("❤" is "❤️"), else null. */
export const socialChoice = (emoji: string) =>
  Object.keys(SOCIAL_REACTIONS).find((e) => bareEmoji(e) === bareEmoji(emoji)) ?? null;

/**
 * The social reactions as a reaction row stores them (`normalizeReaction`), with and without the selector. Made on
 * first use: this module may load before `context/feedback` has finished loading, through the router's import circle.
 */
let storedValues: string[] | undefined;
export function socialReactionValues() {
  storedValues ??= [...new Set(Object.keys(SOCIAL_REACTIONS).flatMap((e) => [normalizeReaction(e), bareEmoji(e)]))];
  return storedValues;
}

/** For each reaction, the emoji that a person sending only emoji gets it for (`socialReaction`). */
const BY_EMOJI: [reaction: string, emoji: Set<string>][] = (
  [
    ["❤️", "❤ 😍 🥰 💜 💙 💚 🧡 💛 🤍 🩷 😘 🫶"],
    ["🎉", "🎉 🥳 🎊 🏆"],
    ["🙏", "🙏"],
    ["🌙", "🌙 😴 💤"],
    ["☀️", "☀ 🌞 🌅"],
    ["👋", "👋"],
    ["+1", "👍 👌 🙌 💪 👏 ✅ 🆗"],
  ] as const
).map(([reaction, list]) => [reaction, new Set(list.split(" "))]);

/**
 * The reaction for a social message no step chose one for (`RoutingResult.social`), read from emoji alone: a message
 * of nothing but emoji gets the reaction of its first one listed (🙏, ❤️, 🎉, 🌙, ☀️, 👋, 👍). Words in any language
 * are the router model's to read, so without its choice they get none: "thanks", "ありがとう" and "danke" alike.
 */
export function socialReaction(text: string): string | null {
  const bare = text.replace(/<3/g, "❤").replace(/[\uFE0F\u200D]|\p{Emoji_Modifier}/gu, "");
  const words = bare.replace(/\p{Extended_Pictographic}/gu, "");
  if (hasQuestionMark(bare) || /[\p{L}\p{N}]/u.test(words)) return null;
  for (const emoji of bare.match(/\p{Extended_Pictographic}/gu) ?? []) {
    const listed = BY_EMOJI.find(([, set]) => set.has(emoji));
    if (listed) return listed[0];
  }
  return null;
}
