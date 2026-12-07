import type { InlinePart } from "@cyryx-orbit/adapters";
import type { AppLocale } from "@cyryx-orbit/i18n/locale";
import { dark, light } from "@cyryx-orbit/tokens";
import { type AccessoryName, AGENT_GRADIENTS, type AgentColorName, type EyeStyle } from "@cyryx-orbit/ui/agent/engine";
import { orbiOf } from "@cyryx-orbit/ui/agent/orbi-of";
import { initialsOf } from "@cyryx-orbit/ui/names";

/** The recipient's language: every language of the app (`@cyryx-orbit/i18n/locale`). */
export type EmailLocale = AppLocale;

/**
 * Plain text; `{ b }` is bold. `{ mail }` is an address as a mailto link: already a link, no client links it on its
 * own, so it needs none of the hair spaces that break copying typed text (`inertText`). `{ nobr }` stays on one line,
 * moving to the next one whole (a host would break at its hyphens), and breaks inside only when it is longer than a
 * line, so it never widens the email. The layout escapes every string, so the words never hold HTML.
 */
export type Inline = string | { b: string } | { mail: string } | { nobr: string };
export type Text = Inline | Inline[];
export type Block =
  | { p: Text }
  | { small: Text }
  /** A section title inside the card: a heading, so screen readers can jump to it. */
  | { h2: string }
  | { steps: [title: string, text: string][] }
  | { facts: [label: string, value: Text][] }
  | { note: Text; tone?: "warn" }
  /** A name with a line under it. `agent`: the agent's color (its face); none: a person's initials tile. */
  | { people: { name: string; detail: Text; agent?: string }[] }
  /** The primary button, and an optional second action as a link beside it. */
  | { button: string; url: string; also?: { label: string; url: string; danger?: boolean } }
  /** For emails whose link is the point: the address to copy when the button doesn't work. */
  | { fallback: string; url: string }
  /** A one-time code to type: large in a well, selectable as one word. */
  | { code: string };

/** An agent's look as the app keeps it (`appearance`): a part left out is the app's default (sky, round eyes, none). */
export interface Look {
  color?: string;
  eyes?: string;
  accessory?: string;
}

/**
 * A picture at the card's top: the agents standing on one floor, half on each side of the workspace's computer
 * (`computer`: its alt text, our words) or of a phone (`phone`: its alt text, its screen on or off), or in a row
 * without either. The words never depend on it, so the faces have no alt text.
 */
export interface Scene {
  crew: readonly Look[];
  computer?: string;
  phone?: { alt: string; on: boolean };
}

export interface EmailDoc {
  lang: EmailLocale;
  subject: string;
  /** The line an inbox shows after the subject: our words only. */
  preheader: string;
  headline: string;
  scene?: Scene;
  blocks: Block[];
  /** Why this address got it, how often, who sent it. */
  footer: Text[];
}

/**
 * Where an email's pictures come from: this server's `/email/` (`base`), or attached to each message
 * (`base` null, `files` read from the web app's `email/` folder), for a server people outside can't reach.
 */
export interface EmailArt {
  /** The server's own address: the logo links there. */
  home: string;
  /** `{PUBLIC_URL}/email/`, or null when the pictures are attached. */
  base: string | null;
  /** The pictures to attach, by file name (attached mode). */
  files: Map<string, Uint8Array> | null;
}

export const AGENT_FACES = Object.keys(AGENT_GRADIENTS) as AgentColorName[];
/**
 * A colour's face, in px as shown: the planet `body` wide at `x` and `y` in a square of `size`, the room around it a
 * ring's reach. `packages/engine/scripts/email-art.ts` draws each file.
 */
export const FACE = { size: 32, x: 3, y: 3, body: 26 } as const;
export const faceFile = (color: string) => `agent-${color}.png`;
/**
 * The workspace's computer as the app draws it (a server: `WORKSPACE_COMPUTER_KIND` in packages/client), online, its
 * lights on at `t`, shown at `cell` px a cell, with `margin` empty columns on each side: room for its alt text to fit
 * with the pictures off. `packages/engine/scripts/email-art.ts` draws its file.
 */
export const COMPUTER = { file: "server.png", kind: "linux", cell: 2, t: 0.75, margin: 3 } as const;
/**
 * A phone as the app draws one (`PHONE_KINDS`), at the computer's cell, margin and `t`: `on` with its agent on the
 * screen, `off` switched off. The android, not the iphone: no maker's island, any messenger's phone.
 */
export const HANDSET = { on: "handset-on.png", off: "handset-off.png", kind: "android" } as const;
/**
 * The onboarding's own agents, Tycho, Alya, Lyra and Argo (`PRESET_LOOK` in packages/client/src/lib/onboarding.ts and
 * apps/mobile/src/features/onboarding/logic.ts), each drawn whole by `packages/engine/scripts/email-art.ts`. Any other
 * look is its colour's face.
 */
