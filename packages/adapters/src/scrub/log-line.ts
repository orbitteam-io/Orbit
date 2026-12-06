/** A log line a person chose to send with a problem report, without what would say who or where they are. */

import { urlOrigin } from "./paths";
import { scrubText } from "./text";

/**
 * An address in text, a bracketed IPv6 host included (`http://[::1]:3000/…`). A scheme spans its run of
 * `[a-z0-9+.-]`, so an address can start only at the first letter starting a word in that run; the lazy lookbehind
 * skips later ones, which would read the run to its end again.
 */
const ADDRESS_IN_TEXT =
  /\b[a-z](?<!\b[a-z][a-z0-9+.-]*?[a-z])[a-z0-9+.-]*:\/\/(?:[^\s"'<>()[\]{}@/]*@)?(?:\[[\w:.%-]*\])?[^\s"'<>()[\]{}]*/gi;
/** An address's scheme and host by pattern, for one that no longer parses. */
const ADDRESS_HEAD = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#@]*@)?(?:\[[^\]]*\]|[^/?#:]*)(?::\d+)?/i;
/**
 * A host named only on a local network (`someones-laptop.local`) as the first group: a person's or a computer's
 * name. Where none starts, the rest of the dotted name is consumed whole: a later start has only endings this one
 * had, and trying each would be quadratic on the name.
 */
const LOCAL_HOST_OR_NAME = /(\b[\w-]+(?:\.[\w-]+)*\.(?:local|lan|internal|home\.arpa)\b)|\b[\w-]+(?:\.[\w-]+)*/gi;
/**
 * Home folders on macOS, Linux and Windows (either slash), and Windows' variable for one. A Windows account name
 * may hold spaces (`C:\Users\Jane Doe\…`) and is taken whole when a separator follows it.
 */
const HOME_FOLDER =
  /(?:\/Users\/|\/home\/|[A-Za-z]:[\\/]+Users[\\/]+)(?:[^\\/\s"']+(?: [^\\/\s"']+)*(?=[\\/])|[^\\/\s"']+)|%USERPROFILE%/gi;
/** A cookie header's value, whatever its cookies are named. */
const COOKIE_VALUE = /\b((?:set-)?cookie["']?\s*[:=]\s*)[^\r\n]+/gi;

/** The most a log line keeps; a longer one is cut. */
export const LOG_LINE_MAX = 1000;
/** What a sender's known values become (`scrubLogLine`'s `known`). */
export type KnownLabel = "server" | "computer" | "workspace" | "agent" | "person";

type Known = ReadonlyArray<readonly [value: string, label: KnownLabel]>;

/** `text` with every known value replaced by its label, longest value first. */
const labeled = (text: string, known: Known): string =>
  known.reduce((out, [value, label]) => out.split(value).join(`[${label}]`), text);

/** An address cut to its origin, with `/…` standing for whatever came after it. */
function addressShape(address: string): string {
  // A host that a known value became (`[computer].local`) no longer parses, so its head is read by pattern.
  const head = urlOrigin(address) ?? ADDRESS_HEAD.exec(address)?.[0];
  if (!head) return address;
  const origin = head.replace(/\/\/[^/?#@]*@/, "//");
  const rest = address.slice(origin.length);
  return address.length > origin.length && rest !== "/" ? `${origin}/…` : origin;
}

/**
 * One log line for a problem report: known values (but the server's) as their labels, cookie values and addresses
 * cut, `scrubText`, local host names and home folders masked, then the server's value too, all cut to
 * `LOG_LINE_MAX`. Scrubbing a scrubbed line gives the same line.
 */
export function scrubLogLine(line: string, known: Known = []): string {
  // Longest first, so a computer named "box" never takes part of "box-2".
  const values = known.filter(([value]) => value.trim().length >= 3).sort((a, b) => b[0].length - a[0].length);
  // Addresses are cut before `scrubText`, so a password inside one (`postgres://user:p!ss@host`) leaves with its
  // credentials instead of in part through the email mask; the server's host is labeled at the very end.
  const named = labeled(
    line,
    values.filter(([, label]) => label !== "server"),
  );
  const cut = named.replace(COOKIE_VALUE, "$1***").replace(ADDRESS_IN_TEXT, addressShape);
  const masked = scrubText(cut)
    .replace(LOCAL_HOST_OR_NAME, (whole, host?: string) => (host ? "[host]" : whole))
    .replace(HOME_FOLDER, "~");
  const out = labeled(masked, values);
  return out.length > LOG_LINE_MAX ? out.slice(0, LOG_LINE_MAX) : out;
}
