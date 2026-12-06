/** HTML character references: named ones from a short list, decimal and hexadecimal. */

/** Named references outside the accented letters. */
const SYMBOLS: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  copy: "©",
  reg: "®",
  trade: "™",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  laquo: "«",
  raquo: "»",
  bull: "•",
  middot: "·",
  euro: "€",
  pound: "£",
  yen: "¥",
  cent: "¢",
  deg: "°",
  times: "×",
  divide: "÷",
  iexcl: "¡",
  iquest: "¿",
  szlig: "ß",
  zwnj: "",
  zwj: "",
  shy: "",
};

/** Accented letters by accent: the reference is the letter plus the accent's name, as in `eacute`. */
const ACCENTS: ReadonlyArray<readonly [name: string, mark: string, letters: string]> = [
  ["acute", "\u0301", "aAeEiIoOuU"],
  ["grave", "\u0300", "aAe"],
  ["circ", "\u0302", "aAeEioOu"],
  ["tilde", "\u0303", "aAoOnN"],
  ["uml", "\u0308", "aeou"],
  ["cedil", "\u0327", "cC"],
];

const NAMED = new Map<string, string>(Object.entries(SYMBOLS));
for (const [name, mark, letters] of ACCENTS)
  for (const letter of letters) NAMED.set(letter + name, (letter + mark).normalize("NFC"));

const LARGEST_CODE_POINT = 0x10ffff;

function numeric(reference: string): string | undefined {
  const hex = reference.charAt(1) === "x" || reference.charAt(1) === "X";
  const code = hex ? Number.parseInt(reference.slice(2), 16) : Number(reference.slice(1));
  // NaN and anything out of range fail this test alike.
  if (!(code > 0 && code <= LARGEST_CODE_POINT)) return undefined;
  return String.fromCodePoint(code);
}

const REFERENCE = /&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi;

/** `text` with its character references decoded; a name not on the list stays as written. */
export function decodeEntities(text: string): string {
  return text.replace(REFERENCE, (whole, reference: string) => {
    const decoded = reference.startsWith("#")
      ? numeric(reference)
      : (NAMED.get(reference) ?? NAMED.get(reference.toLowerCase()));
    return decoded ?? whole;
  });
}
