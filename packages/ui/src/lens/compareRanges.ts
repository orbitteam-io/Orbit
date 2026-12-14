// Only the displayed range and its displayed values participate, never adjacent source cells.
function selection(text: string) {
  const m = /^CSV (([A-Z]{1,2})([1-9]\d{0,4})(?::[A-Z]{1,2}[1-9]\d{0,4})?)\n(.+)$/.exec(text);
  if (!m?.[1] || !m[2] || !m[3] || !m[4] || text.length > 8000) return;
  try {
    const cells: unknown = JSON.parse(m[4]);
    if (!Array.isArray(cells) || !cells.length || cells.length > 400) return;
    const width = Array.isArray(cells[0]) ? cells[0].length : 0;
    if (
      !width ||
      cells.length * width > 400 ||
      !cells.every((row) => Array.isArray(row) && row.length === width && row.every((x) => typeof x === "string"))
    )
      return;
    const origin = [...m[2]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
    const start = Number(m[3]);
    const label = (n: number) =>
      n > 26
        ? String.fromCharCode(Math.floor((n - 1) / 26) + 64) + String.fromCharCode(((n - 1) % 26) + 65)
        : String.fromCharCode(n + 64);
    const end = label(origin + width - 1) + (start + cells.length - 1);
    if ((m[1].split(":")[1] ?? m[1]) !== end) return;
    return { cells: cells as string[][], width, at: (i: number, j: number) => label(origin + j) + (start + i) };
  } catch {
    return;
  }
}
export function compareSelections(a: string, b: string) {
  const one = selection(a),
    two = selection(b);
  if (!one || !two) return;
  if (one.width !== two.width || one.cells.length !== two.cells.length) return { mismatch: true as const };
  const differences: { a: string; b: string; left: string; right: string }[] = [];
  one.cells.forEach((row, i) => {
    row.forEach((value, j) => {
      const other = two.cells[i]?.[j];
      if (other !== undefined && value !== other)
        differences.push({ a: one.at(i, j), b: two.at(i, j), left: value, right: other });
    });
  });
  return { mismatch: false as const, count: one.width * one.cells.length, differences };
}
