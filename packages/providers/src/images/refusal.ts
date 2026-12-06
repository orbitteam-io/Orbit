import { ProviderError } from "../types";

/** What a provider refusing a prompt (its safety rules) says: the canvas shows it as refused, not as failed. */
export const IMAGE_BLOCKED_WORDS = "the provider refused to make this image";

/** A refusal of the prompt itself, with the provider's own words, made short, when it gave any. */
export function imageBlockedError(said?: string): ProviderError {
  const words = said ? said.replace(/\s+/g, " ").trim().slice(0, 300) : undefined;
  return new ProviderError(`${IMAGE_BLOCKED_WORDS}${said ? `: ${said}` : ""}`, false, 400, undefined, words);
}

/** Whether a failure is a refused prompt (`imageBlockedError`), also after the gateway masked its words. */
export const isImageBlocked = (error: unknown) =>
  error instanceof ProviderError && error.message.startsWith(IMAGE_BLOCKED_WORDS);
