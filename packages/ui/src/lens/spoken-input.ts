import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

// Local recognition is optional. An older browser may accept an arbitrary property while
// still using its cloud service. Require the capability check AND native support before start.
interface LocalRecognition {
  processLocally: boolean;
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(track: MediaStreamTrack): void;
  abort(): void;
  onresult: ((e: { results: ArrayLike<{ 0?: { transcript: string } }> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}
interface LocalRecognizer {
  new (): LocalRecognition;
  available?(options: { langs: string[]; processLocally: true }): Promise<string>;
}

function recognizer() {
  // The standalone Chromium shell exposes available() without a speech service.
  // Calling it terminates that renderer before a promise can reject.
  if (/HeadlessChrome\//.test(window.navigator?.userAgent ?? "")) return undefined;
  const api = window as Window & { SpeechRecognition?: LocalRecognizer; webkitSpeechRecognition?: LocalRecognizer };
  return api.SpeechRecognition ?? api.webkitSpeechRecognition;
}

const spokenLanguage = (language: string) => (language === "pt" ? "pt-BR" : language === "en" ? "en-US" : language);

export function localCaptions(
  track: MediaStreamTrack,
  language: string,
  show: (text: string) => void,
  ended?: () => void,
) {
  const Recognizer = recognizer();
  let engine: LocalRecognition | undefined;
  let closed = false;
  const stop = () => {
    closed = true;
    if (!engine) return;
    engine.onresult = null;
    engine.onerror = null;
    engine.onend = null;
    try {
      engine.abort();
    } catch {
      // Already ended.
    }
    engine = undefined;
  };
  const finish = () => {
    if (closed) return;
    stop();
    ended?.();
  };
  const start = async () => {
    if (!Recognizer?.available) return finish();
    const lang = spokenLanguage(language);
    if ((await Recognizer.available({ langs: [lang], processLocally: true })) !== "available") return finish();
    if (closed || track.readyState !== "live") return finish();
    const r = new Recognizer();
    if (!("processLocally" in r)) return finish();
    r.processLocally = true;
    if (!r.processLocally) return finish();
    engine = r;
    r.lang = lang;
    r.interimResults = true;
    r.continuous = true;
    r.onresult = ({ results }) => {
      if (!closed)
        show(
          Array.from(results, (item) => item[0]?.transcript.trim())
            .filter(Boolean)
            .join(" "),
        );
    };
    r.onerror = finish;
    r.onend = finish;
    // Never start a second capture or install a language pack in the background.
    r.start(track);
  };
  void start().catch(finish);
  return stop;
}

/** Ephemeral, scoped device choice. Never ask for permission when opening the controls. */
export function useSpokenInput(scope: string | null, language: string) {
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [chosen, select] = useState("");
  const [caption, setCaption] = useState("");
  const [scan, refresh] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Device choices and transcripts never cross a DM.
  useEffect(() => {
    setMics([]);
    select("");
    setCaption("");
  }, [scope]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Permission may reveal devices on the first take.
  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!scope || !media?.enumerateDevices) return;
    let alive = true;
    const update = async () => {
      const list = await media.enumerateDevices().catch(() => []);
      if (alive) setMics(list.filter((d) => d.kind === "audioinput" && d.deviceId && d.deviceId !== "default"));
    };
    void update();
    media.addEventListener?.("devicechange", update);
    return () => {
      alive = false;
      media.removeEventListener?.("devicechange", update);
    };
  }, [scope, scan]);

  const onCapture = useCallback(
    (track: MediaStreamTrack) => {
      refresh((n) => n + 1);
      const stop = localCaptions(track, language, (text) => setCaption(text.slice(-1000)));
      return () => {
        stop();
        setCaption("");
      };
    },
    [language],
  );

  const pt = language.startsWith("pt");
  const label = pt ? "Microfone" : "Microphone";
  const inputs = [
    { id: "", label: pt ? "Microfone padrão" : "Default microphone" },
    ...mics.map((d, i) => ({ id: d.deviceId, label: d.label || `${label} ${i + 1}` })),
  ];
  // A disconnected headset must not turn into permission to use a different microphone.
  if (chosen && !inputs.some((d) => d.id === chosen)) {
    inputs.push({ id: chosen, label: pt ? "Microfone desconectado" : "Microphone disconnected" });
  }
  return {
    input: inputs.length > 1 ? { label, inputs, chosen, select } : undefined,
    onCapture,
    caption,
  };
}

type Transcribe = (language: string, audio: string) => Promise<string>;

// Decode in memory at the local recognizer's sample rate. No audio file or network request.
async function recordedSpeech(parts: Blob[], language: string, transcribe: Transcribe) {
  const context = new OfflineAudioContext(1, 1, 16000);
  const clip = await context.decodeAudioData(await new Blob(parts).arrayBuffer());
  const samples = clip.getChannelData(0).subarray(0, 60 * 16000);
  const pcm = new DataView(new ArrayBuffer(samples.length * 2));
  for (const [i, sample] of samples.entries())
    pcm.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, sample)) * 32767), true);
  let raw = "";
  const bytes = new Uint8Array(pcm.buffer);
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return transcribe(language.split("-")[0] ?? language, btoa(raw));
}