export const ONBOARDING_CREW = [
  { color: "indigo", eyes: "round", accessory: "dish" },
  { color: "green", eyes: "wide", accessory: "moon" },
  { color: "rose", eyes: "dots", accessory: "rocket" },
  { color: "amber", eyes: "round", accessory: "beacon" },
] as const satisfies readonly { color: AgentColorName; eyes: EyeStyle; accessory: AccessoryName }[];
/** The workspace assistant's own look (`RIGHT_HAND_DEFAULTS` in packages/engine/src/right-hand.ts), drawn whole too. */
export const ASSISTANT_LOOK = { color: "teal", eyes: "happy", accessory: "armilla" } as const satisfies {
  color: AgentColorName;
  eyes: EyeStyle;
  accessory: AccessoryName;
};
/** Every look drawn whole by `packages/engine/scripts/email-art.ts`. */
export const WHOLE_LOOKS = [...ONBOARDING_CREW, ASSISTANT_LOOK];
/**
 * A look drawn whole, in px as shown: the colour face's body (`body` wide, at `x` and `y`, as far from the left and the
 * bottom as `agent-<colour>.png` has it) in a box with room above and to the right for any accessory (ACCESSORY_REACH
 * in the agent engine).
 */
export const WHOLE = { width: 36, height: 46, x: 3, y: 17, body: 26 } as const;
export const wholeFile = (look: Required<Look>) => `agent-${look.color}-${look.eyes}-${look.accessory}.png`;
/**
 * The crown the card wore before the hero (ADR 0069, revised 2026-12-06): no email shows it now, and its file stays
 * for the emails already sent.
 */
export const MASTHEAD = { file: "crown-v4.jpg", width: 550, height: 184, sky: "#060c18", alt: "Orbit" } as const;
/**
 * The band of space the footer showed before the masthead, drawn by `packages/engine/scripts/email-art.ts` at twice
 * this size: no email shows it now, and its file stays for the emails already sent.
 */
export const SPACE_BAND = { file: "space-band.png", width: 552, height: 27 } as const;
/**
 * The card's hero (ADR 0069 addendum of 2026-12-07): the official Orbit picture whole, its planet, red orbit, three
 * Orbis, wordmark and horizon, cut by `docs/design/brand/email-space.mjs` and never redrawn, set in the card as the
 * app sets its crew's night panel. Its cell has the picture's own night, so with the pictures off its alt text reads.
 */
export const HERO = { file: "hero-v1.jpg", width: 526, height: 286, night: "#02040b", alt: "Orbit" } as const;
/** The official picture's horizon, the floor the crew floats over in the night panel (`email-space.mjs`). */
export const HORIZON = { file: "horizon-v1.jpg", width: 486, height: 44 } as const;
/** The night panel's sky and the page's stars, tiles drawn by `email-space.mjs`, only where a client draws them. */
export const STARS = { dark: "stars-dark-v1.png", light: "stars-light-v1.png", tile: 400 } as const;
/**
 * The painted Orbis as the app shows them (ADR 0280), each with its glad digital eyes, cut by `email-space.mjs` from
 * `apps/web/public/orbis/`: an agent's colour picks its painting as the app does (`orbiOf`), amber is Nova in gold.
 */
export const ORBI = { size: 56, face: 36 } as const;
export const ORBI_FILES = ["kepler", "argo", "vega", "lyra", "orion", "nova", "cosmo", "gold"].map(
  (name) => `orbi-${name}-v1.png`,
);
const orbiFile = (color = "sky") => `orbi-${color === "amber" ? "gold" : orbiOf(color)}-v1.png`;
/** The official Orbit icon, signing the footer (`docs/design/brand/email-masthead.mjs`). */
export const FOOTER_MARK = { file: "icon-v3.png", size: 32 } as const;
/**
 * Every picture an email may show, as the web app serves them (`apps/web/public/email/`). The drawn faces, computer
 * and phones the emails showed before stay there for the emails already sent.
 */
export const EMAIL_PICTURES = [HERO.file, HORIZON.file, FOOTER_MARK.file, ...ORBI_FILES, STARS.dark, STARS.light];
const FONT = "geist-latin.woff2";
/**
 * The site's display face (Unbounded, OFL) for the headline, in the subsets our languages use, each loaded only when
 * the headline has a character of its range. Japanese, Chinese and Korean, which it lacks, keep the text's stack.
 */
const DISPLAY_FONTS = [
  [
    "unbounded-latin.woff2",
    "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2212",
  ],
  [
    "unbounded-latin-ext.woff2",
    "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1E00-1E9F,U+1EF2-1EFF,U+A720-A7FF",
  ],
  ["unbounded-cyrillic.woff2", "U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116"],
] as const;
/**
 * The emails' own colours are the workspace's (ADR 0069 addendum of 2026-12-07), as the app paints its overview: a
 * white card on a cool page in light, a graphite card on the night in dark, and the crew's night panel in both. The
 * signal red of the mark's ring is the primary button and numbers the steps, alike in both, its cream label 4.8:1 on
 * the deeper red. Solid colours only: classic Outlook has no rgba. Text keeps at least 4.5:1 on what it sits on.
 */
