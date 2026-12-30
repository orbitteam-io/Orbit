import { ImageOff, Pointer, X } from "./icons";
import { usePointText } from "./locale";

export type PointCapture = { id: number; label: string; app?: string; preview?: string };

export function PointChips({
  captures,
  onRemove,
  onPreview,
  locked = false,
}: {
  captures: readonly PointCapture[];
  onRemove: (id: number) => void;
  onPreview?: (id: number) => void;
  locked?: boolean;
}) {
  const t = usePointText();
  if (!captures.length) return null;
  return (
    <div data-point-chips="">
      {captures.map((capture) => (
        <span
          key={capture.id}
          data-point-chip={capture.id}
          title={[capture.label, capture.app].filter(Boolean).join(" · ")}
        >
          {capture.preview ? (
            <button
              type="button"
              data-point-thumb=""
              aria-label={t("Preview selection", "Visualizar seleção")}
              onClick={() => onPreview?.(capture.id)}
              style={{ backgroundImage: `url("${capture.preview}")` }}
            />
          ) : (
            <span data-point-mark="">{capture.app ? <Pointer size={12} /> : <ImageOff size={12} />}</span>
          )}
          <bdi dir="auto">{capture.label}</bdi>
          {capture.app ? (
            <bdi dir="auto" data-point-app="">
              {capture.app}
            </bdi>
          ) : null}
          <button
            type="button"
            disabled={locked}
            onClick={() => onRemove(capture.id)}
            aria-label={t(`Remove ${capture.label}`, `Remover ${capture.label}`)}
          >
            <X size={12} />
          </button>
        </span>
      ))}
    </div>
  );
}
