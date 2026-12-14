import { useEffect, useRef, useState } from "react";
import { lensRect, type Rect } from "./selection";

export function discardCanvas(canvas: HTMLCanvasElement) {
  canvas.width = 0;
  canvas.height = 0;
}

/** Keep this separate from the UI so native and browser canvas implementations
 * can be checked with synthetic pixels. Never keep the source as an undo layer. */
export function applySelection(
  canvas: HTMLCanvasElement,
  area: Rect,
  mask: boolean,
  makeCanvas: () => HTMLCanvasElement = () => document.createElement("canvas"),
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  if (mask) {
    ctx.fillStyle = "#10131a";
    ctx.fillRect(area.x, area.y, area.w, area.h);
    return;
  }
  const temp = makeCanvas();
  try {
    temp.width = area.w;
    temp.height = area.h;
    const output = temp.getContext("2d");
    if (!output) throw new Error("Canvas unavailable");
    output.drawImage(canvas, area.x, area.y, area.w, area.h, 0, 0, area.w, area.h);
    canvas.width = area.w;
    canvas.height = area.h;
    ctx.drawImage(temp, 0, 0);
  } finally {
    discardCanvas(temp);
  }
}

/** Draw only selected pixels onto a new canvas. Discard the old one immediately.
 * A mask destroys pixels in that canvas. Metadata and undo buffers are never carried forward. */
export function Crop({
  canvas,
  alreadySelected = false,
  pt,
  onDone,
}: {
  canvas: HTMLCanvasElement;
  alreadySelected?: boolean;
  pt: boolean;
  onDone: (png?: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState<Rect | null>(null);
  const [mask, setMask] = useState(alreadySelected);
  const [problem, setProblem] = useState(false);
  const t = (en: string, br: string) => (pt ? br : en);
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    node.replaceChildren(canvas);
    let start: { x: number; y: number } | null = null;
    const move = (e: PointerEvent) => {
      if (!start) return;
      const { left, top, width, height } = canvas.getBoundingClientRect();
      setArea(
        lensRect(
          start,
          { x: e.clientX, y: e.clientY },
          { x: left, y: top, w: width, h: height },
          canvas.width,
          canvas.height,
          mask,
        ),
      );
    };
    canvas.onpointerdown = (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      start = { x: e.clientX, y: e.clientY };
      setArea(null);
    };
    canvas.onpointermove = move;
    canvas.onpointerup = (e) => {
      move(e);
      start = null;
    };
    canvas.onpointercancel = () => {
      start = null;
      setArea(null);
    };
    return () => {
      canvas.onpointerdown = canvas.onpointermove = canvas.onpointerup = canvas.onpointercancel = null;
      canvas.remove();
    };
  }, [canvas, mask]);
  function apply() {
    if (!area || !valid) return;
    try {
      applySelection(canvas, area, mask);
    } catch {
      onDone();
      return;
    }
    setMask(true);
    setArea(null);
    setProblem(false);
  }
  const valid =
    area &&
    area.x >= 0 &&
    area.y >= 0 &&
    area.w > 0 &&
    area.h > 0 &&
    area.x + area.w <= canvas.width &&
    area.y + area.h <= canvas.height &&
    (mask ||
      (area.w <= 2400 &&
        area.h <= 2400 &&
        area.w * area.h <= 3000000 &&
        (area.w < canvas.width || area.h < canvas.height)));
  return (
    <section className="ol-crop">
      <p>
        {mask
          ? t(
              "Drag over sensitive details, then cover them. Only the final image will be added.",
              "Selecione informações sensíveis e cubra-as. Apenas a imagem final será adicionada.",
            )
          : t(
              "Drag to select a region or enter pixel coordinates. A full image cannot be submitted.",
              "Arraste para selecionar uma região ou informe as coordenadas. Não é possível enviar a imagem inteira.",
            )}{" "}
        {canvas.width} × {canvas.height}
      </p>
      <div className="ol-frame">
        <div ref={host} />
        {area && (
          <span
            style={{
              left: (100 * area.x) / canvas.width + "%",
              top: (100 * area.y) / canvas.height + "%",
              width: (100 * area.w) / canvas.width + "%",
              height: (100 * area.h) / canvas.height + "%",
            }}
          />
        )}
      </div>
      <div className="ol-bounds">
        {(["x", "y", "w", "h"] as const).map((k, i) => (
          <label key={k}>
            {["X", "Y", t("Width", "Largura"), t("Height", "Altura")][i]}
            <input
              type="number"
              min={i > 1 ? 1 : 0}
              step={1}
              value={area?.[k] ?? ""}
              onChange={(e) =>
                setArea({ ...(area ?? { x: 0, y: 0, w: 0, h: 0 }), [k]: Math.trunc(Number(e.currentTarget.value)) })
              }
            />
          </label>
        ))}
      </div>
      <div className="ol-row">
        <button type="button" disabled={!valid} onClick={apply}>
          {mask ? t("Cover pixels", "Cobrir pixels") : t("Crop", "Recortar")}
        </button>
        {mask && (
          <button
            type="button"
            disabled={!!area}
            onClick={() => {
              const data = canvas.toDataURL("image/png").split(",")[1];
              if (!data || data.length > 4000000) {
                setProblem(true);
                return;
              }
              onDone(data);
            }}
          >
            {t("Add crop", "Adicionar recorte")}
          </button>
        )}
        {mask && (
          <button
            type="button"
            onClick={() => {
              setArea(null);
              setMask(false);
            }}
          >
            {t("Crop again", "Recortar mais")}
          </button>
        )}
        <button type="button" onClick={() => onDone()}>
          {t("Discard", "Descartar")}
        </button>
      </div>
      {problem && <p role="alert">{t("Choose a smaller region.", "Escolha uma região menor.")}</p>}
    </section>
  );
}
