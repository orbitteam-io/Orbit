/** Long Markdown in parts that each fit a limit, cut where a reader expects a break. */

type Fence = { open: string; close: string };
type Block = { lines: string[]; fence?: Fence };

/**
 * A fence's opening marker. Any indent: a fence in a nested list item sits deeper than CommonMark's three spaces. A
 * backtick fence's info string holds no backtick ("```x``` and more" is inline code).
 */
const FENCE_OPEN = /^\s*(`{3,}(?!.*`)|~{3,})/;

/** Whether `line` closes a fence opened with `marker`: only the marker's character, at least as many. */
function closesFence(line: string, marker: string): boolean {
  const trimmed = line.trim();
  return trimmed.length >= marker.length && trimmed === marker.charAt(0).repeat(trimmed.length);
}

/** Markdown's paragraphs and fenced code blocks, in order; a fence nobody closed runs to the end. */
function blocksOf(text: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const endParagraph = () => {
    if (paragraph.length > 0) blocks.push({ lines: paragraph });
    paragraph = [];
  };
  const lines = text.split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] as string;
    const marker = FENCE_OPEN.exec(line)?.[1];
    i++;
    if (!marker) {
      if (line.trim() === "") endParagraph();
      else paragraph.push(line);
      continue;
    }
    endParagraph();
    const body: string[] = [];
    let close = marker;
    for (; i < lines.length; i++) {
      const inside = lines[i] as string;
      if (closesFence(inside, marker)) {
        close = inside;
        i++;
        break;
      }
      body.push(inside);
    }
    blocks.push({ lines: body, fence: { open: line, close } });
  }
  endParagraph();
  return blocks;
}

/** A line longer than `room` in pieces: cut at a space in its second half, else at `room` (never inside a pair). */
function cutLine(line: string, room: number): string[] {
  const pieces: string[] = [];
  let rest = line;
  while (rest.length > room) {
    const space = rest.lastIndexOf(" ", room);
    let cut = room;
    if (space >= room / 2) cut = space;
    else if (room > 1 && /[\uD800-\uDBFF]/.test(rest.charAt(room - 1))) cut = room - 1;
    pieces.push(rest.slice(0, cut));
    // A cut at a space drops that space.
    rest = rest.slice(space === cut ? cut + 1 : cut);
  }
  pieces.push(rest);
  return pieces;
}

/** Lines joined into chunks of at most `room` characters, a line too long cut first. */
function packLines(lines: string[], room: number): string[] {
  const chunks: string[] = [];
  let chunk: string | null = null;
  for (const line of lines) {
    for (const piece of cutLine(line, room)) {
      if (chunk !== null && chunk.length + 1 + piece.length <= room) {
        chunk += `\n${piece}`;
        continue;
      }
      if (chunk !== null) chunks.push(chunk);
      chunk = piece;
    }
  }
  if (chunk !== null) chunks.push(chunk);
  return chunks;
}

/** A block as pieces of at most `max` characters: whole when it fits, else cut between its lines. */
function fitBlock(block: Block, max: number): string[] {
  const { fence, lines } = block;
  const whole = fence ? [fence.open, ...lines, fence.close].join("\n") : lines.join("\n");
  if (whole.length <= max) return [whole];
  if (!fence) return packLines(lines, max);
  const room = max - fence.open.length - fence.close.length - 2;
  // Fence lines that leave little room are cut like text: the parts must stay within `max`.
  if (room < max / 2) return packLines(whole.split("\n"), max);
  return packLines(lines, room).map((chunk) => `${fence.open}\n${chunk}\n${fence.close}`);
}

/**
 * Markdown longer than `max` as consecutive parts of at most `max` characters, cut between paragraphs, never inside a
 * fenced code block unless the block alone is longer: then between its lines, each part closing the fence and the next
 * opening it again as it was opened. A line longer than a part is cut at a space, else anywhere (never inside an
 * emoji). Text within `max` comes back whole.
 */
export function splitMarkdown(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const parts: string[] = [];
  let part = "";
  for (const block of blocksOf(text)) {
    for (const piece of fitBlock(block, max)) {
      if (part && part.length + 2 + piece.length <= max) {
        part += `\n\n${piece}`;
        continue;
      }
      if (part) parts.push(part);
      part = piece;
    }
  }
  if (part) parts.push(part);
  return parts;
}
