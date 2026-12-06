/** The anonymous usage statistics question and how its answer is kept in .env. */
import type { OnOff } from "./basics";
import { envFlag } from "./env-file";

/** Worded like the switch in the web app (Settings → General) so the question reads the same everywhere. */
export const TELEMETRY_TEXT = [
  "Send anonymous usage statistics to Orbit: counts such as people, agents,",
  "machine sizes, AI tokens used, how much data the agents' browsers send and receive,",
  "and how fast the apps open and run. Never messages, files, names or sites.",
];

/** What .env already says about it, if anything. */
export function telemetryOf(content: string | null): OnOff | null {
  switch (envFlag(content, "TELEMETRY")) {
    case true:
      return "on";
    case false:
      return "off";
    default:
      return null;
  }
}

/**
 * Settles the answer. Priority: the flag, then .env, then what the person said (on unless they declined). `ask` is
 * true only when neither a flag nor .env decided it, so an interactive run should put the question. Whatever wins
 * is written to .env, which makes the next run silent.
 */
export function decideTelemetry(p: { flag?: OnOff; content: string | null; answer?: boolean }) {
  const saved = telemetryOf(p.content);
  const fallback: OnOff = p.answer === false ? "off" : "on";
  const value: OnOff = p.flag ?? saved ?? fallback;
  const kept = value === saved;
  return { ask: p.flag === undefined && saved === null, value, kept, entries: kept ? {} : { TELEMETRY: value } };
}
