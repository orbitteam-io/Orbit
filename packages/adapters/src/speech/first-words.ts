import { type SpeechEngine, SpeechError, type SpeechFileInput } from "./kinds";

type Heard = { engine: SpeechEngine; text: string };

/**
 * The words of audio from the first of `engines` that answers (`alone`: ms an engine works by itself before the next
 * starts beside it); null when every engine refused it, a throw when none could try.
 */
export function firstWords(engines: SpeechEngine[], input: SpeechFileInput, alone: number): Promise<Heard | null> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let launched = 0;
    let inFlight = 0;
    let anyRefused = false;
    // The last failure another try might get past: one engine busy is worth a retry even when the others refused.
    let retryable: unknown = null;
    let hedge: ReturnType<typeof setTimeout> | undefined;

    function whenNoneLeft() {
      if (inFlight > 0) return;
      settled = true;
      if (anyRefused && !retryable) resolve(null);
      else reject(retryable ?? new Error("no speech engine on this server"));
    }

    function heard(engine: SpeechEngine, { text }: { text: string }) {
      inFlight--;
      if (settled) return;
      settled = true;
      clearTimeout(hedge);
      resolve({ engine, text: text.trim() });
    }

    function failed(error: unknown) {
      inFlight--;
      if (error instanceof SpeechError && error.reason === "refused") anyRefused = true;
      else retryable = error;
      launchNext();
    }

    /** Starts the next engine, and the timer that starts the one after it if this one is slow. */
    function launchNext() {
      clearTimeout(hedge);
      if (settled) return;
      const engine = engines[launched];
      launched++;
      if (!engine) return whenNoneLeft();
      inFlight++;
      engine.file(input).then(
        (words) => heard(engine, words),
        (error: unknown) => failed(error),
      );
      if (launched < engines.length) hedge = setTimeout(launchNext, alone);
    }

    launchNext();
  });
}
