/** How credentials are named, in text and in records. */

/** The end of a credential's name where a shell or a header writes it (`PASSWORD=`, `x-api-key:`). */
export const CREDENTIAL_WORD = "password|passwd|secret|token|api[_-]?key";

/** What goes before `token` in a page cursor's name (`next_page_token`, `$skiptoken`, `StartingToken`). */
const CURSOR_WORDS = [
  "page",
  "next",
  "prev(?:ious)?",
  "continuation",
  "cursor",
  "sync",
  "pagination",
  "paging",
  "skip",
  "delta",
  "resume",
  "starting",
  "scroll",
  "after",
  "before",
  "offset",
].join("|");

/**
 * The end of a field's name when its value is a credential: the words above, and words that are prose anywhere
 * but in a field's name (`Authorization`, `Set-Cookie`). Never a plural, which names a count (`max_tokens`), and
 * never a page cursor. The cursor is checked behind a `token` already found, not at every place of the text.
 */
export const CREDENTIAL_FIELD = `(?:${[
  "pass(?:word|wd|phrase)",
  "secret(?:[_-]?(?:access[_-]?)?key)?",
  `token(?<!(?:${CURSOR_WORDS})[_-]?token)`,
  "api[_-]?key",
  "private[_-]?key",
  "authorization",
  "cookie",
].join("|")})`;

/** A whole field name that ends as a credential's. */
export const NAMES_A_CREDENTIAL = new RegExp(`${CREDENTIAL_FIELD}$`, "i");
