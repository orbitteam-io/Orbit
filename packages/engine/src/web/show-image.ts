import { type ArtifactActor, type ArtifactDeps, createFileArtifact } from "../artifacts";
import { pictureSize } from "../image-size";
import { rasterPicture, SVG_TYPE, sanitizeSvg } from "../live/svg";
import { fetchWebPicture } from "../live/web-pictures";
import { outboundRefusal } from "../outbound";
import { replyThreadOf } from "../runs";
import type { ToolDefinition } from "../tools/types";
import { errorText, usageRecorder } from "./http";
import { recordOf, stringOf } from "./image-results";
import { SHOW_IMAGE_LIMITS, SHOW_IMAGE_TOOL, WEB_USAGE_PROVIDER, type WebToolDeps } from "./names";

/** How many runs' counts of shown pictures are kept at once; past it the oldest goes. */
const COUNTED_RUNS = 500;
const TITLE_LENGTH = 120;

const EXTENSION_OF = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
  ["image/gif", "gif"],
]);

/** What a call asked to show: each picture's address (http turns https once it is brought) and its title. */
function askedPictures(input: Record<string, unknown>): { url: string; title: string }[] {
  const asked: { url: string; title: string }[] = [];
  for (const raw of Array.isArray(input.images) ? (input.images as unknown[]) : []) {
    const picture = recordOf(raw);
    const url = stringOf(picture.url).trim();
    const title = stringOf(picture.title).replace(/\s+/g, " ").trim().slice(0, TITLE_LENGTH);
    if (url) asked.push({ url, title });
  }
  return asked;
}

/** A title for a picture given none: the words of its file's name in the address, else "Picture N". */
function pictureTitle(url: string, index: number): string {
  let fileName = "";
  try {
    fileName = decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "");
  } catch {
    // An address or a name that doesn't decode: the numbered title.
  }
  const words = fileName
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .replace(/[-_+]+/g, " ")
    .trim();
  // A hash or an id tells a person nothing.
  const tells = words.length > 0 && words.length <= 60 && /[a-z]{3}/i.test(words) && !/^[0-9a-f\s]{16,}$/i.test(words);
  return tells ? words : `Picture ${index + 1}`;
}

/** A file name from a title: its letters and digits joined by dashes, or "picture". */
function fileSlug(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 48)
    .replace(/-+$/, "");
  return slug || "picture";
}

type Shown = { id: string; version: number; title: string; width?: number; height?: number };

/** Pictures shown so far, by run, for the newest runs a web tool source served; one per source, kept across calls. */
export function shownPictures() {
  const byRun = new Map<string, number>();
  return {
    of: (runId: string) => byRun.get(runId) ?? 0,
    add(runId: string, count: number) {
      const total = (byRun.get(runId) ?? 0) + count;
      byRun.delete(runId);
      if (byRun.size >= COUNTED_RUNS) byRun.delete(byRun.keys().next().value as string);
      byRun.set(runId, total);
    },
  };
}

/** `show_image`: pictures brought from the web and saved where the run posts, so its reply carries them. */
export function showImageTool(
  deps: WebToolDeps,
  artifacts: ArtifactDeps,
  shownBefore: ReturnType<typeof shownPictures>,
): ToolDefinition {
  const record = usageRecorder(deps, WEB_USAGE_PROVIDER);
  return {
    name: SHOW_IMAGE_TOOL,
    scope: "",
    description:
      "Show pictures from the web in this conversation: each one whose address you have (a photo, a product, a cover, a chart someone published) goes on your reply as a picture people see, instead of a link they must open. Use it whenever a picture is what you are talking about; give the picture's own address (https://…jpg, .png, .webp, .gif), not its page's. After it, don't paste those addresses again or describe the pictures at length: people see them.",
    inputSchema: {
      type: "object",
      properties: {
        images: {
          type: "array",
          minItems: 1,
          maxItems: SHOW_IMAGE_LIMITS.perCall,
          items: {
            type: "object",
            properties: {
              url: { type: "string", minLength: 1, maxLength: 2048, description: "The picture's own address." },
              title: { type: "string", maxLength: 120, description: "What it is, in a few words (its file's name)." },
            },
            required: ["url"],
            additionalProperties: false,
          },
        },
      },
      required: ["images"],
      additionalProperties: false,
    },
    describe: (input) => ({
      title: "Show pictures",
      detail: askedPictures(input)
        .map((picture) => picture.url)
        .join("\n"),
    }),
    async execute(input, ctx) {
      const asked = askedPictures(input).slice(0, SHOW_IMAGE_LIMITS.perCall);
      if (asked.length === 0) return { content: "Give at least one picture's address.", isError: true };
      const room = SHOW_IMAGE_LIMITS.perRun - shownBefore.of(ctx.runId);
      if (room <= 0) {
        return {
          content: `You already showed ${SHOW_IMAGE_LIMITS.perRun} pictures in this turn: give the others as links.`,
          isError: true,
        };
      }
      const actor: ArtifactActor = {
        type: "agent",
        agentId: ctx.agentId,
        channelId: ctx.channelId,
        threadId: replyThreadOf(ctx),
        runId: ctx.runId,
      };
      const shown: Shown[] = [];
      const failed: string[] = [];
      for (const [index, picture] of asked.entries()) {
        if (shown.length >= room) {
          failed.push(`${picture.url}: over ${SHOW_IMAGE_LIMITS.perRun} pictures in one turn`);
          continue;
        }
        try {
          // Like any address the run asks for, this one may not carry what it read in private (ADR 0117).
          const refused = await outboundRefusal(ctx, picture.url);
          if (refused) throw new Error(refused.content);
          const got = await fetchWebPicture(
            picture.url,
            { fetch: deps.fetch, resolveHost: deps.resolveHost },
            ctx.signal,
          );
          // An SVG is shown as a PNG drawn from what the sanitizer rebuilt, never as the web's own markup.
          const kept =
            got.contentType === SVG_TYPE
              ? await rasterPicture({ bytes: sanitizeSvg(got.bytes).bytes, contentType: SVG_TYPE })
              : got;
          if (!kept) throw new Error("an SVG can't be shown here: pick a PNG, JPEG, WebP or GIF of it");
          const title = picture.title || pictureTitle(got.url, index);
          const file = await createFileArtifact(artifacts, actor, ctx.orgId, {
            title,
            name: `${fileSlug(title)}.${EXTENSION_OF.get(kept.contentType) ?? "png"}`,
            bytes: kept.bytes,
            contentType: kept.contentType,
            note: `From ${new URL(got.url).host}`,
          });
          const content = file.content.kind === "file" ? file.content : null;
          shown.push({ id: file.id, version: file.version, title: file.title, ...pictureSize(content ?? {}) });
        } catch (error) {
          failed.push(`${picture.url.slice(0, 200)}: ${errorText(error)}`);
        }
      }
      if (shown.length > 0) {
        shownBefore.add(ctx.runId, shown.length);
        await record(ctx, "show-image");
      }
      const missed =
        failed.length > 0
          ? `\nNot shown (give these as links, or try the picture's own address):\n${failed.join("\n")}`
          : "";
      if (shown.length === 0) return { content: `No picture was shown.${missed}`, isError: true };
      const placed = shown.length === 1 ? "The picture goes" : `${shown.length} pictures go`;
      const ids = shown.map((file) => file.id).join(", ");
      return {
        content: `${placed} on your reply, in this order, as pictures people see in the chat (file ids: ${ids}). Don't paste their addresses again or describe them at length.${missed}`,
        data: { artifacts: shown },
      };
    },
  };
}
