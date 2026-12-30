import { type KeyboardEvent, type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { ArrowUp, Mic, Square } from "./icons";
import { usePointText } from "./locale";

export function PointSendControls({
  canSend,
  onSend,
  button,
  listening = false,
  onMic,
  retrying = false,
  working = false,
  onStop,
}: {
  retrying?: boolean;
  working?: boolean;
  onStop?: () => void;
  canSend: boolean;
  onSend: () => void;
  button?: React.ButtonHTMLAttributes<HTMLButtonElement>;
  listening?: boolean;
  onMic?: () => void;
}) {
  const t = usePointText();
  return (
    <>
      <button
        type="button"
        data-point-mic=""
        disabled={!onMic}
        onClick={onMic}
        aria-pressed={listening}
        aria-label={t(listening ? "Stop dictation" : "Dictate", listening ? "Parar ditado" : "Ditar")}
        title={t(listening ? "Stop dictation" : "Dictate", listening ? "Parar ditado" : "Ditar")}
      >
        <Mic size={14} />
      </button>
      {working ? (
        <button type="button" data-point-stop="" onClick={onStop} aria-label={t("Stop", "Parar")}>
          <Square size={13} />
        </button>
      ) : null}
      <button
        {...button}
        type="button"
        data-point-send=""
        disabled={!canSend || button?.disabled}
        onClick={onSend}
        aria-label={t(retrying ? "Retry" : "Send", retrying ? "Tentar novamente" : "Enviar")}
        title={t(retrying ? "Retry" : "Send", retrying ? "Tentar novamente" : "Enviar")}
      >
        <ArrowUp size={16} />
      </button>
    </>
  );
}

export function PointField({
  value,
  placeholder,
  onChange,
  onKeyDown,
  label,
  autoFocus = false,
  readOnly = false,
  inputRef,
  maxLength = 2000,
}: {
  readOnly?: boolean;
  value: string;
  placeholder: string;
  label: string;
  autoFocus?: boolean;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  maxLength?: number;
  onChange: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
}) {
  const own = useRef<HTMLTextAreaElement>(null);
  const field = inputRef ?? own;
  const focused = useRef(false);
  useLayoutEffect(() => {
    const node = field.current;
    if (!node) return;
    node.style.height = "0px";
    node.style.height = `${Math.min(node.scrollHeight, 120)}px`;
    if (autoFocus && !focused.current) {
      focused.current = true;
      node.focus();
    }
  });
  return (
    <textarea
      ref={field}
      readOnly={readOnly}
      value={value}
      rows={1}
      dir="auto"
      maxLength={maxLength}
      aria-label={label}
      placeholder={placeholder}
      data-point-field=""
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
    />
  );
}

export function PointPill({
  avatar,
  chips,
  picture,
  field,
  controls,
  wide,
}: {
  avatar: ReactNode;
  chips: ReactNode;
  picture: ReactNode;
  field: ReactNode;
  controls: ReactNode;
  wide: boolean;
}) {
  return (
    <div data-point-pill="" data-wide={wide ? "" : undefined}>
      {chips}
      {picture}
      <div data-point-composer="">
        <span data-point-avatar="">{avatar}</span>
        <div data-point-input="">{field}</div>
        <span data-point-controls="">{controls}</span>
      </div>
    </div>
  );
}
