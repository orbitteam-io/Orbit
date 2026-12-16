import type { NewShape } from "@cyryx-orbit/live/canvas";
import { catalogFontNamed, FONT_WEIGHTS, nearestWeight } from "@cyryx-orbit/live/fonts";

// This frame only receives newly constructed nodes. Its load event is for this constant document, never the source.
const SHELL = `<!doctype html><html><head>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'">
<style>* { animation: none !important; transition: none !important }</style>
</head><body></body></html>`;
const tags = new Set(
  "img style main article section aside nav header footer address figure figcaption div span h1 h2 h3 h4 h5 h6 p br hr a strong b i em small u s mark sub sup blockquote pre code time ol ul li dl dt dd table thead tbody tfoot tr th td caption label button fieldset legend details summary".split(
    " ",
  ),
);
const MAX_SHAPES = 1000;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const px = (s: string) => Number.parseFloat(s) || 0;

// Also strip resource-bearing CSS before insertion. The frame CSP covers escaped functions and indirect references.
function css(value: string) {
  const local = value
    .replace(/@import\s+[^;{}]*;/gi, "")
    .replace(/@font-face\s*\{[^{}]*\}/gi, "")
    .replace(/url\s*\([^()]*\)/gi, "none");
  return /@import|@font-face|(?:url|image-set)\s*\(/i.test(local) ? "" : local;
}

// The live-file uploader replaces these temporary raster URLs with local asset IDs.
function raster(value: string | null) {
  const match = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value ?? "");
  if (!match?.[2] || match[2].length % 4) return false;
  const prefix = atob(match[2].slice(0, 24));
  switch (match[1]) {
    case "png":
      return prefix.startsWith("\x89PNG\r\n\x1a\n");
    case "jpeg":
      return prefix.startsWith("\xff\xd8\xff");
    case "gif":
      return /^GIF8[79]a/.test(prefix);
    case "webp":
      return prefix.startsWith("RIFF") && prefix.slice(8, 12) === "WEBP";
    default:
      return false;
  }
}

/** Parse off-document, with no browsing context. Copy plain layout and text only, never attributes that can act. */
export function copyScreenContent(source: string, target: Document) {
  if (!source.trim() || source.length > 200_000) throw new Error("Expected 1 to 200000 characters of screen markup");
  const inert = document.implementation.createHTMLDocument("");
  inert.documentElement.innerHTML = source;
  let count = 0;
  function copy(from: Element, to: Element, depth: number) {
    if (depth > 64) throw new Error("Screen nesting exceeds 64 levels");
    for (const attr of from.attributes) {
      if (attr.name === "style") to.setAttribute("style", css(attr.value));
      else if (/^(?:class|id|hidden|dir|lang|open|colspan|rowspan|data-[\w-]+|aria-[\w-]+)$/.test(attr.name))
        to.setAttribute(attr.name, attr.value);
    }
    if (from.localName === "style") {
      to.textContent = css(from.textContent ?? "");
      return;
    }
    for (const child of from.childNodes) {
      if (++count > 5000) throw new Error("Screen exceeds 5000 nodes");
      if (child.nodeType === 3) to.append(target.createTextNode(child.textContent ?? ""));
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      if (el.namespaceURI !== "http://www.w3.org/1999/xhtml" || !tags.has(el.localName)) continue;
      const image = el.localName === "img";
      const src = image ? el.getAttribute("src") : null;
      const allowed = src && raster(src);
      const node = target.createElement(image && !allowed ? "span" : el.localName);
      if (image) {
        const alt = el.getAttribute("alt") ?? "";
        if (src && allowed) {
          node.setAttribute("src", src);
          node.setAttribute("alt", alt);
          for (const dimension of ["width", "height"]) {
            const value = el.getAttribute(dimension);
            if (value && /^\d{1,4}$/.test(value)) node.setAttribute(dimension, value);
          }
        } else node.textContent = alt;
      }
      copy(el, node, depth + 1);
      to.append(node);
    }
  }
  if (inert.head) copy(inert.head, target.head, 0);
  if (inert.body) copy(inert.body, target.body, 0);
  for (const attr of ["lang", "dir", "class", "id", "style"]) {
    const value = inert.documentElement.getAttribute(attr);
    if (value) target.documentElement.setAttribute(attr, attr === "style" ? css(value) : value);
  }
}