const L = {
  page: "#f4f5fa",
  card: "#ffffff",
  border: "#e5e6ee",
  well: "#f5f6fa",
  wellHair: "#e6e7ee",
  ink: "#151514",
  text: "#2a2a28",
  muted: "#5c5c58",
  faint: "#62625e",
  action: "#d42a25",
  actionTop: "#e5322d",
  onAction: "#fffaf5",
  numBg: "#e5322d",
  numLine: "#e5322d",
  numInk: "#fffaf5",
  warnSoft: light.warnSoft,
  warn: light.warn,
  danger: light.danger,
};
const D: typeof L = {
  page: "#0b0c11",
  card: "#17181d",
  border: "#2a2b32",
  well: "#202127",
  wellHair: "#2e2f36",
  ink: "#f2f2ef",
  text: "#cfd0d3",
  muted: "#a3a39e",
  faint: "#93938d",
  action: "#d42a25",
  actionTop: "#e5322d",
  onAction: "#fffaf5",
  numBg: "#e5322d",
  numLine: "#e5322d",
  numInk: "#fffaf5",
  warnSoft: dark.warnSoft,
  warn: dark.warn,
  danger: dark.danger,
};
/** The crew's night panel and the code's well, the same in both themes, as the app's crew panel is. */
const NIGHT = { sky: "#03050c", hair: "#1c2033", ink: "#f6f3ec", muted: "#a9adc2", on: "#5fc48a", off: "#71716c" };
/**
 * The light over the page, only where a client reads the colour scheme (the button's gradient's rule): the Gmail
 * apps, which read none, may recolour a fill but leave a gradient as drawn. Dark is the workspace's night, a violet
 * and a teal nebula over graphite.
 */
const GLOW = {
  light: "radial-gradient(900px 520px at 50% -8%,#e6e3fa 0%,#eeeff9 48%,#f4f5fa 100%)",
  dark: "radial-gradient(700px 420px at 18% 0%,#231a44 0%,rgba(11,12,17,0) 70%),radial-gradient(640px 420px at 86% 18%,#0f2b33 0%,rgba(11,12,17,0) 70%),linear-gradient(#0b0c11,#0b0c11)",
};
const CARD_FALL = {
  light: "linear-gradient(180deg,#fbfbff 0%,#ffffff 40%)",
  dark: "linear-gradient(180deg,#1b1c22 0%,#17181d 45%,#15161b 100%)",
};
/** The card's lift off the page: a soft shadow on light, a faint violet glow on night. */
const LIFT_CARD = "0 28px 60px -32px rgba(24,20,60,.35)";

/** Japanese, Chinese and Korean fall back to each system's own fonts before the generic one. */
const SANS =
  "'Geist',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,'Hiragino Sans','PingFang SC','Microsoft YaHei','Apple SD Gothic Neo','Malgun Gothic',sans-serif";
/** The headline's: the display face where the client loads it, else the text's. */
const DISPLAY = `'Unbounded',${SANS}`;

/**
 * The bottom margin of the card's last block, by what its lowest ink is: the room under that ink then matches the
 * room over the headline's, which is the card's padding plus the 4 px of the headline's line above its ink. A line
 * of text keeps about 2 px of its line under its descenders or its link's underline, and the button's shadow shows
 * about 2 px under it on the light card and none on the night one (`.end-btn`). Whole pixels: the card's cell rounds
 * its height up, so half a pixel would count as one.
 */
const END = { text: 2, box: 4, button: 6 };

/**
 * The dark design, by class. The media query reaches Apple Mail, the Outlook apps, Samsung and Thunderbird;
 * the same rules under `[data-ogsc]`/`[data-ogsb]` reach Outlook.com and new Outlook, which stamp what
 * they recolour. No rule uses #ffffff: Apple Mail ignores it in dark rules. The Gmail apps read no media query and
 * darken the light design themselves, so nothing in it may depend on a colour they leave alone (`EMAIL_DARK_HEAD`).
 */
const DARK = [
  `.bg{background-color:${D.page}!important}`,
  `.card{background:${D.card}!important;border-color:${D.border}!important}`,
  `.pad{background-color:${D.card}!important}`,
  `.padh{background-color:${D.card}!important}`,
  `.ink{color:${D.ink}!important}`,
  `.tx{color:${D.text}!important}`,
  `.mu{color:${D.muted}!important}`,
  `.fa{color:${D.faint}!important}`,
  `.well{background:${D.well}!important}`,
  `.wh{border-color:${D.wellHair}!important}`,
  `.end-btn{margin-bottom:${END.box}px!important}`,
  `.num{background:${D.numBg}!important;border-color:${D.numLine}!important;color:${D.numInk}!important}`,
  `.btn{background:${D.action}!important;color:${D.onAction}!important;border-color:${D.action}!important}`,
  `.btn span{color:${D.onAction}!important}`,
  `.ln{color:${D.ink}!important;text-decoration-color:${D.border}!important}`,
  `.avp{background:${D.well}!important;color:${D.text}!important;border-color:${D.border}!important}`,
  `.warn{background:${D.warnSoft}!important}`,
  `.warn-t{color:${D.warn}!important}`,
  `.ln-d{color:${D.danger}!important;text-decoration-color:${D.border}!important}`,
  `.ln-m{color:${D.muted}!important;text-decoration-color:${D.border}!important}`,
];

