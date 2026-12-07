import { wholeIn } from "../format";

/** How deep a cause chain is read: Drizzle wraps the driver's error, and a caller may wrap that. */
const DEPTH = 4;

/** The first link of `error`'s cause chain that `test` accepts, or null. */
function findCause(error: unknown, test: (link: { code?: unknown }) => boolean): { code?: unknown } | null {
  let link = error as { code?: unknown; cause?: unknown } | null | undefined;
  for (let depth = 0; depth < DEPTH && link; depth++) {
    if (test(link)) return link;
    link = link.cause as typeof link;
  }
  return null;
}

/** Whether a unique constraint refused the write, from postgres.js or PGlite, under any wrapper. */
export const isUniqueViolation = (error: unknown): boolean =>
  findCause(error, (link) => link.code === "23505") !== null;

/** The driver's error under the wrappers: the first link whose `code` is a string. */
const coded = (error: unknown) =>
  findCause(error, (link) => typeof link.code === "string") as { code: string; message?: string } | null;

/**
 * A value the database refuses (SQLSTATE class 22) fails the same on every try: its Postgres message, or null for
 * any other error.
 */
export function dataExceptionMessage(error: unknown): string | null {
  const found = coded(error);
  if (!found?.code.startsWith("22")) return null;
  return found.message || found.code;
}

/**
 * The coded error's own message (the driver's or a domain error's), never Drizzle's "Failed query: … params: …"
 * around it; null when no link has a code.
 */
export const codedErrorMessage = (error: unknown): string | null => {
  const found = coded(error);
  return found ? found.message || found.code : null;
};

/**
 * A whole number the error carries under `name` (an HTTP status, a JSON-RPC code) when it lies in `min`..`max`, else
 * null: how something failed, told without its words.
 */
export const errorNumber = (error: unknown, name: "status" | "code", min: number, max: number) =>
  wholeIn((error as Record<string, unknown> | null)?.[name], min, max);
