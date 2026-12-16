import { readAloudLanguage } from "@cyryx-orbit/client/lib/read-aloud";

type Result = { isFinal: boolean; 0?: { transcript: string } };
interface Recognition {
  processLocally: boolean;
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<Result> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
interface Recognizer {
  new (): Recognition;
  available?(options: { langs: string[]; processLocally: true }): Promise<string>;
}

const locale = (language: string) => (language === "en" ? "en-US" : language === "pt" ? "pt-BR" : language);

/** The caller owns the call lifecycle. Only a finalized transcript can advance to the next turn. */
export function listenForTurn(
  language: string,
  partial: (text: string) => void,
  complete: (text: string) => void,
  failed: () => void,
  hold = false,
) {
  let active: Recognition | undefined;
  let closed = false;
  let retries = 0;
  let timer: number | undefined;
  const detach = () => {
    window.clearTimeout(timer);
    const rec = active;
    active = undefined;
    if (!rec) return;
    rec.onresult = rec.onerror = rec.onend = null;
    try {
      rec.abort();
    } catch {
      // The platform may have already released the microphone.
    }
  };
  const cancel = () => {
    closed = true;
    detach();
  };
  const fail = () => {
    if (closed) return;
    cancel();
    failed();
  };
  let released = false;
  let finalized = "";
  const finish = () => {
    if (closed || released) return;
    released = true;
    if (finalized) {
      cancel();
      complete(finalized);
    } else if (!active) {
      fail();
    } else {
      window.clearTimeout(timer);
      timer = window.setTimeout(fail, 2500);
      try {
        active.stop();
      } catch {
        fail();
      }
    }
  };
  const start = async () => {
    if (closed) return;
    const api = window as Window & { SpeechRecognition?: Recognizer; webkitSpeechRecognition?: Recognizer };
    const Speech = api.SpeechRecognition ?? api.webkitSpeechRecognition;
    if (!Speech?.available) return fail();
    const lang = locale(language);
    if ((await Speech.available({ langs: [lang], processLocally: true })) !== "available") return fail();
    if (closed) return;
    const rec = new Speech();
    // Older engines silently accept arbitrary JS properties while still using a cloud recognizer.
    if (!("processLocally" in rec)) return fail();
    rec.processLocally = true;
    if (!rec.processLocally) return fail();
    active = rec;
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    let heard = false;
    let stopping = false;
    const silentEnd = () => {
      if (active !== rec) return;
      if (hold || heard || retries >= 3) return fail();
      detach();
      timer = window.setTimeout(() => void start().catch(fail), 250 * 2 ** retries++);
    };
    rec.onend = silentEnd;
    rec.onerror = ({ error }) => {
      if (active === rec) error === "no-speech" ? silentEnd() : fail();
    };
    rec.onresult = ({ results }) => {
      if (active !== rec) return;
      const parts = Array.from(results);
      const text = parts
        .map((part) => part[0]?.transcript.trim())
        .filter(Boolean)
        .join(" ");
      if (!text) return;
      heard = true;
      finalized = parts.every((part) => part.isFinal) ? text : "";
      if (hold && !released) {
        partial(text);
        return;
      }
      if (finalized) {
        cancel();
        complete(text);
        return;
      }
      partial(text);
      if (released || stopping || active !== rec) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (active !== rec) return;
        stopping = true;
        // Request a final result on a pause. Never submit a provisional caption on timeout.
        timer = window.setTimeout(fail, 2500);
        try {
          rec.stop();
        } catch {
          fail();
        }
      }, 1200);
    };
    rec.start();
  };
  void start().catch(fail);
  return Object.assign(cancel, { finish });
}

/** Select an installed voice explicitly. A browser default can be a network service. */
export function speakTurn(
  language: string,
  text: string,
  voiceIndex: number,
  done: () => void,
  failed: () => void,
): () => void {
  const synth = window.speechSynthesis;
  let current: SpeechSynthesisUtterance | undefined;
  let closed = false;
  let timer: number | undefined;
  const unwatch = () => {
    window.clearTimeout(timer);
    synth?.removeEventListener("voiceschanged", play);
  };
  const finish = (notify?: () => void) => {
    if (closed) return;
    closed = true;
    unwatch();
    if (current) {
      current.onend = current.onerror = null;
      current.onstart = null;
      if (notify !== done) synth.cancel();
    }
    notify?.();
  };
  function play() {
    if (closed || current) return;
    try {
      if (!synth || !window.SpeechSynthesisUtterance || !text.trim()) return finish(failed);
      const local = synth.getVoices().filter((voice) => voice.localService);
      const lang = readAloudLanguage(
        locale(language),
        local.map((voice) => voice.lang),
      );
      const voices = local.filter((voice) => voice.lang === lang);
      const voice = voices[Math.abs(Math.trunc(voiceIndex)) % voices.length];
      if (!voice) {
        if (timer === undefined) {
          timer = window.setTimeout(() => finish(failed), 2000);
          synth.addEventListener("voiceschanged", play);
        }
        return;
      }
      unwatch();
      current = new window.SpeechSynthesisUtterance(text);
      current.lang = voice.lang;
      current.voice = voice;
      current.onend = () => finish(done);
      current.onerror = () => finish(failed);
      // Some mobile engines accept speak() but never start audio or emit an error.
      timer = window.setTimeout(() => finish(failed), 4500);
      current.onstart = () => {
        if (!closed) {
          window.clearTimeout(timer);
          timer = window.setTimeout(() => finish(failed), Math.max(30000, text.length * 180));
        }
      };
      synth.speak(current);
    } catch {
      finish(failed);
    }
  }
  play();
  return () => finish();
}
