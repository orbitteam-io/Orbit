/**
 * What the app refuses on purpose, each with the status the HTTP layer gives it (`apps/server/src/http/errors.ts`).
 * `code` is stable and `params` fill it in the apps (`t(code, params)`); `message` is the English the apps fall back to.
 */
export type ErrorParams = Record<string, string | number | boolean | string[] | null>;

/** 403: the caller may not do this. */
export class ForbiddenError extends Error {
  constructor(
    message = "You don't have permission to do this",
    readonly code: string = "forbidden",
    readonly params?: ErrorParams,
  ) {
    super(message);
    this.name = "ForbiddenError";
  }
}

/** 401: the account a cached session cookie names is gone. */
export class UnauthorizedError extends Error {
  constructor(
    message = "Sign in to continue",
    readonly code: string = "unauthorized",
  ) {
    super(message);
    this.name = "UnauthorizedError";
  }
}

/** 404. */
export class NotFoundError extends Error {
  constructor(
    message = "Not found",
    readonly code: string = "not_found",
    readonly params?: ErrorParams,
  ) {
    super(message);
    this.name = "NotFoundError";
  }
}

/** 409, with a code such as `version_conflict` or `slug_taken`. */
export class ConflictError extends Error {
  constructor(
    message: string,
    readonly code: string = "conflict",
    readonly params?: ErrorParams,
  ) {
    super(message);
    this.name = "ConflictError";
  }
}

/** 400: what was sent can't be used. */
export class ValidationError extends Error {
  constructor(
    message: string,
    readonly code: string = "invalid_request",
    readonly params?: ErrorParams,
  ) {
    super(message);
    this.name = "ValidationError";
  }
}

/** 429: enough of this for now. */
export class TooManyError extends Error {
  constructor(
    message: string,
    readonly code: string = "rate_limited",
    readonly params?: ErrorParams,
  ) {
    super(message);
    this.name = "TooManyError";
  }
}

/**
 * The server's own setup is wrong (say, a provider refused its OAuth app's client id or secret): only whoever runs
 * it can fix that, so retrying is pointless. Reported as a failure rather than a quiet refusal, the apps saying why
 * by its code.
 */
export class MisconfiguredError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly params?: ErrorParams,
  ) {
    super(message);
    this.name = "MisconfiguredError";
  }
}
