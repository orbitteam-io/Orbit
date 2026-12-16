import type { OrbitAudio } from "./orbi-call-media";

// Exercise the signed-in call with synthetic input, without opening the physical microphone.
export function callCheck({ context, url, language }: OrbitAudio, failed: () => void) {
  const bus = context.createMediaStreamDestination();
  const abort = new AbortController();
  const prompts =
    language === "pt"
      ? [
          "Cumprimente a equipe. Depois conte de um a dez devagar em uma segunda frase.",
          "Pare. Quanto é dois mais três? Responda só o número.",
        ]
      : [
          "Say hello to the team. Then count slowly from one to ten in a second sentence.",
          "Stop. What is two plus three? Answer with just the number.",
        ];
  let replies = 0;
  let inputs = 0;
  let playing = false;
  let interrupted = false;
  let source: AudioBufferSourceNode | undefined;
  let second: AudioBuffer | undefined;
  function play(buffer: AudioBuffer) {
    if (abort.signal.aborted) return;
    source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(bus);
    const current = source;
    playing = true;
    source.onended = () => {
      if (source === current) playing = false;
    };
    source.start();
  }
  const stop = () => {
    abort.abort();
    source?.stop();
    for (const track of bus.stream.getTracks()) track.stop();
  };
  void Promise.all(
    prompts.map(async (text) => {
      const res = await fetch(url + "/speak", {
        method: "POST",
        cache: "no-store",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language, text }),
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(30000)]),
      });
      if (!res.ok) throw Error("speech");
      return context.decodeAudioData(await res.arrayBuffer());
    }),
  )
    .then(([first, next]) => {
      if (!first || !next) throw Error("speech");
      second = next;
      play(first);
    })
    .catch(() => {
      if (!abort.signal.aborted) failed();
    });
  return {
    stream: bus.stream,
    stop,
    playing: () => playing,
    expectingInput: () => inputs === replies && inputs < 2,
    accept() {
      if (abort.signal.aborted || inputs !== replies || inputs >= 2) return false;
      inputs++;
      return true;
    },
    playback() {
      if (replies >= inputs) return;
      if (++replies === 1 && second) {
        play(second);
      }
    },
    pause() {
      if (replies === 1 && inputs === 1) interrupted = true;
    },
    passed: () => interrupted && replies === 2 && inputs === 2,
  };
}