const PHONE = [
  ".px{padding-left:16px!important;padding-right:16px!important}",
  ".pad{padding:22px 20px 24px!important}",
  ".padh{padding:8px 8px 0!important}",
  ".h1{font-size:20px!important;line-height:28px!important}",
  ".mast{width:100%!important;height:auto!important}",
];

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

/** The muted house link. */
const LINK_MUTED = `color:${L.muted};text-decoration:underline;text-decoration-color:${L.border};text-underline-offset:3px`;

const inlines = (t: Text): Inline[] => (Array.isArray(t) ? t : [t]);
const nobr = (inner: string) => `<span style="display:inline-block">${inner}</span>`;

/**
 * A text's parts, split before its last two words: those move down together, so a wrapped text never ends on a word
 * alone (held whole, as `{ nobr }` does: a no-break space would still split "e-mail" at its hyphen). Bold words stay
 * bold on both sides. A text of one or two words, or one that ends in a `{ nobr }` of its own, isn't split.
 */
function closing(parts: Inline[]): [head: Inline[], tail: Inline[]] {
  const last = parts.at(-1);
  if (typeof last === "object" && "nobr" in last) return [parts, []];
  let spaces = 0;
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i] ?? "";
    // An address or a `{ nobr }` inside the text is one word.
    const text = typeof p === "string" ? p : "b" in p ? p.b : "";
    for (let at = text.lastIndexOf(" "); at >= 0; at = at > 0 ? text.lastIndexOf(" ", at - 1) : -1) {
      if (++spaces < 2) continue;
      const piece = (s: string): Inline[] => (!s ? [] : typeof p === "string" ? [s] : [{ b: s }]);
      return [
        [...parts.slice(0, i), ...piece(text.slice(0, at + 1))],
        [...piece(text.slice(at + 1)), ...parts.slice(i + 1)],
      ];
    }
  }
  return [parts, []];
}

const html = (t: Text, bold = `font-weight:600;color:${L.ink}`) => {
  const part = (i: Inline) =>
    typeof i === "string"
      ? esc(i)
      : "b" in i
        ? `<b class="ink" style="${bold}">${esc(i.b)}</b>`
        : "mail" in i
          ? `<a class="ln-m" href="mailto:${esc(i.mail)}" style="${LINK_MUTED}">${esc(i.mail)}</a>`
          : nobr(esc(i.nobr));
  const [head, tail] = closing(inlines(t));
  return head.map(part).join("") + (tail.length ? nobr(tail.map(part).join("")) : "");
};
const plain = (t: Text) =>
  inlines(t)
    .map((i) => (typeof i === "string" ? i : "b" in i ? i.b : "mail" in i ? i.mail : i.nobr))
    .join("");

const T = (style: string) =>
  `role="presentation" cellpadding="0" cellspacing="0" border="0"${style ? ` style="${style}"` : ""}`;
const P = `font-family:${SANS};mso-line-height-rule:exactly`;
/**
 * `P` where typed text goes: a word too long for the line breaks instead of widening the card, since a
 * table cell grows to its longest word. Not on the facts' labels: there it would let a long value squeeze
 * a label mid-word.
 */
const PW = `${P};word-break:break-word`;
/** `PW` in the headline's face. */
const DISPLAY_P = `font-family:${DISPLAY};mso-line-height-rule:exactly;word-break:break-word`;
/** `P` for a link button: classic Outlook clips a button whose line height is exact. */
const PB = `font-family:${SANS};mso-line-height-rule:at-least`;
/**
 * The app's primary button (`.ac-btn--primary` in `packages/ui/src/styles/components.css`): its highlight, bottom
 * edge and shadows. Every client that draws box-shadow reads rgba(). The app's dark highlight is .12, too close to
 * matter on a 1 px line, so one value serves both themes.
 */
const LIFT =
  "inset 0 1px 0 rgba(255,255,255,.18),inset 0 -1px 0 rgba(0,0,0,.3),0 1px 2px rgba(0,0,0,.18),0 6px 14px -6px rgba(0,0,0,.45)";

const cidOf = (file: string) => `${file.replace(/\.(png|jpg)$/, "")}@orbitteam.io`;
const typeOf = (file: string) => (file.endsWith(".jpg") ? "image/jpeg" : "image/png");

/** A picture's address in this email; `linked` when they come from the server, not attached. */
type Src = ((file: string) => string) & { linked: boolean };

