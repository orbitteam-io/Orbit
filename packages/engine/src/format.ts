/**
 * Small helpers for text and values the whole engine shares. They live in `./format/*`: cutting, comparing and
 * listing text (`text.ts`), values that may hold anything (`values.ts`), JSON shortened to a size (`json.ts`), text
 * Postgres takes (`postgres.ts`), times (`time.ts`), file bytes and sizes (`bytes.ts`), text with no live link
 * (`links.ts`) and long Markdown in parts (`markdown-split.ts`).
 */
export { formatBytes, textOfBytes } from "./format/bytes";
export { shortenJson } from "./format/json";
export { inertJson, inertLinks } from "./format/links";
export { splitMarkdown } from "./format/markdown-split";
export { pgSafeJson, pgSafeStringify, pgSafeText } from "./format/postgres";
export {
  andList,
  cutMarked,
  cutText,
  cutTextEnd,
  decodeXmlEntities,
  editDistance,
  firstName,
  firstOf,
  hasQuestionMark,
  plainWords,
  possessive,
  tableToCsv,
  trimEdges,
  wordCount,
} from "./format/text";
export { clockOf, dailySlot, dayAndTime, fromNow, secondsBefore, utcDayMs } from "./format/time";
export {
  getOrMake,
  isJsonObject,
  numberIn,
  percentile,
  stringsOf,
  valueAtPath,
  wholeIn,
  wholeOrNull,
} from "./format/values";
