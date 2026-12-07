/** The errors written for whoever called: refusals, limits and switches, by name. */
const WRITTEN_FOR_CALLER: ReadonlySet<string> = new Set([
  "ForbiddenError",
  "UnauthorizedError",
  "NotFoundError",
  "ConflictError",
  "ValidationError",
  "TooManyError",
  "MisconfiguredError",
  "BudgetExceededError",
  "PersonLimitError",
  "MissingCredentialError",
  "ToolOffError",
]);

/**
 * The app itself failing (a `TypeError`, a database error, a timeout, anything thrown that isn't an `Error`), as
 * opposed to an error written for the caller: one of ours, or a plain `Error` whose message a tool wrote for the model.
 */
export function isUnexpectedError(error: unknown): boolean {
  if (!(error instanceof Error)) return true;
  if (error.constructor === Error) return false;
  return !WRITTEN_FOR_CALLER.has(error.name);
}
