import { and, type Database, desc, eq, gt, ne, schema } from "@cyryx-orbit/db";

const { sessions } = schema;

// Return a short device description only. The raw user agent can contain private strings.
function device(ua: string | null) {
  const s = ua ?? "";
  if (/^Orbit Apple Watch(?: |$)/.test(s)) return "Apple Watch";
  if (/^Orbit Wear OS(?: |$)/.test(s)) return "Wear OS";
  const os = /Android/i.test(s)
    ? "Android"
    : /iPhone|iPad/i.test(s)
      ? "iOS"
      : /Windows/i.test(s)
        ? "Windows"
        : /Macintosh|Mac OS X/i.test(s)
          ? "macOS"
          : /Linux/i.test(s)
            ? "Linux"
            : "";
  const browser = /Electron/i.test(s)
    ? "Orbit Desktop"
    : /Edg[A-Za-z]*\//.test(s)
      ? "Edge"
      : /Firefox|FxiOS/i.test(s)
        ? "Firefox"
        : /Chrome|CriOS/i.test(s)
          ? "Chrome"
          : /Safari/i.test(s)
            ? "Safari"
            : "";
  return [browser, os].filter(Boolean).join(" · ");
}

export async function signedInDevices(db: Database, userId: string, currentId: string) {
  const rows = await db
    .select({ id: sessions.id, ua: sessions.userAgent, created: sessions.createdAt })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), gt(sessions.expiresAt, new Date())))
    .orderBy(desc(sessions.createdAt), desc(sessions.id));
  return rows.map((row) => ({
    id: row.id,
    device: device(row.ua),
    signedInAt: row.created.toISOString(),
    current: row.id === currentId,
  }));
}

export async function endOtherSession(
  db: Database,
  userId: string,
  currentId: string,
  target: string,
  forget: (token: string) => void,
) {
  const [ended] = await db
    .delete(sessions)
    .where(
      and(
        eq(sessions.userId, userId),
        eq(sessions.id, target),
        ne(sessions.id, currentId),
        gt(sessions.expiresAt, new Date()),
      ),
    )
    .returning({ token: sessions.token });
  if (!ended) return false;
  forget(ended.token);
  return true;
}