/** The pictures one email shows: linked, or attached (only those its HTML names). */
function pictures(art: EmailArt) {
  const used = new Set<string>();
  const src: Src = Object.assign(
    (file: string) => {
      used.add(file);
      return art.base ? `${art.base}${file}` : `cid:${cidOf(file)}`;
    },
    { linked: art.base !== null },
  );
  const inline = (): InlinePart[] =>
    EMAIL_PICTURES.flatMap((file) => {
      const content = art.base || !used.has(file) ? undefined : art.files?.get(file);
      return content ? [{ cid: cidOf(file), filename: file, contentType: typeOf(file), content }] : [];
    });
  return { src, inline };
}

function block(b: Block, src: Src, last: boolean): string {
  const gap = (between: number, ink: keyof typeof END = "text") => (last ? END[ink] : between);
  // In a block of rows, the last block's last row keeps no room of its own: the block's margin is the room under it.
  const under = (i: number, rows: unknown[], between: number) => (last && i === rows.length - 1 ? 0 : between);
  if ("p" in b)
    return `<p class="tx" style="margin:0 0 ${gap(16)}px;${PW};font-size:16px;line-height:24px;color:${L.text}">${html(b.p)}</p>`;
  if ("small" in b)
    return `<p class="mu" style="margin:0 0 ${gap(12)}px;${P};font-size:14px;line-height:20px;color:${L.muted}">${html(b.small)}</p>`;
  if ("h2" in b)
    // The app's section label (its overview's "Your crew in orbit"): small capitals, spaced, muted.
    return `<h2 class="mu" style="margin:28px 0 14px;${P};font-size:12px;line-height:16px;font-weight:600;letter-spacing:0.09em;text-transform:uppercase;color:${L.muted}">${esc(b.h2)}</h2>`;
  if ("steps" in b)
    return `<table width="100%" ${T(`margin:0 0 ${gap(4)}px`)}>${b.steps
      .map(
        ([title, text], i) => `<tr>
<td width="36" valign="top" style="width:36px;padding:0 0 ${under(i, b.steps, 14)}px"><table ${T("")}><tr><td class="num" width="24" height="24" align="center" valign="middle" style="width:24px;height:24px;border:1px solid ${L.numLine};border-radius:13px;background:${L.numBg};${P};font-size:12px;line-height:24px;font-weight:700;color:${L.numInk}">${i + 1}</td></tr></table></td>
<td valign="top" class="tx" style="padding:0 0 ${under(i, b.steps, 14)}px;${PW};font-size:16px;line-height:24px;color:${L.text}"><b class="ink" style="font-weight:600;color:${L.ink}">${esc(title)}</b> ${html(text)}</td>
</tr>`,
      )
      .join("")}</table>`;
  if ("facts" in b)
    return `<table width="100%" class="well" ${T(`background:${L.well};border-radius:12px;margin:0 0 ${gap(20, "box")}px`)}><tr><td style="padding:4px 16px">
<table width="100%" ${T("")}>${b.facts
      .map(
        ([label, value], i) => `<tr>
<td class="mu${i ? " wh" : ""}" valign="top" style="padding:10px 12px 10px 0;${i ? `border-top:1px solid ${L.wellHair};` : ""}${P};font-size:14px;line-height:20px;color:${L.muted}">${esc(label)}</td>
<td class="ink${i ? " wh" : ""}" valign="top" align="right" style="padding:10px 0;${i ? `border-top:1px solid ${L.wellHair};` : ""}${PW};font-size:14px;line-height:20px;font-weight:600;color:${L.ink};text-align:right">${html(value)}</td>
</tr>`,
      )
      .join("")}</table></td></tr></table>`;
  if ("note" in b) {
    const warn = b.tone === "warn";
    return `<table width="100%" class="${warn ? "warn" : "well"}" ${T(`background:${warn ? L.warnSoft : L.well};border-radius:12px;margin:0 0 ${gap(16, "box")}px`)}><tr>
<td class="${warn ? "warn-t" : "tx"}" style="padding:14px 16px;${PW};font-size:15px;line-height:22px;color:${warn ? L.warn : L.text}">${html(b.note, warn ? "font-weight:700" : `font-weight:600;color:${L.ink}`)}</td></tr></table>`;
  }
  if ("people" in b)
    // The face starts 5 px down, where the name's capitals start on its 15/20 px line (4.5 to 5.7 px across Source
    // Sans 3 and the system fonts): beside a name with a line under it, as the app's `.ac-captop`. Padding, not a
    // negative margin, which classic Outlook ignores.
    return `<table width="100%" ${T(`margin:0 0 ${gap(8)}px`)}>${b.people
      .map(
        (p, i) => `<tr>
<td width="48" valign="top" style="width:48px;padding:${p.agent ? 2 : 5}px 0 ${under(i, b.people, 12)}px">${
          p.agent
            ? `<img src="${esc(src(orbiFile(p.agent)))}" width="${ORBI.face}" height="${ORBI.face}" alt="" style="display:block;border:0;outline:none;width:${ORBI.face}px;height:${ORBI.face}px">`
            : `<table ${T("")}><tr><td class="avp" width="30" height="30" align="center" valign="middle" style="width:30px;height:30px;border:1px solid ${L.border};border-radius:10px;background:${L.well};color:${L.text};${P};font-size:13px;line-height:30px;font-weight:700">${esc(initialsOf(p.name))}</td></tr></table>`
        }</td>
<td valign="top" style="padding:0 0 ${under(i, b.people, 12)}px">
<p class="ink" style="margin:0;${PW};font-size:15px;line-height:20px;font-weight:600;color:${L.ink}">${esc(p.name)}</p><p class="mu" style="margin:0;${PW};font-size:14px;line-height:20px;color:${L.muted}">${html(p.detail)}</p></td>
</tr>`,
      )
      .join("")}</table>`;
  if ("code" in b)
    // Letter spacing trails the last digit too: 8 px more on the left keeps the digits centred.
    // On the crew's night, in both themes: the code reads as the one thing to carry.
    return `<table width="100%" ${T(`background:${NIGHT.sky};border:1px solid ${NIGHT.hair};border-radius:14px;margin:0 0 ${gap(20, "box")}px`)}><tr>
<td class="sky" align="center" style="padding:20px 16px 20px 24px;background-color:${NIGHT.sky};${skyArt(src)}border-radius:14px;${P};font-size:32px;line-height:40px;font-weight:700;letter-spacing:8px;font-variant-numeric:tabular-nums;color:${NIGHT.ink};text-align:center">${esc(b.code)}</td></tr></table>`;
  if ("button" in b) {
    // A link button, clickable everywhere; classic Outlook gets its own spacers, in em at the 15 px label (20 px of padding: 133%), and draws
    // it square and flat. Its gradient comes only from the colour-scheme blocks in the head: the Gmail apps darken a
    // fill and its label but leave a gradient as drawn, which would put a darkened label on the light design's ink.
    // The border in the fill's colour is unseen in light; Gmail for Android lightens it as a line, so the button keeps
    // an edge on its darkened card. It takes 1 px of the padding: still 48 tall.
    const btn = `<a class="btn" href="${esc(b.url)}" target="_blank" style="display:inline-block;background-color:${L.action};border:1px solid ${L.action};border-radius:14px;box-shadow:${LIFT};color:${L.onAction};${PB};font-size:15px;line-height:20px;font-weight:600;text-decoration:none;padding:13px 20px;mso-padding-alt:0;text-underline-color:${L.action}"><!--[if mso]><i style="mso-font-width:133%;mso-text-raise:187%" hidden>&emsp;</i><![endif]--><span style="mso-text-raise:93%;color:${L.onAction}">${esc(b.button)}</span><!--[if mso]><i style="mso-font-width:133%" hidden>&emsp;&#8203;</i><![endif]--></a>`;
    // Four spaces too: classic Outlook ignores the span's width. The second label has no colour of its own, so the
    // dark rules reach it through the link, and classic Outlook raises it like the button's.
    const also = b.also
      ? `<span style="display:inline-block;width:16px;font-size:15px;line-height:20px">&nbsp;&nbsp;&nbsp;&nbsp;</span><a class="${b.also.danger ? "ln-d" : "ln"}" href="${esc(b.also.url)}" target="_blank" style="display:inline-block;padding:14px 0;color:${b.also.danger ? L.danger : L.ink};${PB};font-size:15px;line-height:20px;font-weight:600;text-decoration:underline;text-decoration-color:${L.border};text-underline-offset:3px;text-underline-color:${L.border}"><span style="mso-text-raise:93%">${esc(b.also.label)}</span></a>`
      : "";
    return `<table${last ? ' class="end-btn"' : ""} ${T(`margin:8px 0 ${gap(20, "button")}px`)}><tr><td>${btn}${also}</td></tr></table>`;
  }
  return `<p class="mu" style="margin:0 0 ${gap(12)}px;${P};font-size:13px;line-height:19px;color:${L.muted}">${html(b.fallback)}<br><a class="ln-m" href="${esc(b.url)}" target="_blank" style="${LINK_MUTED};word-break:break-all">${esc(b.url)}</a></p>`;
}

