import { useEffect, useRef, useState } from "react";
import { listenForTurn } from "@/lib/orbi-call-audio";
import { type OrbitAudio, recordTurn, unlockAudio } from "@/lib/orbi-call-media";

export function OrbiPushToTalk({
  orbit,
  language,
  display,
  send,
  warn,
}: {
  orbit?: OrbitAudio;
  language: "en" | "pt";
  display: (value: string) => void;
  send: (value: string) => void;
  warn: (message: string) => void;
}) {
  const session = useRef<ReturnType<typeof listenForTurn> | null>(null);
  const [held, press] = useState(false);
  const pt = language === "pt";
  const release = () => {
    press(false);
    session.current?.finish();
  };
  const discard = () => {
    session.current?.();
    session.current = null;
    press(false);
    display("");
  };
  useEffect(() => {
    function cancel() {
      session.current?.();
      session.current = null;
      press(false);
      display("");
    }
    window.addEventListener("blur", cancel);
    document.addEventListener("visibilitychange", cancel);
    return () => {
      session.current?.();
      window.removeEventListener("blur", cancel);
      document.removeEventListener("visibilitychange", cancel);
    };
  }, [display]);
  function begin() {
    if (session.current) return;
    warn("");
    press(true);
    let finished = false;
    const reset = () => {
      finished = true;
      session.current = null;
      press(false);
      display("");
    };
    const complete = (text: string) => {
      reset();
      send(text);
    };
    const failed = () => {
      reset();
      warn(pt ? "Sem transcrição. Segure até terminar a fala." : "No transcript. Hold until you finish speaking.");
    };
    if (orbit) unlockAudio(orbit.context);
    const stop = orbit
      ? recordTurn(orbit, display, complete, failed, true)
      : listenForTurn(language, display, complete, failed, true);
    if (!finished) session.current = stop;
  }
  return (
    <button
      type="button"
      className="oc-hold"
      aria-pressed={held}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        begin();
      }}
      onPointerUp={release}
      onPointerCancel={discard}
      onContextMenu={(e) => e.preventDefault()}
      onBlur={() => {
        if (held) discard();
      }}
      onKeyDown={(e) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          if (!e.repeat) begin();
        } else if (e.key === "Escape" && held) {
          e.stopPropagation();
          discard();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          release();
        }
      }}
    >
      {held ? (pt ? "Solte para enviar" : "Release to send") : pt ? "Segure para falar" : "Hold to talk"}
    </button>
  );
}
