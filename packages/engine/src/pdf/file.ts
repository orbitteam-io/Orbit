import { deflateSync } from "node:zlib";
import type { TrueTypeFont } from "../ttf";
import type { Faces } from "./faces";
import { PAGE } from "./page";
import { escapePdfString } from "./standard";

/** Adds an object's body and returns its number. */
type AddObject = (body: string) => number;

/** Every character of the file is one byte, so its length in characters is its length in bytes. */
const byteLength = (text: string) => text.length;

const asLatin1 = (bytes: Uint8Array) => {
  let text = "";
  for (let at = 0; at < bytes.length; at += 8192) text += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return text;
};

const stream = (dictionary: string, body: string) => `<< ${dictionary} >>\nstream\n${body}\nendstream`;
const hex4 = (value: number) => value.toString(16).padStart(4, "0");
/** A code point as UTF-16 code units in hex, a pair past the first plane. */
const utf16Hex = (code: number) => {
  if (code <= 0xffff) return hex4(code);
  const past = code - 0x10000;
  return hex4(0xd800 + (past >> 10)) + hex4(0xdc00 + (past & 0x3ff));
};
/** A ToUnicode map lists at most 100 glyphs per block. */
const PER_BLOCK = 100;

function toUnicodeMap(pairs: string[]) {
  const blocks: string[] = [];
  for (let at = 0; at < pairs.length; at += PER_BLOCK) {
    const block = pairs.slice(at, at + PER_BLOCK);
    blocks.push(`${block.length} beginbfchar\n${block.join("\n")}\nendbfchar`);
  }
  return [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /Adobe-Identity-UCS def",
    "/CMapType 2 def",
    "1 begincodespacerange",
    "<0000> <ffff>",
    "endcodespacerange",
    ...blocks,
    "endcmap",
    "CMapName currentdict /CMap defineresource pop",
    "end",
    "end",
  ].join("\n");
}

/**
 * A TrueType font as a Type0 font with Identity-H (two-byte glyph ids in the text): the subset of the glyphs drawn,
 * deflated, their widths, and a ToUnicode map so the text can be copied and searched. Returns the font's object.
 */
export function embedFont(add: AddObject, font: TrueTypeFont, drawn: Map<number, number>) {
  const scale = 1000 / font.unitsPerEm;
  const em = (units: number) => Math.round(units * scale);
  const file = deflateSync(font.subset(drawn.keys()));
  const fontFile = add(stream(`/Length ${file.length} /Filter /FlateDecode`, asLatin1(file)));
  const descriptor = add(
    `<< /Type /FontDescriptor /FontName /${font.name} /Flags 32 /FontBBox [${font.bbox.map(em).join(" ")}] /ItalicAngle 0 /Ascent ${em(font.ascent)} /Descent ${em(font.descent)} /CapHeight ${em(font.capHeight)} /StemV 80 /FontFile2 ${fontFile} 0 R >>`,
  );
  const glyphs = [...drawn.keys()].sort((a, b) => a - b);
  const widths = glyphs.map((glyph) => `${glyph} [${em(font.advance(glyph))}]`).join(" ");
  const descendant = add(
    `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${font.name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptor} 0 R /CIDToGIDMap /Identity /DW ${em(font.advance(0))} /W [${widths}] >>`,
  );
  const pairs = glyphs
    .filter((glyph) => glyph !== 0)
    .map((glyph) => `<${hex4(glyph)}> <${utf16Hex(drawn.get(glyph) ?? 63)}>`);
  const map = toUnicodeMap(pairs);
  const toUnicode = add(stream(`/Length ${map.length}`, map));
  return add(
    `<< /Type /Font /Subtype /Type0 /BaseFont /${font.name} /Encoding /Identity-H /DescendantFonts [${descendant} 0 R] /ToUnicode ${toUnicode} 0 R >>`,
  );
}

const STANDARD_FONTS = [
  ["F1", "Helvetica"],
  ["F2", "Helvetica-Bold"],
  ["F3", "Courier"],
  ["F4", "Helvetica-Oblique"],
] as const;

/** The fonts' objects, by resource name. */
function fontObjects(add: AddObject, faces: Faces): [string, number][] {
  if (faces.brand) {
    const { fonts, drawn } = faces.brand;
    return (["F1", "F2", "F3"] as const).map((key) => [key, embedFont(add, fonts[key], drawn[key])]);
  }
  return STANDARD_FONTS.map(([key, base]) => [
    key,
    add(`<< /Type /Font /Subtype /Type1 /BaseFont /${base} /Encoding /WinAnsiEncoding >>`),
  ]);
}

/** The whole file: catalog, page tree, fonts, each page's content and page, the document's info, then the xref. */
export function writePdf(pages: string[][], faces: Faces, title: string): Uint8Array {
  const bodies: string[] = [];
  const add: AddObject = (body) => bodies.push(body);
  // Numbered first, written last, once the pages are known.
  const catalog = add("");
  const tree = add("");
  const fonts = fontObjects(add, faces)
    .map(([key, id]) => `/${key} ${id} 0 R`)
    .join(" ");
  const pageIds = pages.map((ops) => {
    const content = ops.join("\n");
    const contentId = add(stream(`/Length ${byteLength(content)}`, content));
    return add(
      `<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Resources << /Font << ${fonts} >> >> /Contents ${contentId} 0 R >>`,
    );
  });
  const info = add(`<< /Title (${escapePdfString(title)}) /Producer (Orbit) >>`);
  bodies[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`;
  bodies[tree - 1] =
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  // A comment of high bytes on the second line tells readers the file is binary.
  let file = "%PDF-1.4\n%âãÏÓ\n";
  const offsets = bodies.map((body, n) => {
    const offset = byteLength(file);
    file += `${n + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = byteLength(file);
  file += `xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n`;
  file += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  file += `trailer\n<< /Size ${bodies.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(file.length);
  for (let at = 0; at < file.length; at++) bytes[at] = file.charCodeAt(at) & 0xff;
  return bytes;
}
