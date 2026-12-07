import { BACKGROUND_LIMIT_MS, SpeechError, type SpeechOptions } from "./kinds";

/** How often a job running at the provider is asked about. */
const POLL_EVERY_MS = 700;
/** How much of a failed answer's body is kept in the error. */
const DETAIL_MAX = 200;

const pause = (ms: number) => new Promise<void>((wake) => setTimeout(wake, ms));

/** A failed answer as an error that says whether another try can work. It never carries the key. */
export async function failureOf(res: Response, provider: string): Promise<SpeechError> {
  const body = await res.text().catch(() => "");
  const message = `${provider} answered ${res.status}: ${body.slice(0, DETAIL_MAX)}`;
  const { status } = res;
  if (status === 401 || status === 403) return new SpeechError("auth", message);
  if (status === 402 || status === 429 || status >= 500) return new SpeechError("busy", message);
  return new SpeechError("refused", message);
}

/** Waits for a job the provider runs in the background: `check` is null until it is done. */
export async function waitForJob<T>(check: () => Promise<T | null>, options: SpeechOptions): Promise<T> {
  const sleep = options.sleep ?? pause;
  const giveUpAt = Date.now() + (options.timeoutMs ?? BACKGROUND_LIMIT_MS);
  for (;;) {
    const result = await check();
    if (result !== null) return result;
    if (Date.now() > giveUpAt) throw new SpeechError("busy", "the provider took too long");
    await sleep(POLL_EVERY_MS);
  }
}
