/** Reuse only an origin's own homepage mark within the workspace that fetched it. */
const marks = new Map<string, { until: number; src: string }>();
export function rememberHomepageIcon(orgId: string, url: URL, src: string | null) {
  if (
    !orgId ||
    url.pathname !== "/" ||
    url.protocol !== "https:" ||
    !src ||
    !/^data:image\/(png|jpeg|webp);base64,/.test(src)
  )
    return;
  const key = `${orgId}:${url.origin}`;
  marks.delete(key);
  if (marks.size >= 128) marks.delete(marks.keys().next().value ?? "");
  marks.set(key, { until: Date.now() + 3600000, src });
}

export function homepageIcon(orgId: string, server: string) {
  const origin = URL.parse(server)?.origin;
  if (!origin) return null;
  const entry = marks.get(`${orgId}:${origin}`);
  return entry && entry.until > Date.now() ? entry.src : null;
}
