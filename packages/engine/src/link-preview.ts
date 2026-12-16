import type { Database } from "@cyryx-orbit/db";
import { previewLinks, previewQueryAllowed } from "@cyryx-orbit/ui/markdown";
import { isConfidential, threadIsConfidential } from "./confidential";
import { messageCard } from "./message-links";
import { getMessage } from "./messages";
import { fetchPublicDocument, isPublicHostName, type PublicDocument } from "./net-guard";
import { rememberHomepageIcon } from "./site-icons";

type Read = typeof fetchPublicDocument;
const icons = new Map<string, { expires: number; value: string }>();
function asset(raw: string, base: URL) {
  try {
    const url = new URL(raw, base);
    if (url.origin === base.origin && !url.username && !url.password && !url.search && !url.hash) return url;
  } catch {}
  return null;
}
function raster({ body: b, contentType }: PublicDocument, icon: boolean) {
  const type = contentType?.split(";")[0]?.trim().toLowerCase();
  if (b.length < 16) return null;
  if (
    (type === "image/png" && b.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") ||
    (type === "image/jpeg" && b.subarray(0, 3).toString("hex") === "ffd8ff") ||
    (type === "image/webp" && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") ||
    (icon && (type === "image/x-icon" || type === "image/vnd.microsoft.icon") && b.readUInt32LE(0) === 65536)
  ) {
    return "data:" + type + ";base64," + b.toString("base64");
  }
  return null;
}
async function image(url: URL | null, icon: boolean, read: Read, orgId: string) {
  if (!url) return null;
  const key = `${orgId}:${url.href}`;
  const cached = icons.get(key);
  if (icon && cached && cached.expires > Date.now()) return cached.value;
  try {
    const value = raster(
      await read(url, {
        maxBytes: icon ? 48000 : 256000,
        timeoutMs: 3500,
        accept: "image/png,image/jpeg,image/webp,image/x-icon",
      }),
      icon,
    );
    if (icon && value) {
      if (icons.size >= 128) icons.delete(icons.keys().next().value ?? "");
      icons.set(key, { expires: Date.now() + 3600000, value });
    }
    return value;
  } catch {
    return null;
  }
}
const plain = (s: string, size: number) =>
  s
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, size);

// Use only provider-owned endpoints and media CDNs. Never follow an endpoint supplied by page markup.
function providerFor(host: string): [string, RegExp] | null {
  if (/^(?:(?:(?:www|music|m)\.)?youtube\.com|youtu\.be)$/.test(host))
    return ["https://www.youtube.com/oembed", /^(?:i\d*\.ytimg\.com|img\.youtube\.com)$/];
  if (/^(?:(?:www|player)\.)?vimeo\.com$/.test(host))
    return ["https://vimeo.com/api/oembed.json", /^i\.vimeocdn\.com$/];
  if (host === "open.spotify.com")
    return ["https://open.spotify.com/oembed", /^(?:i\.scdn\.co|image-cdn-ak\.spotifycdn\.com)$/];
  if (/^(?:(?:www|m|vm|vt)\.)?tiktok\.com$/.test(host))
    return ["https://www.tiktok.com/oembed", /^[a-z0-9-]+\.(?:tiktokcdn|tiktokcdn-us|tiktokcdn-eu)\.com$/];
  return null;
}

function previewImage(raw: string, page: URL, cdn?: RegExp) {
  if (!raw) return null;
  const remote = URL.parse(raw);
  if (
    remote &&
    cdn?.test(remote.hostname) &&
    remote.protocol === "https:" &&
    !remote.username &&
    !remote.password &&
    !remote.port &&
    !remote.hash &&
    remote.href.length <= 2048
  )
    return remote;
  return asset(raw, page);
}

async function mediaMetadata(page: URL, endpoint: string, read: Read) {
  const url = new URL(endpoint);
  url.searchParams.set("url", page.href);
  url.searchParams.set("format", "json");
  const doc = await read(url, { maxBytes: 64000, timeoutMs: 3500, accept: "application/json" });
  if (doc.contentType?.split(";")[0]?.trim().toLowerCase() !== "application/json") return null;
  const data = JSON.parse(doc.body.toString("utf8"));
  return {
    title:
      (typeof data?.title === "string" && plain(data.title, 160)) ||
      (typeof data?.author_name === "string" ? plain(data.author_name, 160) : ""),
    image: typeof data?.thumbnail_url === "string" ? data.thumbnail_url : "",
    provider: typeof data?.provider_name === "string" ? plain(data.provider_name, 80) : "",
  };
}

/** Only a public, plain HTTPS link selected by the reader, never an ambient fetch when opening chat. */
export async function publicPreview(raw: string, workspace: string, read: Read = fetchPublicDocument, orgId = "") {
  if (raw.length > 1500 || !previewQueryAllowed(raw) || /[#\\]/.test(raw)) return null;
  const url = URL.parse(raw);
  if (
    !url ||
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    url.hostname === URL.parse(workspace)?.hostname ||
    !isPublicHostName(url.hostname)
  )
    return null;
  const provider = providerFor(url.hostname);
  const doc = await read(url, { maxBytes: 512000, timeoutMs: 4500, accept: "text/html" }).catch((error) => {
    if (!provider) throw error;
    return null;
  });
  const html = doc?.contentType?.split(";")[0]?.trim().toLowerCase() === "text/html";
  if (!html && !provider) return null;
  let title = "",
    icon = "";
  const meta = new Map<string, string>();
  const pictures = ["og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"];
  const accepted = new Set([
    ...pictures,
    "og:title",
    "twitter:title",
    "og:description",
    "twitter:description",
    "description",
    "og:site_name",
  ]);
  const rewriter = new HTMLRewriter()
    .on("head title", {
      text(t) {
        if (title.length < 300) title += t.text;
      },
    })
    .on("head meta", {
      element(e) {
        const key = (e.getAttribute("property") || e.getAttribute("name"))?.toLowerCase();
        const value = e.getAttribute("content") ?? "";
        if (!key || !accepted.has(key) || meta.has(key) || !value.trim()) return;
        if (pictures.includes(key)) {
          if (value.length > 2048) return;
          const image = previewImage(value.trim(), url, provider?.[1]);
          if (image) meta.set(key, image.href);
        } else {
          const text = plain(value, 300);
          if (text) meta.set(key, text);
        }
      },
    })
    .on("head link", {
      element(e) {
        if (!icon && e.getAttribute("rel")?.toLowerCase().split(/\s+/).includes("icon"))
          icon = e.getAttribute("href") ?? "";
      },
    });
  if (html && doc) await rewriter.transform(new Response(doc.body.toString("utf8"))).text();
  title = meta.get("og:title") || meta.get("twitter:title") || plain(title, 160);
  let description =
    meta.get("og:description") ||
    meta.get("twitter:description") ||
    meta.get("description") ||
    meta.get("og:site_name") ||
    "";
  const picture = pictures.map((key) => meta.get(key)).find(Boolean);
  let media = picture ? new URL(picture) : null;
  if (provider && (!title || !media)) {
    const details = await mediaMetadata(url, provider[0], read).catch(() => null);
    if (details) {
      title ||= details.title;
      description ||= details.provider;
      media ??= previewImage(details.image, url, provider[1]);
    } else if (!html) return null;
  }
  const [logo, thumbnail] = await Promise.all([
    image(asset(icon || "/favicon.ico", url), true, read, orgId),
    image(media, false, read, orgId),
  ]);
  rememberHomepageIcon(orgId, url, logo);
  return {
    host: url.hostname,
    title: plain(title, 160) || url.hostname,
    description: plain(description, 300),
    icon: logo,
    thumbnail,
  };
}

export async function messagePreview(
  db: Database,
  userId: string,
  orgId: string,
  messageId: string,
  url: string,
  workspace: string,
  read: Read = fetchPublicDocument,
) {
  await messageCard(db, userId, orgId, messageId);
  const message = await getMessage(db, orgId, messageId);
  if (!message || message.deletedAt || !previewLinks(message.body).includes(url)) return null;
  if (
    message.meta.secretRequestId ||
    message.meta.approvalId ||
    isConfidential(message.meta) ||
    (await threadIsConfidential(db, orgId, message.threadId ?? message.id))
  )
    return null;
  return publicPreview(url, workspace, read, orgId).catch(() => null);
}
