import type { ModelMessage } from "@cyryx-orbit/providers";

/**
 * The pictures' base64 one request carries, the newest kept first: under the smallest request an API takes
 * (Gemini's 20 MB), so a run that read several large pictures still goes out.
 */
export const IMAGES_PER_REQUEST_CHARS = 15_000_000;
/** The pictures one request carries, the newest kept first: Anthropic takes 100 at most (`review_media` gives up to 40 a call). */
export const IMAGES_PER_REQUEST = 90;

const IMAGE_REMOVED = "\n[Image removed to save space. Read the file again if you need it.]";

/**
 * The messages with older results' pictures dropped, a note saying so, once past `maxChars` of base64 or `maxImages`
 * pictures counted from the newest; the same array when none goes.
 */
export function dropOldImages(
  messages: ModelMessage[],
  maxChars = IMAGES_PER_REQUEST_CHARS,
  maxImages = IMAGES_PER_REQUEST,
): ModelMessage[] {
  let chars = 0;
  let pictures = 0;
  let copy: ModelMessage[] | null = null;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index] as ModelMessage;
    if (typeof message.content === "string") continue;
    let dropped = false;
    const content = message.content.map((block) => {
      if (block.type !== "tool_result" || !block.images?.length) return block;
      chars += block.images.reduce((sum, image) => sum + image.data.length, 0);
      pictures += block.images.length;
      if (chars <= maxChars && pictures <= maxImages) return block;
      dropped = true;
      const { images: _images, ...rest } = block;
      return { ...rest, content: `${block.content}${IMAGE_REMOVED}` };
    });
    if (!dropped) continue;
    copy ??= [...messages];
    copy[index] = { ...message, content };
  }
  return copy ?? messages;
}
