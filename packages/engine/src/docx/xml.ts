/** WordprocessingML's namespace and the relationships one. */
export const WORD_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
export const RELATIONSHIPS_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** Text as XML character data. */
export const escapeXml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Text as an XML attribute's value, in double quotes. */
export const escapeAttribute = (text: string) => escapeXml(text).replace(/"/g, "&quot;");

/** A run of text with its marks; `link` is the number of its hyperlink relationship. */
export interface Inline {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  link?: number;
}

const MONO = '<w:rFonts w:ascii="Geist Mono" w:hAnsi="Geist Mono" w:cs="Geist Mono"/><w:sz w:val="19"/>';

/** One run, inside its hyperlink when it has one; `extra` run properties go after its own. */
export function runXml(inline: Inline, extra = "") {
  let properties = "";
  if (inline.bold) properties += "<w:b/>";
  if (inline.italic) properties += "<w:i/>";
  if (inline.code) properties += MONO;
  if (inline.link) properties += '<w:rStyle w:val="Hyperlink"/>';
  properties += extra;
  const xml = `<w:r>${properties ? `<w:rPr>${properties}</w:rPr>` : ""}<w:t xml:space="preserve">${escapeXml(inline.text)}</w:t></w:r>`;
  return inline.link ? `<w:hyperlink r:id="rLink${inline.link}">${xml}</w:hyperlink>` : xml;
}

/** A paragraph of runs, with its style and other paragraph properties. */
export function paragraphXml(runs: string, options: { style?: string; props?: string } = {}) {
  const properties = (options.style ? `<w:pStyle w:val="${options.style}"/>` : "") + (options.props ?? "");
  return `<w:p>${properties ? `<w:pPr>${properties}</w:pPr>` : ""}${runs}</w:p>`;
}

/** The two list formats, then two numberings per list (bullets odd, numbers even), each restarting at 1. */
export function numberingXml(lists: number) {
  const format = (id: number, ordered: boolean) =>
    `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${ordered ? "decimal" : "bullet"}"/><w:lvlText w:val="${ordered ? "%1." : "•"}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>`;
  let numberings = "";
  for (let list = 1; list <= lists; list++) {
    numberings += `<w:num w:numId="${list * 2 - 1}"><w:abstractNumId w:val="0"/></w:num>`;
    numberings += `<w:num w:numId="${list * 2}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`;
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="${WORD_NS}">${format(0, false)}${format(1, true)}${numberings}</w:numbering>`;
}
