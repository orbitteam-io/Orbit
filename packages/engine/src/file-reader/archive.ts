import { formatBytes } from "../format";
import { inflateZipEntry, listZip, type ZipListing } from "../zip";
import { WITH_COMPUTER } from "./kinds";
import { type ModelFile, OFFICE_PART_BYTES } from "./limits";
import { docxText, pptxText, xlsxText } from "./office";

/** Files of an archive listed, at most. */
const MOST_LISTED = 300;
const SLIDE = /^ppt\/slides\/slide(\d+)\.xml$/;

const why = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The slides in their order, by the number in their names. */
function slidesOf(entries: ZipListing[]) {
  return entries
    .map((entry) => ({ entry, number: Number(SLIDE.exec(entry.path)?.[1] ?? Number.NaN) }))
    .filter((slide) => Number.isFinite(slide.number))
    .sort((a, b) => a.number - b.number);
}

/** A Word, PowerPoint or Excel file's text, or null when it is none of them (or a Word file without its document). */
function officeText(ext: string, entries: ZipListing[], part: (path: string) => string | null): ModelFile | null {
  const has = (path: string) => entries.some((entry) => entry.path === path);
  if (ext === "docx" || ext === "docm" || has("word/document.xml")) {
    const xml = part("word/document.xml");
    if (xml !== null) return { text: docxText(xml), note: "Its text, read out of the Word document, follows." };
  }
  if (ext === "pptx" || entries.some((entry) => SLIDE.test(entry.path))) {
    const text = slidesOf(entries)
      .map(({ entry, number }) => `## Slide ${number}\n${pptxText(part(entry.path) ?? "")}`)
      .join("\n\n")
      .trim();
    return { text, note: "Its text, slide by slide, follows." };
  }
  if (ext === "xlsx" || ext === "xlsm" || has("xl/workbook.xml")) {
    return { text: xlsxText(part), note: "Its sheets follow, each as CSV." };
  }
  return null;
}

/** A zip-based file: an Office document as its text, any other archive as its listing. */
export function archiveForModel(ext: string, bytes: Uint8Array, size: string): ModelFile {
  let entries: ZipListing[];
  try {
    entries = listZip(bytes);
  } catch (error) {
    return {
      note: `It is a zip-based file (${size}) that couldn't be opened: ${why(error)}. Tell the person exactly that. ${WITH_COMPUTER}`,
    };
  }
  /** One part as text, when it is there and small enough to inflate. */
  const part = (path: string) => {
    const entry = entries.find((candidate) => candidate.path === path);
    if (!entry || entry.size > OFFICE_PART_BYTES) return null;
    return new TextDecoder("utf-8").decode(inflateZipEntry(bytes, entry));
  };
  try {
    const office = officeText(ext, entries, part);
    if (office) return office;
  } catch (error) {
    return {
      note: `It is an Office file (${size}) that couldn't be read: ${why(error)}. Tell the person exactly that. ${WITH_COMPUTER}`,
    };
  }
  const listing = entries
    .slice(0, MOST_LISTED)
    .map((entry) => `${entry.path} (${formatBytes(entry.size)})`)
    .join("\n");
  const more = entries.length > MOST_LISTED ? `\n…and ${entries.length - MOST_LISTED} more files` : "";
  return {
    text: `${listing}${more}`,
    note: `It is a zip archive (${size}, ${entries.length} files), listed below; their contents aren't shown here. With a computer, import_file copies it there to unpack it.`,
  };
}
