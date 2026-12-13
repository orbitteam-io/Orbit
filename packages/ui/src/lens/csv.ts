/** Bounded RFC 4180 input. Never evaluate formulas, infer a header row or read
 * adjacent cells in response to an invalid coordinate. Coordinates count records,
 * not lines, so a quoted newline does not move the next range. */
export function csvRows(text: string) {
  if (!text || text.length > 2_000_000 || text.includes("\0")) throw new Error("size");
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  let closed = false;
  let count = 0;
  function field() {
    if (++count > 100_000 || row.length >= 702) throw new Error("size");
    row.push(value);
    value = "";
    closed = false;
  }
  function record() {
    field();
    if (rows.length >= 10000 || (rows.length && rows[0]?.length !== row.length)) throw new Error("shape");
    rows.push(row);
    row = [];
  }
  const source = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch !== '"') {
        value += ch;
        continue;
      }
      if (source[i + 1] === '"') {
        value += '"';
        i++;
        continue;
      }
      quoted = false;
      closed = true;
      continue;
    }
    if (ch === ",") {
      field();
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      record();
      if (ch === "\r" && source[i + 1] === "\n") i++;
      continue;
    }
    if (closed) throw new Error("quote");
    if (ch === '"') {
      if (value) throw new Error("quote");
      quoted = true;
      continue;
    }
    value += ch;
  }
  if (quoted) throw new Error("quote");
  if (row.length || value || closed) record();
  if (!rows.length) throw new Error("empty");
  return rows;
}

function column(label: string) {
  return [...label].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
}
export function csvRange(rows: string[][], input: string): string | null {
  const range = input.trim().toUpperCase();
  const match = /^([A-Z]{1,2})([1-9][0-9]{0,4})(?::([A-Z]{1,2})([1-9][0-9]{0,4}))?$/.exec(range);
  if (!match || !match[1] || !match[2]) return null;
  const x = column(match[1]),
    y = Number(match[2]) - 1;
  const endX = column(match[3] ?? match[1]),
    endY = Number(match[4] ?? match[2]) - 1;
  if (
    endX < x ||
    endY < y ||
    endY >= rows.length ||
    endX >= (rows[0]?.length ?? 0) ||
    (endY - y + 1) * (endX - x + 1) > 400
  )
    return null;
  const text = "CSV " + range + "\n" + JSON.stringify(rows.slice(y, endY + 1).map((r) => r.slice(x, endX + 1)));
  return text.length <= 8000 ? text : null;
}
