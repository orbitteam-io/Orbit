import { expect, test } from "bun:test";
import { readLensStream } from "../src/features/master/lens-stream";

function stream(value: string) {
  const bytes = new TextEncoder().encode(value);
  return new ReadableStream<Uint8Array>({
    start(c) {
      for (const x of bytes) c.enqueue(new Uint8Array([x]));
      c.close();
    },
  });
}
test("Lens decodes partial UTF-8 frames and trusts only the last complete server result", async () => {
  const deltas: string[] = [];
  const value = await readLensStream(
    stream('data: {"delta":"Reunião"}\n\ndata: {"result":{"answer":"Café [A]."}}\n\n'),
    new AbortController().signal,
    (t) => deltas.push(t),
  );
  expect(deltas).toEqual(["Reunião"]);
  expect(value.answer).toBe("Café [A].");
});
test("No incomplete, oversized or aborted Lens stream can produce a final answer", async () => {
  for (const data of [
    'data: {"delta":"draft"}\n\n',
    'data: {"result":{"answer":"unfinished"}}',
    'data: {"error":"interrupted"}\n\n',
    'data: {"delta":"' + "x".repeat(8001) + '"}\n\n',
    'data: {"result":{"answer":"ok"}}\n\ndata: {"delta":"more"}\n\n',
  ]) {
    await expect(readLensStream(stream(data), new AbortController().signal, () => {})).rejects.toThrow();
  }
  const abort = new AbortController();
  abort.abort();
  await expect(
    readLensStream(stream('data: {"result":{"answer":"ok"}}\n\n'), abort.signal, () => {}),
  ).rejects.toThrow();
});
