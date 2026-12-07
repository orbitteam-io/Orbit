/**
 * Markdown to Word (.docx), in `docx/*`: the fixed parts (`parts.ts`), runs and paragraphs (`xml.ts`), inline marks
 * (`inline.ts`), blocks (`blocks.ts`) and the package (`write.ts`).
 */
export { DOCX_STYLES, docxCore } from "./docx/parts";
export { markdownToDocx } from "./docx/write";
