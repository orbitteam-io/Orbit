import { useEffect, useRef, useState } from "react";

export type Variant = { size: "square" | "story" | "wide"; font: string; headline: string; caption: string };
const shapes = { square: 960, story: 1706, wide: 540 };
const sizes = ["square", "story", "wide"] as const;
export const makeArt = (headline: string): Variant[] =>
  sizes.map((size) => ({ size, font: "system-ui", headline: headline.slice(0, 96), caption: "" }));

export function TeamArtwork({ value, change, pt }: { value: Variant[]; change: (v: Variant[]) => void; pt: boolean }) {
  const [selected, setSelected] = useState<Variant["size"]>("square");
  const item = value.find((v) => v.size === selected) ?? value[0];
  if (!item) return null;
  function patch(p: Partial<Variant>) {
    change(value.map((v) => (v.size === item?.size ? { ...v, ...p } : v)));
  }
  return (
    <div className="ot-art">
      <div className="ot-row">
        {value.map((v) => (
          <button type="button" key={v.size} aria-pressed={item.size === v.size} onClick={() => setSelected(v.size)}>
            {v.size === "story" ? "9 × 16" : v.size === "square" ? "1 × 1" : "16 × 9"}
          </button>
        ))}
      </div>
      <div className="ot-columns">
        <div className="ot-flow">
          <label>
            {pt ? "Título" : "Headline"}
            <input
              required
              maxLength={96}
              value={item.headline}
              onChange={(e) => patch({ headline: e.target.value })}
            />
          </label>
          <label>
            {pt ? "Legenda" : "Caption"}
            <input maxLength={140} value={item.caption} onChange={(e) => patch({ caption: e.target.value })} />
          </label>
          <label>
            {pt ? "Fonte instalada" : "Installed font"}
            <input value={item.font} maxLength={50} required onChange={(e) => patch({ font: e.target.value })} />
          </label>
          <button
            type="button"
            onClick={() => change(value.map((v) => ({ ...v, headline: item.headline, caption: item.caption })))}
          >
            {pt ? "Aplicar texto aos três formatos" : "Apply text to all formats"}
          </button>
          <small>
            {pt
              ? "O SVG mantém o texto editável. A fonte precisa estar instalada no destino."
              : "The SVG keeps text editable. Install the font on the destination device."}
          </small>
        </div>
        <Artboard key={JSON.stringify(item)} item={item} pt={pt} />
      </div>
    </div>
  );
}

type Layout = { lines: string[]; size: number; captionSize: number };
function Artboard({ item, pt }: { item: Variant; pt: boolean }) {
  const svg = useRef<SVGSVGElement>(null);
  const [layout, setLayout] = useState<Layout | "font" | "overflow" | null>(null);
  const height = shapes[item.size];
  const [alias] = useState(() => `team-${crypto.randomUUID()}`);
  useEffect(() => {
    let current = true;
    let face: FontFace | undefined;
    async function fit() {
      if (!/^[\p{L}0-9 _-]{1,50}$/u.test(item.font)) throw new Error();
      if (item.font !== "system-ui") {
        face = await new FontFace(alias, `local("${item.font}")`, { weight: "700" }).load();
        if (!current) return;
        document.fonts.add(face);
      }
      const ctx = document.createElement("canvas").getContext("2d");
      if (!ctx) throw new Error();
      const family = item.font === "system-ui" ? "system-ui" : `"${alias}"`;
      for (let size = 96; size >= 30; size -= 2) {
        ctx.font = `700 ${size}px ${family}`;
        const lines: string[] = [];
        for (const word of item.headline.trim().split(/\s+/)) {
          const last = lines.at(-1);
          if (last && ctx.measureText(`${last} ${word}`).width < 810) lines[lines.length - 1] = `${last} ${word}`;
          else lines.push(word);
        }
        if (lines.some((line) => ctx.measureText(line).width >= 810) || lines.length * size * 1.25 > height - 185)
          continue;
        const captionSize = Math.max(18, Math.round(size * 0.34));
        ctx.font = `700 ${captionSize}px ${family}`;
        if (ctx.measureText(item.caption).width >= 810) continue;
        if (current) setLayout({ lines, size, captionSize });
        return;
      }
      if (current) setLayout("overflow");
    }
    void fit().catch(() => {
      if (current) setLayout("font");
    });
    return () => {
      current = false;
      if (face) document.fonts.delete(face);
    };
  }, [item, height, alias]);
  function download() {
    if (!svg.current) return;
    const copy = svg.current.cloneNode(true) as SVGSVGElement;
    copy.querySelector("g")?.setAttribute("font-family", item.font);
    const source = new XMLSerializer().serializeToString(copy);
    const a = document.createElement("a");
    a.download = `Orbit-${item.size}.svg`;
    a.href = URL.createObjectURL(new Blob([source], { type: "image/svg+xml" }));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  if (!layout) return <p role="status">…</p>;
  if (layout === "font")
    return <p role="alert">{pt ? "Fonte indisponível. Tente system-ui." : "Font unavailable. Try system-ui."}</p>;
  if (layout === "overflow")
    return <p role="alert">{pt ? "Encurte o texto desta versão." : "Shorten the text on this artboard."}</p>;
  return (
    <div className="ot-flow">
      <svg
        ref={svg}
        xmlns="http://www.w3.org/2000/svg"
        viewBox={`0 0 960 ${height}`}
        role="img"
        aria-label={item.headline}
      >
        <title>{item.headline}</title>
        <rect width="960" height={height} fill="#0b1126" />
        <circle cx="902" cy="46" r="288" fill="#193365" />
        <ellipse cx="900" cy="50" rx="342" ry="411" fill="none" stroke="#90cadb" strokeWidth="2" />
        <circle cx="558" cy="50" r="9" fill="#a4f9ff" />
        <g fontFamily={item.font === "system-ui" ? "system-ui" : alias} fontWeight="700" fill="#f3f8ff">
          {layout.lines
            .map((line, i) => ({ line, baseline: height - 135 - (layout.lines.length - 1 - i) * layout.size * 1.25 }))
            .map(({ line, baseline }) => (
              <text key={baseline} x="64" y={baseline} fontSize={layout.size}>
                {line}
              </text>
            ))}
          <text x="64" y={height - 58} fontSize={layout.captionSize} fill="#8ee3df">
            {item.caption}
          </text>
        </g>
      </svg>
      <button type="button" onClick={download}>
        {pt ? "Baixar cópia SVG local" : "Download local SVG copy"}
      </button>
    </div>
  );
}
