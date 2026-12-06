import { type ContentBlock, isPdfImage, type ModelMessage, type ToolImage } from "./blocks";

/**
 * Whether `withoutImages` drops a file with nothing read in its place: a picture, unless the connection reads
 * pictures, or a PDF with no text read out of it (a scan).
 */
export const lostWithoutImages =
  (pictures = false) =>
  (image: ToolImage) =>
    isPdfImage(image) ? !image.text : !pictures;

type ToolResult = Extract<ContentBlock, { type: "tool_result" }>;

/** The note in place of a PDF that came with text: the text follows it. */
function pdfAsText(image: ToolImage, ai: string, reads: string): string {
  const name = image.name ? ` ${image.name}` : "";
  return `[The PDF${name} is not shown to you as pages: ${ai} ${reads}, so its text, read out of it, follows; its pictures, scanned pages and layout aren't in it. If the answer hangs on those, tell the person exactly that, and that an AI that reads PDFs (Claude, GPT or Gemini), picked in this agent's settings, would see them.]`;
}

/** The note for files dropped with nothing in their place, so the agent tells the person the real cause. */
function droppedNote(lost: ToolImage[], ai: string, reads: string): string | undefined {
  const pdf = lost.some(isPdfImage);
  const picture = lost.some((image) => !isPdfImage(image));
  if (!pdf && !picture) return undefined;
  const what = pdf && picture ? "picture and the PDF" : pdf ? "PDF" : "picture";
  const scan = pdf ? " No text could be read out of the PDF either (a scan has none)." : "";
  const kinds = pdf ? "pictures and PDFs" : "pictures";
  return `[The ${what} is not shown to you: ${ai} ${reads}.${scan} Tell the person exactly that, and that an AI that reads ${kinds} (Claude, GPT or Gemini), picked in this agent's settings, would see it. Never say the file came empty.]`;
}

/** One tool result with its files left out, as `withoutImages` does it. */
function resultWithout(block: ToolResult, model: string | undefined, pictures: boolean): ToolResult {
  const { images = [], ...rest } = block;
  const kept = pictures ? images.filter((image) => !isPdfImage(image)) : [];
  if (kept.length === images.length) return block;
  const ai = model ? `this agent's AI (${model})` : "this agent's AI";
  const reads = pictures
    ? "reads pictures through this connection, not PDFs"
    : "reads text only through this connection";
  const lines = [block.content];
  for (const image of images) {
    if (isPdfImage(image) && image.text) lines.push(pdfAsText(image, ai, reads), image.text);
  }
  const note = droppedNote(images.filter(lostWithoutImages(pictures)), ai, reads);
  if (note) lines.push(note);
  return { ...rest, ...(kept.length > 0 ? { images: kept } : {}), content: lines.join("\n") };
}

/**
 * The messages with tool results' pictures and PDFs left out, for connections that take text only (another
 * company's Anthropic-compatible API, OpenRouter), where one file would fail the whole request. A PDF with text of its
 * own goes as that text; for the rest a note names the AI (`model`) and the way out. `pictures`: the connection reads
 * pictures but no PDFs, so only the PDFs are left out.
 */
export function withoutImages(messages: ModelMessage[], model?: string, pictures = false): ModelMessage[] {
  return messages.map((message) => {
    if (typeof message.content === "string") return message;
    const content = message.content.map((block) =>
      block.type === "tool_result" && block.images?.length ? resultWithout(block, model, pictures) : block,
    );
    return { ...message, content };
  });
}
