/** Only the synthetic provider is available in this build. No provider tokens or guest contact fields cross the wire. */
export type Occasion = "none" | "birthday" | "anniversary";
export type Operation = "book" | "change" | "cancel";
export type Conditions = "standard" | "deposit" | "card" | "login" | "enquiry";
export type DiningQuery = {
  city: string;
  date: string;
  time: string;
  party: number;
  occasion: Occasion;
  accessible: boolean;
  patio: boolean;
  maxPrice: number;
  checkCalendar: boolean;
};
export type DiningSlot = {
  id: string;
  at: number;
  time: string;
  conditions: Conditions;
  busy: boolean | null;
};
export type DiningVenue = {
  id: string;
  name: string;
  branch: string;
  address: string;
  cuisine: "Italian" | "Japanese" | "French" | "Thai";
  price: number;
  accessible: boolean;
  patio: boolean;
  miles: number;
  rating: number;
  reviews: number;
  coords: [number, number];
  status: "available" | "full" | "uncovered" | "call" | "outside_window";
  open: boolean;
  slots: DiningSlot[];
};
export type DiningSearch = {
  id: string;
  provider: "orbit-simulator";
  checkedAt: number;
  expiresAt: number;
  zone: string;
  query: DiningQuery;
  venues: DiningVenue[];
};
export type DiningOffer = {
  provider: DiningSearch["provider"];
  branchId: string;
  name: string;
  address: string;
  zone: string;
  date: string;
  time: string;
  at: number;
  party: number;
  occasion: Occasion;
  patio: boolean;
  accessible: boolean;
  dueCents: number;
  guaranteeCents: number;
  penaltyCents: number;
  currency: "USD";
  conditions: Conditions;
  cancelBefore: number;
  policy: string;
  busy: boolean | null;
};
export type DiningReview = {
  actionId: string;
  bookingId: string;
  version: number;
  operation: Operation;
  offer: DiningOffer;
  expiresAt: number;
  hash: string;
  simulateTimeout: boolean;
};
export type DiningReceipt = {
  id: string;
  protocol: string;
  code: string;
  offer: DiningOffer;
  state: "confirmed" | "cancelled";
  version: number;
  verifiedAt: number;
  calendarVersion?: number;
};
export type DiningWorkspace = {
  writes: boolean;
  review: DiningReview | null;
  pending: Pick<DiningReview, "actionId" | "bookingId" | "operation" | "offer"> | null;
  receipts: DiningReceipt[];
};