/**
 * The scene at the card's top (ADR 0069 addendum of 2026-12-07): the crew's night panel as the app's overview draws
 * it, the painted Orbis floating at their own heights over the official picture's horizon. An email about the
 * workspace's computer or a phone says so in a chip under them, its light on (green) or off (grey): the words the
 * pictures of the computer and the phone said before. The faces have no alt text; the words never depend on them.
 */
function scene(s: Scene, src: Src): string {
  // Each at its own height, as the crew orbits on the overview: the row reads as an arc, never a line-up.
  const LIFTS = [12, 0, 16, 4];
  const faces = s.crew
    .map(
      (look, i) =>
        `<td valign="bottom" style="padding:0 5px ${LIFTS[i % LIFTS.length]}px"><img src="${esc(src(orbiFile(look.color)))}" width="${ORBI.size}" height="${ORBI.size}" alt="" style="display:block;border:0;outline:none;width:${ORBI.size}px;height:${ORBI.size}px"></td>`,
    )
    .join("");
  const chip = s.phone
    ? { text: s.phone.alt, on: s.phone.on }
    : s.computer === undefined
      ? null
      : { text: s.computer, on: true };
  const caption = chip
    ? `<table align="center" ${T("margin:14px auto 0")}><tr><td style="padding:5px 12px 5px 10px;border:1px solid ${NIGHT.hair};border-radius:999px;background:${NIGHT.sky};${PW};font-size:13px;line-height:18px;font-weight:600;color:${NIGHT.ink}"><span style="color:${chip.on ? NIGHT.on : NIGHT.off}">&#9679;</span>&nbsp; ${esc(chip.text)}</td></tr></table>`
    : "";
  return `<table width="100%" ${T(`background:${NIGHT.sky};border:1px solid ${NIGHT.hair};border-radius:14px;margin:0 0 24px`)}>
<tr><td class="sky" align="center" style="padding:26px 12px 4px;background-color:${NIGHT.sky};${skyArt(src)}border-radius:14px 14px 0 0">
<table align="center" ${T("margin:0 auto")}><tr>${faces}</tr></table>${caption}</td></tr>
<tr><td style="font-size:0;line-height:0;background:${NIGHT.sky};border-radius:0 0 14px 14px"><img class="fill" src="${esc(src(HORIZON.file))}" width="${HORIZON.width}" height="${HORIZON.height}" alt="" style="display:block;border:0;outline:none;width:100%;max-width:${HORIZON.width}px;height:auto;border-radius:0 0 13px 13px"></td></tr>
</table>`;
}

