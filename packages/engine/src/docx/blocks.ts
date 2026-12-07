import type { MarkdownBlock } from "../pdf";
import { inlinesOf } from "./inline";
import { paragraphXml, runXml } from "./xml";

/** A line of inline Markdown as runs, each with `extra` run properties. */
export const runsXml = (text: string, links: string[], extra = "") =>
  inlinesOf(text, links)
    .map((inline) => runXml(inline, extra))
    .join("");

/** Word's text width on an A4 page with our margins, in twentieths of a point. */
const TEXT_WIDTH = 9638;
const RULE = '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BBBBBB"/></w:pBdr>';
const HEADER_SHADE = '<w:shd w:val="clear" w:color="auto" w:fill="EDEDED"/>';
const TABLE_SIDES = ["top", "left", "bottom", "right", "insideH", "insideV"];

function tableXml(rows: string[][], links: string[]): string[] {
  const columns = Math.max(1, ...rows.map((row) => row.length));
  const width = Math.floor(TEXT_WIDTH / columns);
  const cellXml = (text: string, header: boolean) => {
    const runs = runsXml(text, links, header ? "<w:b/>" : "");
    return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${header ? HEADER_SHADE : ""}</w:tcPr>${paragraphXml(runs)}</w:tc>`;
  };
  let rowsXml = "";
  rows.forEach((row, index) => {
    const header = index === 0;
    let cells = "";
    for (let column = 0; column < columns; column++) cells += cellXml(row[column] ?? "", header);
    rowsXml += `<w:tr>${header ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}${cells}</w:tr>`;
  });
  const borders = TABLE_SIDES.map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`).join(
    "",
  );
  const grid = `<w:gridCol w:w="${width}"/>`.repeat(columns);
  // An empty paragraph after it, so two tables never merge and text can follow.
  return [
    `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${rowsXml}</w:tbl>`,
    paragraphXml(""),
  ];
}

/**
 * One Markdown block as body XML. Each list takes the next number from `nextList`, which gives it numberings of its
 * own (bullets `2n-1`, numbers `2n`), so numbered lists restart at 1.
 */
export function blockXml(block: MarkdownBlock, links: string[], nextList: () => number): string[] {
  switch (block.type) {
    case "heading":
      return [paragraphXml(runsXml(block.text, links), { style: `Heading${Math.min(block.level, 3)}` })];
    case "paragraph":
      return [paragraphXml(runsXml(block.text, links))];
    case "quote":
      return [paragraphXml(runsXml(block.text, links, "<w:i/>"), { style: "Quote" })];
    case "list": {
      const list = nextList();
      const numbering = block.ordered ? list * 2 : list * 2 - 1;
      const props = `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${numbering}"/></w:numPr>`;
      return block.items.map((item) => paragraphXml(runsXml(item, links), { style: "ListParagraph", props }));
    }
    case "code": {
      const lines = block.lines.length > 0 ? block.lines : [""];
      return lines.map((line) =>
        paragraphXml(runXml({ text: line.replace(/\t/g, "  "), code: true }), { style: "Code" }),
      );
    }
    case "rule":
      return [paragraphXml("", { props: RULE })];
    case "table":
      return tableXml(block.rows, links);
  }
}