/** A selection is untrusted text, never a command. Only the user-reviewed fields are sent on Search. */
export function dinnerFromText(source: string, now = Date.now()): DiningQuery {
  const text = source.slice(0, 4096).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const words: Record<string, number> = {
    one: 1,
    um: 1,
    uma: 1,
    two: 2,
    dois: 2,
    duas: 2,
    three: 3,
    tres: 3,
    four: 4,
    quatro: 4,
    five: 5,
    cinco: 5,
    six: 6,
    seis: 6,
    seven: 7,
    sete: 7,
    eight: 8,
    oito: 8,
  };
  const demo = !text.trim();
  const group =
    /\b(\w+)\s+(?:guests|people|pessoas)\b/.exec(text)?.[1] ?? /\b(?:for|para|party of)\s+(\w+)\b/.exec(text)?.[1];
  const party =
    (group && (/^\d{1,2}$/.test(group) ? Number(group) : Object.hasOwn(words, group) ? words[group] : 0)) ||
    (demo ? 6 : 0);
  // Multiple dates/times or a non-Pacific timezone require human input. Do not silently
  // apply a device timezone or assume the first alternative in the Lens selection.
  const requestedTimes = new Set<string>();
  for (const m of text.matchAll(/\b([01]?\d|2[0-3])(?:[:h]([0-5]\d)|h|(?=\s*[ap]\.?m\b))(?:\s*([ap])\.?m\.?)?\b/g)) {
    const hour = Number(m[1]);
    if (m[3] && (hour === 0 || hour > 12)) {
      requestedTimes.add("");
      continue;
    }
    const local = m[3] ? (hour % 12) + (m[3] === "p" ? 12 : 0) : hour;
    requestedTimes.add(String(local).padStart(2, "0") + ":" + (m[2] ?? "00"));
  }
  const needsConversion =
    /\b(?:edt|est|et|eastern|mdt|mst|cst|cdt|central|bst|gmt|utc|brt|brasilia|horario de nova york|new york time)\b/.test(
      text,
    );
  const time = demo ? "19:00" : requestedTimes.size === 1 && !needsConversion ? ([...requestedTimes][0] ?? "") : "";

  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Los_Angeles", dateStyle: "short" }).format(now);
  const day = new Date(`${today}T12:00:00Z`);
  const days = [
    "sunday|domingo",
    "monday|segunda",
    "tuesday|terca",
    "wednesday|quarta",
    "thursday|quinta",
    "friday|sexta",
    "saturday|sabado",
  ];
  const weekdays = days
    .map((pattern, i) => (new RegExp("\\b(" + pattern + ")\\b").test(text) ? i : -1))
    .filter((i) => i >= 0);
  const weekday = weekdays[0] ?? -1;
  const exactDates = new Set(text.match(/\b\d{4}-\d\d-\d\d\b/g) ?? []);
  const exact = [...exactDates][0];
  const dayReferences = Number(/\b(today|hoje)\b/.test(text)) + Number(/\b(tomorrow|amanha)\b/.test(text));
  const conflicting =
    weekdays.length > 1 || dayReferences > 1 || exactDates.size > 1 || /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/.test(text);
  const hasDate = demo || weekday >= 0 || /\b(today|hoje|tomorrow|amanha)\b/.test(text);
  const delta = /\b(today|hoje)\b/.test(text)
    ? 0
    : /\b(tomorrow|amanha)\b/.test(text)
      ? 1
      : ((weekday < 0 ? 5 : weekday) - day.getUTCDay() + 7) % 7 || 7;
  day.setUTCDate(day.getUTCDate() + delta);
  const inferred = day.toISOString().slice(0, 10);
  const date = exact ?? (hasDate ? inferred : "");
  const mismatch =
    (dayReferences > 0 && date !== inferred) || (weekday >= 0 && new Date(date + "T12:00:00Z").getUTCDay() !== weekday);
  return {
    city: /\b(?:san francisco|sao francisco|sf)\b/.test(text) || !text.trim() ? "San Francisco" : "",
    date: conflicting || mismatch ? "" : date,
    time,
    party,
    occasion: /birthday|aniversario/.test(text) ? "birthday" : /anniversary/.test(text) ? "anniversary" : "none",
    accessible: /wheelchair|acessivel|accessible|cadeira de rodas/.test(text),
    patio: /\b(patio|outdoor|ao ar livre)\b/.test(text),
    maxPrice: 4,
    checkCalendar: false,
  };
}

/** An opt-in local export. A change keeps the UID and increments SEQUENCE. No invitations are sent. */
export function diningCalendar(receipt: DiningReceipt) {
  const date = (ms: number) => `${new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;
  const escapeField = (s: string) =>
    s
      .replace(/\\/g, "\\\\")
      .replace(/[\r\n]+/g, "\\n")
      .replace(/[,;]/g, "\\$&");
  const { offer } = receipt;
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Orbit//Dining Simulator//EN",
    "BEGIN:VEVENT",
    `UID:${receipt.id}@dining.invalid`,
    `SEQUENCE:${receipt.version}`,
    `DTSTAMP:${date(receipt.verifiedAt)}`,
    `DTSTART:${date(offer.at)}`,
    `DTEND:${date(offer.at + 90 * 60000)}`,
    `SUMMARY:[Simulation] ${escapeField(offer.name)}`,
    `LOCATION:${escapeField(offer.address)}`,
    `STATUS:${receipt.state === "cancelled" ? "CANCELLED" : "TENTATIVE"}`,
    "TRANSP:TRANSPARENT",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}
