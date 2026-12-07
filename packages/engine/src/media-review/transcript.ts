import { firstWords, type SpeechEngine } from "@cyryx-orbit/adapters";
import { clockOf } from "../format";
import { isSilent } from "./timeline";

/** Stretches transcribed at the same time. */
const AT_ONCE = 4;
const WORDS_TIMEOUT_MS = 30_000;

/**
 * One line a stretch, `[0:20–0:41] words`, in the stretches' order. A stretch that is silent, can't be cut out or
 * fails says so on its line instead.
 */
export async function transcriptLines(
  engines: SpeechEngine[],
  stretches: [number, number][],
  silences: [number, number][],
  audioOf: (i: number) => Promise<Uint8Array | null>,
  orgId: string,
): Promise<string[]> {
  const lines = stretches.map(() => "");
  // Each worker takes the next stretch in turn. The body stays in the loop (no helper call to await), so the sounds
  // and engines are asked in the same order as always.
  let next = 0;
  const worker = async () => {
    while (next < stretches.length) {
      const i = next++;
      const stretch = stretches[i] as [number, number];
      const at = `[${clockOf(stretch[0])}–${clockOf(stretch[1])}]`;
      const say = (words: string) => {
        lines[i] = `${at} ${words}`;
      };
      if (isSilent(stretch, silences)) {
        say("(silence)");
        continue;
      }
      try {
        const audio = await audioOf(i);
        if (!audio) {
          say("(its sound couldn't be cut out)");
          continue;
        }
        const durationMs = Math.round((stretch[1] - stretch[0]) * 1000);
        const input = { audio, contentType: "audio/mp4", language: null, terms: [], orgId, durationMs };
        const words = await firstWords(engines, input, WORDS_TIMEOUT_MS);
        say(words === null ? "(the speech service refused it)" : words.text || "(no words made out)");
      } catch (error) {
        say(`(couldn't be transcribed: ${error instanceof Error ? error.message : String(error)})`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, stretches.length) }, worker));
  return lines;
}
