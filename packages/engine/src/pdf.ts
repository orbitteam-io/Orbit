/**
 * Markdown to PDF in our own code, no browser and no library: the blocks (`pdf/markdown.ts`), runs and line breaking
 * (`lines.ts`), the fonts of one document (`faces.ts`, `standard.ts`, the brand files in `../brand-fonts.ts`), the
 * pages (`page.ts`), the file (`file.ts`) and the drawing of each block (`render.ts`).
 */
export { brandFontFiles, brandFonts } from "./brand-fonts";
export { embedFont } from "./pdf/file";
export { type MarkdownBlock, parseMarkdown } from "./pdf/markdown";
export { markdownToPdf } from "./pdf/render";
export { escapePdfString, HELVETICA, HELVETICA_BOLD } from "./pdf/standard";
