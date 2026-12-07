import { parseMarkdown } from "../pdf";
import { zip } from "../zip";
import { blockXml, runsXml } from "./blocks";
import { CONTENT_TYPES, DOCX_STYLES, docxCore, ROOT_RELS } from "./parts";
import { escapeAttribute, numberingXml, paragraphXml, RELATIONSHIPS_NS, WORD_NS } from "./xml";

const RELATIONSHIP = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
/** A4 with 2 cm margins. */
const SECTION =
  '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr>';

function documentRels(links: string[]) {
  let linkRels = "";
  links.forEach((address, index) => {
    linkRels += `<Relationship Id="rLink${index + 1}" Type="${RELATIONSHIP}/hyperlink" Target="${escapeAttribute(address)}" TargetMode="External"/>`;
  });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rStyles" Type="${RELATIONSHIP}/styles" Target="styles.xml"/><Relationship Id="rNumbering" Type="${RELATIONSHIP}/numbering" Target="numbering.xml"/>${linkRels}</Relationships>`;
}

/**
 * Markdown as a Word file (.docx): a small package (document, styles, numbering, links) zipped with deflate. Headings,
 * text with bold, italic, `code` and links, bullet and numbered lists, quotes, code blocks, tables and rules. Text names
 * our brand fonts (Geist, Geist Mono for code); Word uses its own where they aren't installed.
 */
export function markdownToDocx(markdown: string, options: { title?: string } = {}): Uint8Array {
  const links: string[] = [];
  let body = options.title ? paragraphXml(runsXml(options.title, links), { style: "Title" }) : "";
  let lists = 0;
  const nextList = () => ++lists;
  for (const block of parseMarkdown(markdown)) body += blockXml(block, links, nextList).join("");
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${WORD_NS}" xmlns:r="${RELATIONSHIPS_NS}"><w:body>${body}${SECTION}</w:body></w:document>`;
  return zip([
    ["[Content_Types].xml", CONTENT_TYPES],
    ["_rels/.rels", ROOT_RELS],
    ["docProps/core.xml", docxCore(options.title ?? "Documento")],
    ["word/document.xml", document],
    ["word/_rels/document.xml.rels", documentRels(links)],
    ["word/styles.xml", DOCX_STYLES],
    ["word/numbering.xml", numberingXml(lists)],
  ]);
}
