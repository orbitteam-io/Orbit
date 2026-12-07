import { type ClientHttp2Session, connect, constants } from "node:http2";

/** One HTTP/2 POST and its answer: the seam tests replace (no network). */
export interface Http2Client {
  request(
    origin: string,
    request: { path: string; headers: Record<string, string>; body: string; timeoutMs: number },
  ): Promise<{ status: number; body: string }>;
  close(): void;
}

const IDLE_DEFAULT_MS = 10 * 60_000;

/**
 * `node:http2` with one session per origin, reused by every request and opened again after the server
 * sends GOAWAY, the session fails or it closes. A session nothing used for `idleMs` is closed.
 */
export function createNodeHttp2Client(options: { idleMs?: number } = {}): Http2Client {
  const idleMs = options.idleMs ?? IDLE_DEFAULT_MS;
  const open = new Map<string, { session: ClientHttp2Session; idle: ReturnType<typeof setTimeout> | null }>();

  /** Forgets `session` for `origin`, unless another took its place already. */
  function forget(origin: string, session: ClientHttp2Session) {
    const entry = open.get(origin);
    if (entry?.session !== session) return;
    if (entry.idle) clearTimeout(entry.idle);
    open.delete(origin);
  }

  function connectTo(origin: string) {
    const session = connect(origin);
    // Draining: streams already open finish, new requests get a new session.
    session.on("goaway", () => {
      forget(origin, session);
      session.close();
    });
    // Without a listener an error would end the process; the streams on it fail on their own.
    session.on("error", () => forget(origin, session));
    session.on("close", () => forget(origin, session));
    const entry = { session, idle: null as ReturnType<typeof setTimeout> | null };
    open.set(origin, entry);
    return entry;
  }

  /** The session for `origin`, its idle timer started over. */
  function sessionFor(origin: string): ClientHttp2Session {
    let entry = open.get(origin);
    if (!entry || entry.session.closed || entry.session.destroyed) entry = connectTo(origin);
    const { session } = entry;
    if (entry.idle) clearTimeout(entry.idle);
    entry.idle = setTimeout(() => {
      forget(origin, session);
      session.close();
    }, idleMs);
    // An idle connection must not keep the process from ending.
    entry.idle.unref?.();
    return session;
  }

  return {
    request(origin, request) {
      return new Promise((resolve, reject) => {
        let done = false;
        let stream: ReturnType<ClientHttp2Session["request"]> | undefined;
        const finish = (settle: () => void) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          settle();
        };
        const timer = setTimeout(() => {
          finish(() => reject(new Error(`no answer in ${request.timeoutMs} ms`)));
          stream?.close(constants.NGHTTP2_CANCEL);
        }, request.timeoutMs);
        try {
          stream = sessionFor(origin).request({ ":method": "POST", ":path": request.path, ...request.headers });
        } catch (error) {
          finish(() => reject(error));
          return;
        }
        let status = 0;
        const chunks: Buffer[] = [];
        stream.on("response", (headers) => {
          status = Number(headers[":status"] ?? 0);
        });
        stream.on("data", (chunk: Buffer | string) => {
          chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
        });
        stream.on("end", () => finish(() => resolve({ status, body: Buffer.concat(chunks).toString("utf8") })));
        stream.on("error", (error) => finish(() => reject(error)));
        stream.on("close", () => finish(() => reject(new Error("the stream closed without an answer"))));
        stream.end(request.body);
      });
    },
    close() {
      for (const [origin, entry] of open) {
        forget(origin, entry.session);
        entry.session.close();
      }
    },
  };
}