/**
 * The night's stars behind a panel, only with the pictures linked: a background picture can't be attached, and a client
 * that drops it keeps the night's colour.
 */
const skyArt = (src: Src) =>
  src.linked ? `background-image:url('${esc(src(STARS.dark))}');background-size:${STARS.tile}px ${STARS.tile}px;` : "";

/** The plain-text part of a block: the same words, a button as `Label: url`. */
function text(b: Block): string {
  if ("p" in b) return plain(b.p);
  if ("small" in b) return plain(b.small);
  if ("h2" in b) return b.h2;
  if ("steps" in b) return b.steps.map(([title, x], i) => `${i + 1}. ${title} ${x}`).join("\n");
  if ("facts" in b) return b.facts.map(([label, v]) => `${label}: ${plain(v)}`).join("\n");
  if ("note" in b) return plain(b.note);
  // "Tycho, Merge pull request #42" would read as an order to Tycho.
  if ("people" in b) return b.people.map((p) => `${p.name} · ${plain(p.detail)}`).join("\n");
  if ("code" in b) return b.code;
  if ("button" in b) return [`${b.button}: ${b.url}`, ...(b.also ? [`${b.also.label}: ${b.also.url}`] : [])].join("\n");
  // The address is already in the button's line.
  return "";
}

/**
 * Light and dark, in every email: both schemes declared, our dark design by media query and again under Outlook.com's
 * hooks, and the button's gradients. Declaring dark lets the Gmail apps darken the light design themselves, the only
 * dark they draw (`light only` would keep them light inside their dark UI). Risky rules sit in blocks of their own, so a
 * client that drops one keeps the rest. Each gradient comes after the flat fill it paints over: a client that rejects
 * it keeps the flat fill, and Outlook.com's hooks outrank the light one.
 */
export const EMAIL_DARK_HEAD = `<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<style>
:root{color-scheme:light dark;supported-color-schemes:light dark}
</style>
<style>
@media (prefers-color-scheme:dark){${DARK.join("")}}
</style>
<style>
${DARK.map((r) => `[data-ogsc] ${r}[data-ogsb] ${r}`).join("\n")}
</style>
<style>
@media (prefers-color-scheme:light){.btn{background-image:linear-gradient(180deg,${L.actionTop} 0%,${L.action} 100%)!important}.bgt{background-image:${GLOW.light}!important}.pad{background-image:${CARD_FALL.light}!important}}
</style>
<style>
@media (prefers-color-scheme:dark){.btn{background-image:linear-gradient(180deg,${D.actionTop} 0%,${D.action} 100%)!important}.bgt{background-image:${GLOW.dark}!important}.pad{background-image:${CARD_FALL.dark}!important}}
</style>`;

/** After the preheader, so the body's first words don't trail into the inbox preview (iOS and Yahoo need the last two). */
const FILLER = "&#847;&zwnj;&nbsp;&#8199;&shy;".repeat(60);

/**
 * One email in our look: the light design inline, our dark design for the clients that apply an email's
 * own (`EMAIL_DARK_HEAD`), and a plain-text part with the same words.
 */
