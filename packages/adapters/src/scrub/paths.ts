/** Addresses and paths in reports, reduced to their shape. */

/** Collections whose next segment is a name someone chose: a wiki page's slug, a file's path, a secret's name. */
const CHOSEN_NAMES = new Set(["wiki", "pages", "files", "secrets"]);

/** Whether a path segment is an id, a token or a chosen name. */
function identifies(segment: string, previous: string | undefined): boolean {
  if (/\d/.test(segment) || segment.length >= 24) return true;
  return segment !== "" && CHOSEN_NAMES.has(previous ?? "") && !CHOSEN_NAMES.has(segment);
}

/**
 * A path with each id, token and chosen name as `:id`: a segment with a digit, one of 24 characters or more, or one
 * right after a collection of named things (`/org/:id/wiki/:id`, `/wiki/pages/:id/history`).
 */
export const pathPattern = (path: string): string => {
  const segments = path.split("/");
  return segments.map((segment, i) => (identifies(segment, segments[i - 1]) ? ":id" : segment)).join("/");
};

/** An address as its origin and path pattern, with no query, fragment or credentials. */
export function urlPattern(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return pathPattern(url.split(/[?#]/)[0] ?? "");
  }
  return `${parsed.protocol}//${parsed.host}${pathPattern(parsed.pathname)}`;
}

/** An address's origin (`https://example.com`), or null when it has none. */
export function urlOrigin(url: string): string | null {
  try {
    const { protocol, host } = new URL(url);
    return host ? `${protocol}//${host}` : null;
  } catch {
    return null;
  }
}
