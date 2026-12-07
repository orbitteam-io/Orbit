/** `meta.voice` of a message (ADR 0100): all the apps need to draw and play it. */
export interface MessageVoice {
  clipId: string;
  durationMs: number;
  peaks: number[];
  /** When the recording stops playing (ISO); absent: it stays. */
  expiresAt?: string;
  /** `body` is our placeholder, not what was said: never offered as the message's words. */
  noWords?: true;
  /**
   * `noWords` for a message with typed text: apps that predate `text` hide a `noWords` body, which holds the typed text
   * too, so they show it whole in the transcript instead. Read as `noWords`.
   */
  unheard?: true;
  /** What the person typed beside the take: `body` starts with it, then a blank line, then the words. */
  text?: string;
}

/** A message's voice recording, if it is one. */
export function voiceOf(meta: Record<string, unknown> | null | undefined): MessageVoice | null {
  const stored = meta?.voice as Partial<MessageVoice> | undefined;
  if (!stored || typeof stored.clipId !== "string" || typeof stored.durationMs !== "number") return null;
  const voice: MessageVoice = {
    clipId: stored.clipId,
    durationMs: stored.durationMs,
    peaks: Array.isArray(stored.peaks) ? stored.peaks : [],
  };
  if (typeof stored.expiresAt === "string") voice.expiresAt = stored.expiresAt;
  if (stored.noWords === true || stored.unheard === true) voice.noWords = true;
  if (typeof stored.text === "string" && stored.text) voice.text = stored.text;
  return voice;
}
