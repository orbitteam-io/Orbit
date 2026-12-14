/** Lens streams carry a bounded answer and one final authoritative result. Never turn a
 * truncated connection into a completed answer, a follow-up or an automatic second call. */
export async function readLensStream(
  stream: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  delta: (text: string) => void,
) {
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "";
  let length = 0;
  let total = 0;
  let result: { answer: string } | undefined;
  const abort = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    while (true) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) break;
      total += chunk.value.byteLength;
      if (total > 512000) throw new Error("Invalid Lens response");
      pending += decoder.decode(chunk.value, { stream: true });
      let i = pending.indexOf("\n\n");
      while (i >= 0) {
        const frame = pending.slice(0, i);
        pending = pending.slice(i + 2);
        if (!frame.startsWith("data: ") || result) throw new Error("Invalid Lens frame");
        const value = JSON.parse(frame.slice(6)) as { delta?: unknown; result?: { answer: string } };
        if (typeof value.delta === "string") {
          length += value.delta.length;
          if (length > 8000) throw new Error("Invalid Lens length");
          delta(value.delta);
        } else if (typeof value.result?.answer === "string" && value.result.answer.length <= 8000)
          result = value.result;
        else throw new Error("Incomplete Lens response");
        i = pending.indexOf("\n\n");
      }
    }
    if (!result || pending || decoder.decode()) throw new Error("Missing Lens result");
    return result;
  } finally {
    signal.removeEventListener("abort", abort);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
