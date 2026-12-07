import { failureOf, waitForJob } from "./answers";
import { cleanTerms, recordingFile } from "./audio";
import { NANO_USD, type SpeechEngine, SpeechError, type SpeechOptions } from "./kinds";

/** Terms sent at most: enough for a workspace's names, and below ElevenLabs' 100 where its minimum billing starts. */
export const MOST_TERMS = 100;

/** AssemblyAI: the recording uploaded, a transcript job made from it, then asked about until it is done. */
export function assemblyAiEngine(apiKey: string, options: SpeechOptions): SpeechEngine {
  const send = options.fetch ?? fetch;
  const api = "https://api.assemblyai.com/v2";
  const auth = { authorization: apiKey };
  const model = "universal-3-5-pro";
  return {
    id: "assemblyai",
    model,
    // $0.21 an hour, plus $0.05 with key terms, which every call sends.
    nanoUsdPerHour: 0.26 * NANO_USD,
    minBilledSeconds: 0,
    async file(input) {
      const uploaded = await send(`${api}/upload`, {
        method: "POST",
        headers: { ...auth, "content-type": "application/octet-stream" },
        body: input.audio as Uint8Array<ArrayBuffer>,
      });
      if (!uploaded.ok) throw await failureOf(uploaded, "AssemblyAI");
      const { upload_url } = (await uploaded.json()) as { upload_url: string };
      const keyterms = cleanTerms(input.terms, MOST_TERMS, 6);
      const job: Record<string, unknown> = { audio_url: upload_url, speech_models: [model, "universal-2"] };
      if (keyterms.length > 0) job.keyterms_prompt = keyterms;
      const created = await send(`${api}/transcript`, {
        method: "POST",
        headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify(job),
      });
      if (!created.ok) throw await failureOf(created, "AssemblyAI");
      const { id } = (await created.json()) as { id: string };
      return waitForJob(async () => {
        const res = await send(`${api}/transcript/${id}`, { headers: auth });
        if (!res.ok) throw await failureOf(res, "AssemblyAI");
        const state = (await res.json()) as { status: string; text?: string | null; error?: string };
        if (state.status === "completed") return { text: state.text ?? "" };
        if (state.status !== "error") return null;
        // A recording with nothing said in it is an answer, not a failure.
        if (/no spoken audio/i.test(state.error ?? "")) return { text: "" };
        throw new SpeechError("refused", `AssemblyAI: ${state.error ?? "failed"}`);
      }, options);
    },
  };
}

/** ElevenLabs' Scribe: one request with the file, the words in its answer. */
export function elevenLabsEngine(apiKey: string, options: SpeechOptions): SpeechEngine {
  const send = options.fetch ?? fetch;
  const model = "scribe_v2";
  return {
    id: "elevenlabs",
    model,
    // $0.22 an hour, plus the 20% key terms add.
    nanoUsdPerHour: 0.264 * NANO_USD,
    minBilledSeconds: 0,
    async file(input) {
      const form = new FormData();
      form.set("model_id", model);
      form.set("file", recordingFile(input));
      form.set("tag_audio_events", "false");
      for (const term of cleanTerms(input.terms, MOST_TERMS, 5)) form.append("keyterms", term);
      const res = await send("https://api.elevenlabs.io/v1/speech-to-text", {
        method: "POST",
        headers: { "xi-api-key": apiKey },
        body: form,
      });
      if (!res.ok) throw await failureOf(res, "ElevenLabs");
      const answer = (await res.json()) as { text?: string };
      return { text: answer.text ?? "" };
    },
  };
}

/**
 * Soniox: the file uploaded, a transcription made from it and asked about, then its words read. The transcription
 * and the file are deleted at the provider once the answer is in, or the attempt failed.
 */
export function sonioxEngine(apiKey: string, options: SpeechOptions): SpeechEngine {
  const send = options.fetch ?? fetch;
  const api = "https://api.soniox.com/v1";
  const auth = { authorization: `Bearer ${apiKey}` };
  const model = "stt-async-v5";
  /** Deletes something at Soniox; a failure here never hides the answer. */
  const remove = (path: string) => send(`${api}/${path}`, { method: "DELETE", headers: auth }).catch(() => undefined);

  /** The words of a transcription already made, once it is done. */
  async function wordsOf(transcriptionId: string): Promise<{ text: string } | null> {
    const res = await send(`${api}/transcriptions/${transcriptionId}`, { headers: auth });
    if (!res.ok) throw await failureOf(res, "Soniox");
    const state = (await res.json()) as { status: string; error_message?: string | null };
    if (state.status === "error") throw new SpeechError("refused", `Soniox: ${state.error_message ?? "failed"}`);
    if (state.status !== "completed") return null;
    const transcript = await send(`${api}/transcriptions/${transcriptionId}/transcript`, { headers: auth });
    if (!transcript.ok) throw await failureOf(transcript, "Soniox");
    const answer = (await transcript.json()) as { text?: string };
    return { text: answer.text ?? "" };
  }

  return {
    id: "soniox",
    model,
    nanoUsdPerHour: 0.1 * NANO_USD,
    minBilledSeconds: 0,
    async file(input) {
      const form = new FormData();
      form.set("file", recordingFile(input));
      const uploaded = await send(`${api}/files`, { method: "POST", headers: auth, body: form });
      if (!uploaded.ok) throw await failureOf(uploaded, "Soniox");
      const { id: fileId } = (await uploaded.json()) as { id: string };
      try {
        const terms = cleanTerms(input.terms, MOST_TERMS, 6);
        const request: Record<string, unknown> = { model, file_id: fileId };
        if (input.language) request.language_hints = [input.language];
        if (terms.length > 0) request.context = { terms };
        const created = await send(`${api}/transcriptions`, {
          method: "POST",
          headers: { ...auth, "content-type": "application/json" },
          body: JSON.stringify(request),
        });
        if (!created.ok) throw await failureOf(created, "Soniox");
        const { id } = (await created.json()) as { id: string };
        try {
          return await waitForJob(() => wordsOf(id), options);
        } finally {
          await remove(`transcriptions/${id}`);
        }
      } finally {
        // People's voices stay at the provider no longer than the answer takes.
        await remove(`files/${fileId}`);
      }
    },
  };
}
