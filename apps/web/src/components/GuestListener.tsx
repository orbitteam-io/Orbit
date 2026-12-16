import { useEffect, useLayoutEffect, useRef } from "react";
import { type OrbitAudio, recordTurn } from "@/lib/orbi-call-media";

// A remote track is owned by WebRTC. Stopping transcription must never stop the call.
export function GuestListener({
  track,
  context,
  url,
  language,
  onTurn,
  onError,
}: OrbitAudio & { track: MediaStreamTrack; onTurn: (text: string) => void; onError: () => void }) {
  const callbacks = useRef({ onTurn, onError });
  useLayoutEffect(() => {
    callbacks.current = { onTurn, onError };
  });
  useEffect(() => {
    const input = new MediaStream([track]);
    let stop: (() => void) | undefined;
    let closed = false;
    function listen() {
      if (closed || track.readyState === "ended") return;
      stop = recordTurn(
        { context, url, language },
        () => {},
        (text) => {
          if (closed) return;
          callbacks.current.onTurn(text);
          listen();
        },
        () => {
          if (!closed) callbacks.current.onError();
        },
        false,
        input,
      );
    }
    const close = () => {
      closed = true;
      stop?.();
    };
    track.addEventListener("ended", close);
    listen();
    return () => {
      track.removeEventListener("ended", close);
      close();
    };
  }, [track, context, url, language]);
  return null;
}
