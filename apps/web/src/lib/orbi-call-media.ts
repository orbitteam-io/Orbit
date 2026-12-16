export type CallAudio = { transcribe: boolean; speak: string[] };
export type OrbitAudio = { url: string; context: AudioContext; language: "en" | "pt" };

export function unlockAudio(previous?: AudioContext) {
  try {
    const context = previous ?? new AudioContext();
    if (context.state !== "running") void context.resume().catch(() => {});
    return context;
  } catch {
    return undefined;
  }
}

export function playReply(
  audio: OrbitAudio,
  text: string,
  done: () => void,
  failed: () => void,
  output?: AudioNode,
  monitor?: AudioNode | null,
  onPlaying?: () => void,
) {
  const controller = new AbortController();
  const { context, url, language } = audio;
  let player: AudioBufferSourceNode | undefined;
  const cancel = () => {
    controller.abort();
    if (player) {
      player.onended = null;
      player.stop();
      player.disconnect();
      player = undefined;
    }
  };
  void (async () => {
    // Start speaking the first sentence while the service renders the rest.
    const first = text.match(/^.{20,180}?[.!?](?=\s)/u)?.[0];
    const parts = first && text.length > first.length + 20 ? [first, text.slice(first.length).trimStart()] : [text];
    const chunks = parts.flatMap((part) => part.match(/[\s\S]{1,3900}(?:\s|$)|[\s\S]{1,3900}/gu) ?? []);
    async function render(chunk: string) {
      const res = await fetch(url + "/speak", {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language, text: chunk }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
      });
      if (!res.ok) throw Error("speech");
      return context.decodeAudioData(await res.arrayBuffer());
    }
    let next: Promise<AudioBuffer | null> | undefined;
    for (const [index, chunk] of chunks.entries()) {
      const buffer = await (next ?? render(chunk));
      if (!buffer) throw Error("speech");
      if (controller.signal.aborted) return;
      if (context.state !== "running") throw Error("blocked");
      const source = context.createBufferSource();
      player = source;
      source.buffer = buffer;
      if (monitor !== null) source.connect(monitor ?? context.destination);
      if (output) source.connect(output);
      await new Promise<void>((resolve) => {
        source.onended = () => resolve();
        source.start();
        if (!index) onPlaying?.();
        const following = chunks[index + 1];
        next = following ? render(following).catch(() => null) : undefined;
      });
      source.disconnect();
      player = undefined;
      if (controller.signal.aborted) return;
    }
    done();
  })().catch(() => {
    if (!controller.signal.aborted) failed();
  });
  return cancel;
}

export function recordTurn(
  audio: OrbitAudio,
  partial: (text: string) => void,
  complete: (text: string) => void,
  failed: (reason?: string) => void,
  hold = false,
  input?: MediaStream,
  continuous?: { onSpeech: () => void },
) {
  const { context, url, language } = audio;
  const controller = new AbortController();
  let stream: MediaStream | undefined;
  let source: MediaStreamAudioSourceNode | undefined;
  let recorder: MediaRecorder | undefined;
  let timer: number | undefined;
  let finishing = false;
  const loop = !hold && continuous;
  const sealed = new WeakSet<MediaRecorder>();
  let queued = 0;
  let transcription = Promise.resolve();
  const release = () => {
    window.clearInterval(timer);
    source?.disconnect();
    if (recorder && recorder.state !== "inactive") recorder.stop();
    if (!input) for (const track of stream?.getTracks() ?? []) track.stop();
  };
  const cancel = () => {
    controller.abort();
    release();
  };
  const fail = (reason?: string) => {
    if (!controller.signal.aborted) {
      cancel();
      failed(reason);
    }
  };
  const finish = () => {
    if (finishing || controller.signal.aborted) return;
    if (!recorder) return fail("short");
    sealed.add(recorder);
    finishing = true;
    partial(language === "pt" ? "Transcrevendo…" : "Transcribing…");
    release();
  };
  async function submit(blob: Blob) {
    if (controller.signal.aborted) return;
    if (!blob.size || blob.size > 2097152) throw Error("audio size");
    const res = await fetch(url + "/transcribe?lang=" + language, {
      method: "POST",
      body: blob,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
    });
    if (!res.ok) throw Error("transcription");
    const result = await res.json();
    if (controller.signal.aborted) return;
    const text = typeof result.text === "string" ? result.text.trim() : "";
    if (text) {
      if (!loop) cancel();
      complete(text);
    } else if (hold) fail("silent");
    else {
      partial("");
      if (loop) return;
      finishing = false;
      await start();
    }
  }
  async function start() {
    const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"].find((t) =>
      MediaRecorder.isTypeSupported(t),
    );
    if (!type) throw Error("format");
    stream =
      input ??
      (await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      }));
    if (controller.signal.aborted) {
      release();
      return;
    }
    if (context.state !== "running") throw Error("blocked");
    source = context.createMediaStreamSource(stream);
    const meter = context.createAnalyser();
    meter.fftSize = 2048;
    source.connect(meter);
    const samples = new Float32Array(meter.fftSize);
    let since = performance.now(),
      last = 0,
      voiced = 0;
    function capture() {
      if (!stream || controller.signal.aborted) return;
      const rec = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 48000 });
      recorder = rec;
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      rec.onerror = () => fail();
      rec.onstop = () => {
        if (controller.signal.aborted) return;
        if (!sealed.has(rec)) {
          if (rec === recorder) fail();
          return;
        }
        // Keep recognition ordered without blocking the next capture or accumulating unbounded audio.
        if (++queued > 4) return fail("backlog");
        const blob = new Blob(chunks, { type: rec.mimeType.split(";")[0] });
        transcription = transcription
          .then(() => submit(blob))
          .catch(() => fail())
          .finally(() => {
            queued--;
          });
      };
      rec.start();
    }
    capture();
    timer = window.setInterval(() => {
      if (finishing || controller.signal.aborted) return;
      const now = performance.now();
      meter.getFloatTimeDomainData(samples);
      let power = 0;
      for (const value of samples) power += value * value;
      if (Math.sqrt(power / samples.length) > 0.018) {
        last = now;
        if (++voiced === 3) {
          if (loop) loop.onSpeech();
          if (!controller.signal.aborted) partial(language === "pt" ? "Falando…" : "Speaking…");
        }
      } else if (loop && voiced < 3) {
        voiced = 0;
      }
      if (hold) {
        if (now - since >= 60000) fail("long");
        return;
      }
      const pause = voiced >= 3 && (now - last >= (loop ? 500 : 950) || now - since >= 45000);
      if (pause && !loop) return finish();
      if (pause || (voiced < 3 && now - since >= 7000)) {
        try {
          const previous = recorder;
          if (!previous) return fail();
          if (pause) {
            sealed.add(previous);
            partial(language === "pt" ? "Transcrevendo…" : "Transcribing…");
          }
          recorder = undefined;
          previous.stop();
          since = now;
          voiced = 0;
          capture();
        } catch {
          fail();
        }
      }
    }, 50);
  }
  void start().catch((err) => fail(err?.name === "NotAllowedError" ? "permission" : "input"));
  return Object.assign(cancel, { finish });
}
