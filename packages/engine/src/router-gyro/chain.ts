import { GyroOffError } from "../gyro-key";
import { RouterChainEnd, RouterSkip, type RouterStrategy } from "../router";

type StepOutcome = "decided" | "skipped" | "failed";

/**
 * The router's chain (ADR 0074): its steps in order, until one decides. A step that can't read this message
 * (`RouterSkip`, or Gyro with no key) passes and leaves no trace; one that fails (an error, a timeout, an answer that
 * isn't JSON) is noted, as in `gyro: TypeSafe answered 529`, and the next one runs. When none decides,
 * `RouterChainEnd` carries what failed and the rules decide. Each step's time goes to `onTiming` (`router_step_ms`,
 * with the step and how it ended). The chain is named after its first step that is on, so nothing names Gyro while
 * it has no key.
 */
export function routeChain(
  steps: RouterStrategy[],
  options: { onTiming?(name: string, ms: number, attrs: Record<string, unknown>): void } = {},
): RouterStrategy {
  return {
    get name() {
      return steps.find((step) => step.on?.() ?? true)?.name ?? "none";
    },
    async decide(input) {
      const failures: string[] = [];
      for (const step of steps) {
        const started = Date.now();
        const timed = (outcome: StepOutcome) =>
          options.onTiming?.("router_step_ms", Date.now() - started, { step: step.name, outcome });
        try {
          const result = await step.decide(input);
          timed("decided");
          return { ...result, strategy: result.strategy ?? step.name, ...(failures.length > 0 ? { failures } : {}) };
        } catch (error) {
          // A timing hook or a step's empty answer that throws counts as that step failing, like its own error.
          const passes = error instanceof RouterSkip || error instanceof GyroOffError;
          timed(passes ? "skipped" : "failed");
          if (!passes) failures.push(`${step.name}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      throw new RouterChainEnd(failures);
    },
  };
}
