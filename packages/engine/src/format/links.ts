/**
 * A Markdown link or image: its words, its address. Every part is bounded or stops at the next `[`, so a text of
 * nothing but brackets is read once, not once per bracket: this runs in the server's own thread on text a model wrote.
 */
const MARKDOWN_LINK = /!?\[([^\][]*)\]\(([^)\s]{0,2048})\)/g;

/** Fenced or inline code: the odd pieces of a split on it. */
const CODE = /(```[\s\S]*?```|`[^`\n]+`)/;

/**
 * Text with nothing an app turns into a link, whatever grammar the app reads it by. Two things hold for what comes
 * back, anywhere in it, code included: no `](`, so nothing reads as a Markdown link, and no `://` with something
 * right after it, so nothing reads as an address. Each app pairs backticks and fences its own way, so what one shows
 * as code another shows as words: an address wrapped as code would be a link there.
 *
 * An address loses its `http://` or `https://`. Outside code a link or an image keeps its words alone (its address
 * when it has none). What this takes for code is for looks only: there a link stays as typed, its joint pulled apart.
 */
export function inertLinks(text: string): string {
  const pieces = text.split(CODE);
  const unlinked = pieces
    .map((piece, index) => {
      if (index % 2 === 1) return piece;
      return piece.replace(MARKDOWN_LINK, (_whole, words: string, address: string) => words.trim() || address);
    })
    .join("");
  return (
    unlinked
      .replace(/https?:\/\//gi, "")
      // Dropping a scheme can put one together again ("hthttps://tps://"), and other schemes stay: each is pulled
      // apart, which only adds a space and so puts nothing together.
      .replace(/:\/\/(?=\S)/g, ":// ")
      // Last: a scheme dropped between "]" and "(" makes a joint.
      .replaceAll("](", "] (")
  );
}

/** A JSON value with every string in it made inert (`inertLinks`). */
export const inertJson = <T>(value: T): T =>
  JSON.parse(JSON.stringify(value, (_key, item) => (typeof item === "string" ? inertLinks(item) : item)));
