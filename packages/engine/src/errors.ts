/**
 * The engine's errors: refusals the HTTP layer maps to a status (`errors/refusals.ts`), limits and switches
 * (`errors/limits.ts`), reading a driver's error under its wrappers (`errors/causes.ts`), and telling the app's own
 * failures apart (`errors/unexpected.ts`).
 */
export { codedErrorMessage, dataExceptionMessage, errorNumber, isUniqueViolation } from "./errors/causes";
export {
  BudgetExceededError,
  MissingCredentialError,
  PersonLimitError,
  ToolOffError,
  UNREADABLE_KEY,
} from "./errors/limits";
export {
  ConflictError,
  type ErrorParams,
  ForbiddenError,
  MisconfiguredError,
  NotFoundError,
  TooManyError,
  UnauthorizedError,
  ValidationError,
} from "./errors/refusals";
export { isUnexpectedError } from "./errors/unexpected";
