/*
 * The provider-neutral model interface. Only the Model Gateway (`createModelGateway` in `@cyryx-orbit/engine`) calls
 * it: no other code talks to a model, and API keys never leave the backend.
 */

/**
 * A picture (PNG, JPEG, GIF or WebP) or a PDF (`application/pdf`) a tool returned, in base64. A PDF goes to the
 * providers that read it as a document block, and its `pages` count toward the prompt as their text would.
 */
export interface ToolImage {
  mediaType: string;
  data: string;
  /** A PDF's pages, as counted when it was read. */
  pages?: number;
  /** A PDF's file name (OpenAI asks for one). */
  name?: string;
  /** A PDF's own text, read out of it and already marked as untrusted: what a connection without PDFs gets instead. */
  text?: string;
}

type Block =
  /** `cache`: a prompt-cache breakpoint right after this text (Anthropic; the history's end before per-turn notes). */
  | { type: "text"; text: string; cache?: boolean }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  /** `images`: pictures and PDFs the tool returned, shown to the models that read them. */
  | { type: "tool_result"; toolUseId: string; content: string; isError?: boolean; images?: ToolImage[] }
  /**
   * A provider's block we don't interpret (Anthropic's `thinking` with its signature, say), kept raw: it goes back
   * to the same provider exactly as it came when the conversation goes on in a tool loop.
   */
  | { type: "opaque"; provider: string; data: Record<string, unknown> };

/** A piece of a message. What only one provider understands (thinking, fallback markers) travels as `opaque`. */
export type ContentBlock = Block & {
  /**
   * Set on the first block of a reply written while the thinking sent back was left out (Anthropic dropped or
   * refused it): the provider with this id is never sent the thinking before this message again, or the API would
   * drop or refuse the thinking written after it too.
   */
  restart?: string;
};

export interface ModelMessage {
  role: "user" | "assistant";
  content: string | ContentBlock[];
}

export const PDF_MEDIA_TYPE = "application/pdf" as const;

/** A picture's weight in prompt estimates: about a large one's tokens (≈1,600), never its base64 length. */
export const IMAGE_CHARS = 6400;
/** A PDF page's weight: its text and its picture, both of which the providers send (≈2,000 tokens). */
export const PDF_PAGE_CHARS = 8000;

export const isPdfImage = (image: ToolImage) => image.mediaType === PDF_MEDIA_TYPE;

/** One tool picture's or PDF's weight in prompt estimates. */
export function toolImageChars(image: ToolImage): number {
  return isPdfImage(image) ? Math.max(1, image.pages ?? 1) * PDF_PAGE_CHARS : IMAGE_CHARS;
}

/** Whether any tool result carries a picture or a PDF (`which`: only one that matches it). */
export function hasToolImages(messages: ModelMessage[], which: (image: ToolImage) => boolean = () => true): boolean {
  return messages.some(
    (message) =>
      typeof message.content !== "string" &&
      message.content.some((block) => block.type === "tool_result" && block.images?.some(which)),
  );
}

/** A message's text blocks, joined. */
export function textOf(content: string | ContentBlock[]): string {
  if (typeof content === "string") return content;
  let text = "";
  for (const block of content) if (block.type === "text") text += block.text;
  return text;
}
