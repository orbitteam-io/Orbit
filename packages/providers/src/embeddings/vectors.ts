import { ProviderError } from "../types";
import { EMBEDDING_DIMENSIONS } from "./catalog";

type Entry = { embedding: number[]; index: number };

/**
 * The vectors of an answer in the order of the texts sent. Each text must have exactly one: sorting alone could
 * quietly attach a vector to the wrong text, so a wrong count or a missing, repeated or odd index fails the call.
 */
export function inTextOrder(data: unknown, count: number): Entry[] {
  const received = Array.isArray(data) ? data.length : 0;
  if (!Array.isArray(data) || received !== count) {
    throw new ProviderError(`the embeddings server returned ${received} vectors for ${count} texts`, false);
  }
  const indexOf = (entry: Entry | null | undefined) => entry?.index ?? -1;
  const sorted = [...(data as Entry[])].sort((a, b) => indexOf(a) - indexOf(b));
  const sound = sorted.every((entry, position) => entry?.index === position);
  if (!sound) throw new ProviderError("the embeddings server returned invalid or duplicate vector indices", false);
  return sorted;
}

/** A vector padded with zeros to `EMBEDDING_DIMENSIONS` (cosine similarities stay the same); a longer one fails. */
export function padded(vector: number[], model: string): number[] {
  if (vector.length > EMBEDDING_DIMENSIONS) {
    throw new ProviderError(
      `${model} returns ${vector.length} numbers per vector, more than the ${EMBEDDING_DIMENSIONS} search keeps`,
      false,
    );
  }
  return vector.concat(new Array<number>(EMBEDDING_DIMENSIONS - vector.length).fill(0));
}

/** A refused request: retried later only when the server was busy or broken. */
export function refusedBy(who: string, status: number): ProviderError {
  return new ProviderError(`${who} (${status})`, status === 429 || status >= 500, status);
}