export function renderDoc(doc: EmailDoc, art: EmailArt): { html: string; text: string; inline: InlinePart[] } {
  const { src, inline } = pictures(art);
  // The app's face from this server's own `/email/`, beside the pictures. A mail app that can't load it shows the stack
  // after it at once (`swap`). With the pictures attached the email fetches nothing, the face included: an address no
  // reader can reach would only bring remote-content warnings. Classic Outlook never sees the rule, and Gmail, which
  // loads no web font, drops this block alone.
  const fonts = art.base;
  const lang = doc.lang;
  const body = doc.blocks.map((b, i) => block(b, src, i === doc.blocks.length - 1)).join("\n");
  const hero = `<img class="mast" src="${esc(src(HERO.file))}" width="${HERO.width}" height="${HERO.height}" alt="${HERO.alt}" style="display:block;border:0;outline:none;width:${HERO.width}px;max-width:100%;height:auto;border-radius:14px;${DISPLAY_P};font-size:28px;line-height:${HERO.height}px;font-weight:600;color:#f4f1ea;text-align:center">`;
  // The page's stars, under the light: a picture of this server's, so only with the pictures linked.
  const stars = src.linked
    ? `<style>
@media (prefers-color-scheme:light){.bgt{background-image:url('${esc(src(STARS.light))}'),${GLOW.light}!important;background-size:${STARS.tile}px ${STARS.tile}px,auto!important}}
</style>
<style>
@media (prefers-color-scheme:dark){.bgt{background-image:url('${esc(src(STARS.dark))}'),${GLOW.dark}!important;background-size:${STARS.tile}px ${STARS.tile}px,auto,auto,auto!important}}
</style>`
    : "";
  const display = fonts
    ? DISPLAY_FONTS.map(
        ([file, range]) =>
          `@font-face{font-family:'Unbounded';font-style:normal;font-weight:200 900;font-display:swap;src:url('${esc(`${fonts}${file}`)}') format('woff2');unicode-range:${range}}`,
      ).join("")
    : "";
  const page = `<!doctype html>
<html lang="${lang}" dir="ltr" xmlns="http://www.w3.org/1999/xhtml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no">
${EMAIL_DARK_HEAD}
${stars}<title>${esc(doc.subject)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><style>body,table,td,p,a,span,b,h1,h2{font-family:'Segoe UI',Arial,sans-serif!important}</style><![endif]-->
<style>
body{margin:0!important;padding:0!important;width:100%!important}
a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important}
@media (max-width:620px){${PHONE.join("")}}
</style>
${fonts ? `<!--[if !mso]><!--><style>@font-face{font-family:'Geist';font-style:normal;font-weight:100 900;font-display:swap;size-adjust:98%;src:url('${esc(`${fonts}${FONT}`)}') format('woff2')}${display}</style><!--<![endif]-->` : ""}
</head>
<body class="body bg" style="margin:0;padding:0;width:100%;background:${L.page};-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;mso-hide:all">${esc(doc.preheader)}${FILLER}</div>
<div role="article" aria-roledescription="email" aria-label="${esc(doc.subject)}" lang="${lang}" dir="ltr">
<table role="presentation" class="bg bgt" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${L.page}">
<tr><td align="center" class="px" style="padding:32px 24px 0">
<!--[if mso]><table role="presentation" width="552" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:552px;margin:0 auto">
<tr><td class="card" style="background:${L.card};border:1px solid ${L.border};border-radius:20px;padding:0;box-shadow:${LIFT_CARD}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td class="padh" style="background:${L.card};border-radius:19px 19px 0 0;padding:12px 12px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="background:${HERO.night};border-radius:14px"><a href="${esc(art.home)}" target="_blank" style="display:block;text-decoration:none">${hero}</a></td></tr></table></td></tr>
<tr><td class="pad" style="background:${L.card};border-radius:0 0 19px 19px;padding:28px 32px 32px">
${doc.scene ? scene(doc.scene, src) : ""}<h1 class="h1 ink" style="margin:0 0 16px;${DISPLAY_P};font-size:22px;line-height:30px;font-weight:600;letter-spacing:-0.01em;color:${L.ink}">${html(doc.headline)}</h1>
${body}
</td></tr>
</table>
</td></tr>
<tr><td align="center" style="padding:28px 8px 40px">
<a href="${esc(art.home)}" target="_blank" style="display:inline-block;text-decoration:none"><img src="${esc(src(FOOTER_MARK.file))}" width="${FOOTER_MARK.size}" height="${FOOTER_MARK.size}" alt="" style="display:block;border:0;outline:none;width:${FOOTER_MARK.size}px;height:${FOOTER_MARK.size}px;border-radius:9px;box-shadow:0 8px 24px rgba(229,50,45,.32)"></a>
<div style="height:12px;line-height:12px;font-size:12px">&nbsp;</div>
${doc.footer.map((f) => `<p class="fa" style="margin:0 0 6px;${PW};font-size:13px;line-height:19px;color:${L.faint};text-align:center">${html(f)}</p>`).join("\n")}
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</div>
</body>
</html>`;
  const parts = [doc.headline, ...doc.blocks.map(text).filter(Boolean), doc.footer.map(plain).join("\n")];
  return { html: page, text: `${parts.join("\n\n")}\n`, inline: inline() };
}
