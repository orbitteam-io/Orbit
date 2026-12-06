/**
 * Reads the events of a server-sent stream one line at a time and hands back the payload of each: its `data:` lines,
 * joined by newlines, events with none left out. For APIs spoken over plain `fetch` (the SDKs read their own streams).
 */
class EventLines {
  /** The text after the last line break, not yet a whole line. */
  private partial = "";
  /** The last chunk ended on CR, so an LF opening the next one belongs to that same break. */
  private brokeOnCr = false;
  private dataLines: string[] = [];
  private ready: string[] = [];

  /** Takes the next piece of text; `last` ends the stream, closing any line and event still open. */
  feed(text: string, last: boolean): string[] {
    let piece = text;
    if (piece) {
      if (this.brokeOnCr && piece[0] === "\n") piece = piece.slice(1);
      this.brokeOnCr = piece.endsWith("\r");
    }
    const lines = (this.partial + piece).split(/\r\n|\r|\n/);
    this.partial = lines.pop() ?? "";
    for (const line of lines) this.take(line);
    if (last) {
      this.take(this.partial);
      this.partial = "";
      this.dispatch();
    }
    const done = this.ready;
    this.ready = [];
    return done;
  }

  private take(line: string) {
    if (line === "") this.dispatch();
    else if (line.startsWith("data:")) this.dataLines.push(line.slice(line[5] === " " ? 6 : 5));
  }

  /** A blank line ends an event. */
  private dispatch() {
    const payload = this.dataLines.join("\n");
    this.dataLines = [];
    if (payload) this.ready.push(payload);
  }
}

/** The `data` of each event in a response body, as it arrives. Line breaks may be LF, CR or CRLF, split over chunks. */
export async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const events = new EventLines();
  try {
    let finished = false;
    while (!finished) {
      const { done, value } = await reader.read();
      finished = done;
      yield* events.feed(decoder.decode(value, { stream: !done }), done);
    }
  } finally {
    // Stopping early (an error event, a reply that can't be read) closes the connection.
    reader.cancel().catch(() => {});
  }
}
