export type CallAudio = { transcribe: boolean; speak: string[] };
export type OrbitAudio = { url: string; context: AudioContext; language: "en" | "pt"; voiceSlot?: number };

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
  failed: (played?: boolean) => void,
  output?: AudioNode,
  monitor?: AudioNode | null,
  onPlaying?: () => void,
) {
  const controller = new AbortController();
  const { context, url, language } = audio;
  const players = new Set<AudioBufferSourceNode>();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let nextAt = 0;
  let played = false;
  let wake: (() => void) | undefined;
  const cancel = () => {
    controller.abort();
    void reader?.cancel().catch(() => {});
    for (const player of players) {
      player.onended = null;
      player.stop();
      player.disconnect();
    }
    players.clear();
    wake?.();
  };
  // Bound the lookahead when synthesis is faster than playback.
  async function schedule(buffer: AudioBuffer) {
    while (nextAt - context.currentTime > 2 && players.size) {
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
      controller.signal.throwIfAborted();
    }
    controller.signal.throwIfAborted();
    if (context.state !== "running") throw Error("blocked");
    const source = context.createBufferSource();
    source.buffer = buffer;
    if (monitor !== null) source.connect(monitor ?? context.destination);
    if (output) source.connect(output);
    source.onended = () => {
      source.disconnect();
      players.delete(source);
      wake?.();
    };
    const at = Math.max(context.currentTime, nextAt);
    players.add(source);
    source.start(at);
    nextAt = at + buffer.duration;
    if (!played) {
      played = true;
      onPlaying?.();
    }
  }
  async function streamPCM(body: ReadableStream<Uint8Array>, stall: AbortController) {
    const stream = body.getReader();
    reader = stream;
    let low: number | undefined;
    let samples = 0;
    try {
      while (true) {
        const deadline = setTimeout(() => stall.abort(), 30000);
        const packet = await stream.read().finally(() => clearTimeout(deadline));
        controller.signal.throwIfAborted();
        if (packet.done) break;
        const bytes = packet.value;
        const size = Math.floor((bytes.length + (low === undefined ? 0 : 1)) / 2);
        if (!size) {
          if (bytes.length) low = bytes[0];
          continue;
        }
        const buffer = context.createBuffer(1, size, 24000);
        const channel = buffer.getChannelData(0);
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        let pos = 0,
          frame = 0;
        if (low !== undefined) {
          channel[frame++] = (low + view.getInt8(pos++) * 256) / 32768;
        }
        for (; pos + 1 < bytes.length; pos += 2) channel[frame++] = view.getInt16(pos, true) / 32768;
        low = bytes[pos];
        samples += size;
        await schedule(buffer);
      }
      if (!samples || low !== undefined) throw Error("Incomplete speech");
    } finally {
      void stream.cancel().catch(() => {});
      stream.releaseLock();
      reader = undefined;
    }
  }
  void (async () => {
    // Start speaking the first sentence while the service renders the rest.
    const first = text.match(/^.{20,180}?[.!?](?=\s)/u)?.[0];
    const parts = first && text.length > first.length + 20 ? [first, text.slice(first.length).trimStart()] : [text];
    const chunks = parts.flatMap((part) => part.match(/[\s\S]{1,3900}(?:\s|$)|[\s\S]{1,3900}/gu) ?? []);
    for (const chunk of chunks) {
      controller.signal.throwIfAborted();
      const stall = new AbortController();
      const deadline = setTimeout(() => stall.abort(), 30000);
      try {
        const res = await fetch(url + "/speak", {
          method: "POST",
          redirect: "error",
          cache: "no-store",
          headers: { "Content-Type": "application/json", Accept: "audio/pcm" },
          body: JSON.stringify({ language, text: chunk, voiceSlot: audio.voiceSlot }),
          signal: AbortSignal.any([controller.signal, stall.signal]),
        });
        if (!res.ok) throw Error("speech");
        controller.signal.throwIfAborted();
        if (res.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() === "audio/pcm") {
          if (!res.body) throw Error("Missing speech");
          clearTimeout(deadline);
          await streamPCM(res.body, stall);
        } else {
          await schedule(await context.decodeAudioData(await res.arrayBuffer()));
        }
      } finally {
        clearTimeout(deadline);
      }
    }
    while (players.size)
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    if (!controller.signal.aborted) done();
  })().catch(() => {
    if (controller.signal.aborted) return;
    cancel();
    failed(played);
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
  continuous?: {
    syntheticPlaying?: () => boolean;
    onSpeech: (signal: AbortSignal) => undefined | ((text: string) => void);
  },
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
  const contributions = new WeakMap<MediaRecorder, (text: string) => void>();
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
  async function submit(blob: Blob, contribution?: (text: string) => void) {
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
    if (contribution) {
      partial("");
      contribution(text);
      return;
    }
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
          .then(() => submit(blob, contributions.get(rec)))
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
          if (loop && recorder) {
            const settle = loop.onSpeech(controller.signal);
            if (settle) contributions.set(recorder, settle);
          }
          if (!controller.signal.aborted) partial(language === "pt" ? "Falando…" : "Speaking…");
        }
      } else if (loop && voiced < 3) {
        voiced = 0;
      }
      if (hold) {
        if (now - since >= 60000) fail("long");
        return;
      }
      const pause =
        voiced >= 3 &&
        ((now - last >= (loop ? 500 : 950) && !(loop && loop.syntheticPlaying?.())) || now - since >= 45000);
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

/** Start one complete sentence early. Only the final result supplies the remainder. */
export function spokenReply(play: (text: string) => Promise<void>) {
  let pending = "";
  let prefix = "";
  let first: Promise<void> | undefined;
  return {
    delta(chunk: string) {
      if (first) return;
      pending += chunk;
      const sentence = pending.trimStart().match(/^(.{8,}?[.!?])(?=\s)/u)?.[1];
      if (!sentence) return;
      prefix = sentence;
      first = play(sentence);
    },
    async finish(answer: string) {
      if (first) await first;
      // A corrected final result stays visible. Never replay an inconsistent prefix.
      if (!answer.startsWith(prefix)) return;
      const rest = answer.slice(prefix.length).trim();
      if (rest) await play(rest);
    },
  };
}