function color(value: string, opacity: number) {
  const rgb = /^rgba?\(\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/.exec(value);
  if (!rgb) return "none";
  const alpha = Math.round(255 * opacity * Number(rgb[4] ?? 1));
  if (!alpha) return "none";
  const hex = (n: number) =>
    Math.round(clamp(n, 0, 255))
      .toString(16)
      .padStart(2, "0");
  return (
    "#" +
    rgb
      .slice(1, 4)
      .map((n) => hex(Number(n)))
      .join("") +
    (alpha < 255 ? hex(alpha) : "")
  );
}

function gradient(image: string, opacity: number) {
  if (!image.startsWith("linear-gradient(") || image.includes("), linear-gradient(")) return;
  const stops = image.match(/rgba?\([^)]*\)/g);
  if (!stops?.length || stops.length < 2) return;
  const angle = /^linear-gradient\((-?[\d.]+)deg/.exec(image);
  const directions: Record<string, number> = {
    right: 90,
    left: 270,
    top: 0,
    bottom: 180,
    "bottom right": 135,
    "bottom left": 225,
    "top right": 45,
    "top left": 315,
  };
  const dir = /^linear-gradient\(to ([a-z ]+),/.exec(image)?.[1];
  return {
    from: color(stops[0] ?? "", opacity).replace("none", "#00000000"),
    to: color(stops.at(-1) ?? "", opacity).replace("none", "#00000000"),
    angle: angle ? Number(angle[1]) : (directions[dir ?? ""] ?? 180),
  };
}

function shapesOf(doc: Document, width: number, height: number, family: string) {
  const metrics = document.createElement("canvas").getContext("2d");
  const win = doc.defaultView;
  if (!win) throw new Error("Screen layout is unavailable");
  const computed = win.getComputedStyle.bind(win);
  const shapes: NewShape[] = [];
  function add(shape: NewShape, r: DOMRect) {
    const x = clamp(r.left, 0, width),
      y = clamp(r.top, 0, height);
    const w = clamp(r.right, 0, width) - x,
      h = clamp(r.bottom, 0, height) - y;
    if (!(w > 0 && h > 0)) return;
    if (shapes.length >= MAX_SHAPES) throw new Error("Screen exceeds 1000 editable layers");
    shapes.push({ ...shape, x, y, w, h });
  }
  function visit(el: Element, parentOpacity: number) {
    const style = computed(el);
    const opacity = parentOpacity * Number(style.opacity || 1);
    if (style.display === "none" || !opacity || style.contentVisibility === "hidden") return;
    const visible = style.visibility !== "hidden" && style.visibility !== "collapse";
    const rect = el.getBoundingClientRect();
    if (visible) {
      const fill = color(style.backgroundColor, opacity);
      const bg = gradient(style.backgroundImage, opacity);
      const border = px(style.borderTopWidth);
      const stroke = border ? color(style.borderTopColor, opacity) : "none";
      if (fill !== "none" || stroke !== "none" || bg) {
        const radius =
          px(style.borderTopLeftRadius) *
          (style.borderTopLeftRadius.endsWith("%") ? Math.min(rect.width, rect.height) / 100 : 1);
        const viewport =
          el === doc.documentElement ||
          (el === doc.body &&
            color(computed(doc.documentElement).backgroundColor, 1) === "none" &&
            computed(doc.documentElement).backgroundImage === "none");
        add(
          {
            type: "shape",
            kind:
              radius > 0 &&
              (style.borderTopLeftRadius.endsWith("%") || rect.width === rect.height) &&
              radius >= Math.min(rect.width, rect.height) / 2
                ? "ellipse"
                : "rect",
            fill,
            stroke,
            radius: Math.min(200, radius),
            ...(border ? { strokeWidth: clamp(border, 1, 24) } : {}),
            ...(bg ? { gradient: bg } : {}),
          },
          viewport ? new DOMRect(0, 0, width, height) : rect,
        );
      }
    }
    if (visible && el.localName === "img") {
      const asset = el.getAttribute("src");
      if (asset && raster(asset))
        add(
          {
            type: "image",
            asset,
            alt: el.getAttribute("alt") ?? "",
            radius: Math.min(200, px(style.borderTopLeftRadius)),
          },
          rect,
        );
    }
    for (const child of el.childNodes) {
      if (child.nodeType === 1) visit(child as Element, opacity);
      if (!visible || child.nodeType !== 3) continue;
      const raw = child.textContent ?? "";
      if (!raw.trim()) continue;
      const ink = color(style.color, opacity);
      if (ink === "none") continue;
      const text = style.whiteSpace.startsWith("pre") ? raw : raw.trim().replace(/\s+/g, " ");
      if (text.length > 20000) throw new Error("Screen text exceeds 20000 characters in one layer");
      const range = doc.createRange();
      range.selectNodeContents(child);
      const bounds = range.getBoundingClientRect();
      const size = clamp(px(style.fontSize), 4, 1000);
      const lineHeight = clamp(px(style.lineHeight) / size || 1.2, 0.8, 3);
      const font = style.fontFamily.split(",").map(catalogFontNamed).find(Boolean);
      const weight = nearestWeight(font ?? { weights: FONT_WEIGHTS }, px(style.fontWeight) || 400);
      const align =
        style.textAlign === "center"
          ? "center"
          : style.textAlign === "right" || style.textAlign === "end"
            ? "right"
            : "left";
      const tracking = clamp(Math.round((px(style.letterSpacing) * 1000) / size), -200, 1000);
      if (!bounds.width || !bounds.height) continue;
      // A substituted font may be wider than the original. Keep a single source line intact.
      let lineWidth = bounds.width;
      if (metrics && !font && range.getClientRects().length === 1) {
        metrics.font = `${weight} ${size}px ${family}`;
        const label = style.textTransform === "uppercase" ? text.toUpperCase() : text;
        lineWidth = Math.max(
          lineWidth,
          metrics.measureText(label).width + size * 0.25 + (tracking * size * label.length) / 1000,
        );
      }
      const extra = Math.ceil(lineWidth) + 2 - bounds.width;
      const dx = align === "center" ? extra / 2 : align === "right" ? extra : 0;
      add(
        {
          type: "text",
          text,
          style: {
            size,
            color: ink,
            align,
            valign: "top",
            padding: 0,
            weight,
            lineHeight,
            tracking,
            caps: style.textTransform === "uppercase",
            ...(font ? { font: font.id } : {}),
          },
        },
        new DOMRect(bounds.x - dx, bounds.y, bounds.width + extra, Math.max(bounds.height, size * lineHeight)),
      );
    }
  }
  visit(doc.documentElement, 1);
  if (!shapes.length) throw new Error("No visible editable layers in this screen");
  return shapes;
}

/** Return editable layers in CSS pixels relative to the screen. Nothing from the source reaches the host page. */
export async function measureScreen(
  source: string,
  width: number,
  height: number,
  family = getComputedStyle(document.body).fontFamily,
): Promise<NewShape[]> {
  if (![width, height].every((n) => Number.isFinite(n) && n >= 1 && n <= 8192))
    throw new Error("Screen dimensions must be between 1 and 8192 pixels");
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = `position:fixed;left:-20000px;top:0;width:${width}px;height:${height}px;border:0;opacity:0;pointer-events:none`;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error("Screen layout timed out")), 3000);
      frame.onload = () => resolve();
      frame.srcdoc = SHELL;
      document.body.append(frame);
    });
    const doc = frame.contentDocument;
    if (!doc?.head.querySelector('meta[http-equiv="Content-Security-Policy"]'))
      throw new Error("Screen layout sandbox is unavailable");
    copyScreenContent(source, doc);
    if (doc.images.length) {
      clearTimeout(timeout);
      await Promise.race([
        Promise.all(
          Array.from(doc.images, async (image) => {
            try {
              await image.decode();
            } catch {
              const alt = doc.createElement("span");
              alt.textContent = image.alt;
              image.replaceWith(alt);
            }
          }),
        ),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error("Screen image decoding timed out")), 3000);
        }),
      ]);
    }
    return shapesOf(doc, width, height, family);
  } finally {
    clearTimeout(timeout);
    frame.remove();
  }
}