/** A local text turn. Speech never dispatches an action. Only the reviewed text can be sent. */
export function useDictation(
  scope: string | null,
  language: string,
  deviceId: string | undefined,
  transcribe?: Transcribe,
) {
  const [available, setAvailable] = useState(false);
  const [text, setText] = useState("");
  const [status, setStatus] = useState<"idle" | "listening" | "processing" | "review" | "failed">("idle");
  const endRecording = useRef<(() => void) | null>(null);
  const release = useRef<(() => void) | null>(null);
  const clear = useCallback(() => {
    release.current?.();
    setText("");
    setStatus("idle");
  }, []);
  useLayoutEffect(() => {
    let valid = true;
    clear();
    setAvailable(false);
    const native =
      !!scope && !!transcribe && typeof MediaRecorder !== "undefined" && typeof OfflineAudioContext !== "undefined";
    if (native) setAvailable(true);
    const available = scope && !native && recognizer()?.available;
    if (available) {
      const check = async () => {
        const result = await recognizer()?.available?.({ langs: [spokenLanguage(language)], processLocally: true });
        if (valid) setAvailable(result === "available");
      };
      void check().catch(() => undefined);
    }
    return () => {
      valid = false;
      release.current?.();
    };
  }, [scope, language, clear, transcribe]);

  const start = async () => {
    if (!scope || !available || release.current || document.visibilityState === "hidden") return;
    let transcript = "";
    let mic: MediaStream | undefined;
    let stopRecognition: (() => void) | undefined;
    const close = () => {
      if (release.current !== close) return;
      release.current = null;
      endRecording.current = null;
      window.clearTimeout(timer);
      stopRecognition?.();
      for (const track of mic?.getTracks() ?? []) track.stop();
      window.removeEventListener("keydown", onEscape, true);
      document.removeEventListener("visibilitychange", hidden);
    };
    const stop = () => {
      if (release.current !== close) return;
      if (endRecording.current) return endRecording.current();
      close();
      setStatus(transcript.trim() ? "review" : "failed");
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      clear();
    };
    const hidden = () => {
      if (document.visibilityState === "hidden") clear();
    };
    document.addEventListener("visibilitychange", hidden);
    const timer = window.setTimeout(stop, 60_000);
    window.addEventListener("keydown", onEscape, true);
    release.current = close;
    setText("");
    setStatus("listening");
    try {
      mic = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      if (release.current !== close) {
        for (const track of mic.getTracks()) track.stop();
        return;
      }
      const track = mic.getAudioTracks()[0];
      if (!track) return stop();
      track.addEventListener("ended", stop, { once: true });
      if (transcribe) {
        const recorder = new MediaRecorder(mic);
        const parts: Blob[] = [];
        let ending = false;
        stopRecognition = () => {
          recorder.ondataavailable = null;
          recorder.onstop = null;
          if (recorder.state !== "inactive") recorder.stop();
          parts.length = 0;
        };
        recorder.ondataavailable = (ev) => {
          if (ev.data.size) parts.push(ev.data);
        };
        recorder.onstop = async () => {
          if (release.current !== close) return;
          ending = true;
          for (const t of mic?.getTracks() ?? []) t.stop();
          setStatus("processing");
          try {
            transcript = (await recordedSpeech(parts, language, transcribe)).trim().slice(0, 2000);
          } catch {
            transcript = "";
          }
          if (release.current !== close) return;
          close();
          setText(transcript);
          setStatus(transcript ? "review" : "failed");
        };
        recorder.start();
        endRecording.current = () => {
          if (ending) return;
          ending = true;
          setStatus("processing");
          if (recorder.state !== "inactive") recorder.stop();
          for (const t of mic?.getTracks() ?? []) t.stop();
        };
        return;
      }
      stopRecognition = localCaptions(
        track,
        language,
        (value) => {
          transcript = value;
          setText(value);
        },
        stop,
      );
    } catch {
      stop();
    }
  };
  const finish = () => {
    if (endRecording.current) return endRecording.current();
    release.current?.();
    setStatus(text.trim() ? "review" : "idle");
  };
  return { text, status, available, clear, start, finish };
}
