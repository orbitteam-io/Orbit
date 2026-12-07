/** Before every model call: the agent's month is spent. */
export class BudgetExceededError extends Error {
  constructor(
    public readonly agentId: string,
    public readonly spentNanoUsd: number,
    public readonly budgetNanoUsd: number,
    /** True when spending is still under the budget and only calls in flight hold the rest: room comes back soon. */
    public readonly byReservations = false,
  ) {
    super("This agent has used its monthly budget");
    this.name = "BudgetExceededError";
  }
}

/** Before every call made for a person: their monthly AI limit is reached (ADR 0141). */
export class PersonLimitError extends Error {
  constructor(
    public readonly personId: string,
    public readonly spentNanoUsd: number,
    public readonly limitNanoUsd: number,
  ) {
    super("This person has used their monthly AI limit");
    this.name = "PersonLimitError";
  }
}

/** The agent has no provider key it can use: none set, one revoked, or no platform key on this server. */
export class MissingCredentialError extends Error {
  /** The outbox reads it: no retry brings a key, so the job fails at once. */
  readonly retryable = false;

  constructor(message = "This agent has no usable provider credential") {
    super(message);
    this.name = "MissingCredentialError";
  }
}

/**
 * A saved provider key this server can't unseal (`SealedValueError`), nearly always because it was saved under a
 * different ORBIT_SECRET. Kept as the run's error, which `runErrorDetail` recognizes.
 */
export const UNREADABLE_KEY =
  "This server can't open the saved API key, usually because ORBIT_SECRET changed after the key was saved. Paste the key again in the workspace's AI keys.";

/**
 * A switch on the agent's computer is off for this tool (`tool` is a key of its tools, `commands` among them). The
 * gateway keeps the switch on the call's result (`data.toolOff`) and the reply on `meta.toolOff`, so the chat offers
 * turning it on right under the agent's words.
 */
export class ToolOffError extends Error {
  constructor(
    message: string,
    readonly toolOff: { machineId: string; tool: string },
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "ToolOffError";
  }
}
