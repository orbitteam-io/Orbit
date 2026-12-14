import { expect, test } from "bun:test";
import {
  createWhatsAppAgents,
  oggOpusDurationMs,
  parseUpdates,
  splitWhatsAppText,
  toWhatsAppText,
  WhatsAppAgentError,
} from "../src/whatsapp-agents";

type Call = { url: string; init?: RequestInit };

/** A fetch that answers each call in turn and records what it was asked. */
function fakeFetch(answers: Response[]) {
  const calls: Call[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const next = answers.shift();
    if (!next) throw new Error("no answer");
    return next;
  };
  return { fetch, calls };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

const failure = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (error) {
    return error instanceof WhatsAppAgentError ? error.failure : String(error);
  }
};

const poll = (messages: unknown[], contacts: unknown[] = []) => ({
  object: "whatsapp_agent_platform",
  next_offset: 42,
  entry: [{ changes: [{ field: "messages", value: { messages, contacts } }] }],
});

test("interactive replies, buttons and templates preserve body text and media IDs without following links", () => {
  const messages = [
    {
      type: "interactive",
      interactive: { header: { type: "image", image: { id: "photo" } }, body: { text: "Available today" } },
    },
    { type: "interactive", interactive: { button_reply: { title: "Details", id: "internal" } } },
    { type: "interactive", interactive: { list_reply: { title: "Option" } } },
    { type: "button", button: { text: "Yes" } },
    { type: "buttons", buttons: { header: { video: { id: "clip" } }, body: "Watch" } },
    {
      type: "template",
      template: {
        components: [
          { type: "HEADER", parameters: [{ type: "document", document: { id: "doc", filename: "file.pdf" } }] },
          { type: "body", parameters: [{ type: "text", text: "Invoice" }] },
        ],
      },
    },
    {
      type: "interactive",
      interactive: { header: { image: { link: "https://example.invalid" } }, body: { text: "No download" } },
    },
  ].map((m, i) => ({ ...m, id: String(i), from: "user:1" }));
  const got = parseUpdates(poll(messages)).messages;
  expect(got.map((m) => m.text)).toEqual([
    "Available today",
    "Details",
    "Option",
    "Yes",
    "Watch",
    "Invoice",
    "No download",
  ]);
  expect(got.map((m) => m.media?.id ?? null)).toEqual(["photo", null, null, null, "clip", "doc", null]);
  expect(got[5]?.media?.filename).toBe("file.pdf");
});

test("a poll reads text, files and voice notes, skips what it can't read, and keeps the cursor", () => {
  const got = parseUpdates(
    poll(
      [
        { id: "m1", from: "user:1", timestamp: "1796000000", type: "text", text: { body: "hi" } },
        {
          id: "m2",
          from: "user:1",
          type: "audio",
          audio: { id: "media.9", mime_type: "audio/ogg; codecs=opus", voice: true },
        },
        {
          id: "m3",
          from: "user:1",
          type: "image",
          image: { id: "media.8", caption: "receipt" },
          context: { forwarded: true },
        },
        { id: "m4", type: "text", text: { body: "no sender" } },
        "garbage",
      ],
      [{ wa_id: "15550100", profile: { name: "Ana" } }],
    ),
  );
  expect(got.nextOffset).toBe(42);
  expect(got.contact).toEqual({ name: "Ana", number: "15550100" });
  expect(got.messages.map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
  expect(got.messages[0]).toMatchObject({ text: "hi", timestamp: 1_796_000_000, forwarded: false });
  expect(got.messages[1]?.media).toMatchObject({ kind: "audio", id: "media.9", voice: true });
  expect(got.messages[2]).toMatchObject({ text: "receipt", forwarded: true });
  expect(() => parseUpdates({ object: "something else", next_offset: 1 })).toThrow(WhatsAppAgentError);
});

test("calls carry the key as a bearer, a first poll has no offset, and WhatsApp's refusals map to their class", async () => {
  const { fetch, calls } = fakeFetch([
    json(poll([])),
    new Response(null, { status: 204 }),
    json({ error: { code: 190 } }, 401),
    json({ error: { code: 1752041 } }, 409),
    json({ error: { code: 130429 } }, 429, { "retry-after": "30" }),
    json({ messages: [{ id: "wamid.1" }] }),
    json({ error: { code: 131005 } }, 403),
    json({ error: { code: 2 } }, 500),
  ]);
  const wa = createWhatsAppAgents({ fetch });
  expect((await wa.updates("k", { offset: null, timeoutS: 0 })).nextOffset).toBe(42);
  expect(calls[0]?.url).toBe("https://api.whatsapp.com/agent/v1/updates?timeout=0&limit=50");
  expect(new Headers(calls[0]?.init?.headers).get("authorization")).toBe("Bearer k");
  expect(await wa.updates("k", { offset: 42, timeoutS: 99 })).toEqual({
    nextOffset: null,
    messages: [],
    contact: null,
  });
  expect(calls[1]?.url).toContain("timeout=25");
  expect(calls[1]?.url).toContain("offset=42");
  expect(await failure(wa.updates("k", { offset: 1, timeoutS: 0 }))).toBe("auth");
  expect(await failure(wa.updates("k", { offset: 1, timeoutS: 0 }))).toBe("conflict");
  const limited = await wa.updates("k", { offset: 1, timeoutS: 0 }).catch((e: WhatsAppAgentError) => e);
  expect(limited).toMatchObject({ failure: "rate_limited", retryAfterS: 30 });
  expect(await wa.sendText("k", { to: "user:1", text: "hello", replyTo: "wamid.0" })).toBe("wamid.1");
  expect(JSON.parse(String(calls[5]?.init?.body))).toEqual({
    messaging_product: "whatsapp",
    to: "user:1",
    type: "text",
    text: { body: "hello", preview_url: false },
    context: { message_id: "wamid.0" },
  });
  expect(await failure(wa.sendText("k", { to: "user:2", text: "x" }))).toBe("not_creator");
  // A server error on a write may have sent it.
  expect(await failure(wa.sendText("k", { to: "user:1", text: "x" }))).toBe("ambiguous");
});

test("a received file is fetched only from WhatsApp's own host, at its stated size and digest", async () => {
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const hex = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
  const info = (url: string, extra: Record<string, unknown> = {}) =>
    json({ url, mime_type: "image/jpeg", sha256: hex, file_size: 4, ...extra });
  const { fetch, calls } = fakeFetch([
    info("https://lookaside.fbsbx.com/whatsapp/media?id=1"),
    new Response(bytes, { status: 200 }),
    info("https://evil.example.com/x"),
    info("https://lookaside.fbsbx.com/x", { sha256: "00" }),
    new Response(bytes, { status: 200 }),
  ]);
  const wa = createWhatsAppAgents({ fetch });
  const got = await wa.download("k", "media.1", 1024);
  expect(got).toEqual({ bytes, type: "image/jpeg" });
  expect(new Headers(calls[1]?.init?.headers).get("authorization")).toBe("Bearer k");
  expect(await failure(wa.download("k", "media.2", 1024))).toBe("rejected");
  expect(await failure(wa.download("k", "media.3", 1024))).toBe("rejected");
  expect(await failure(wa.download("k", "../etc", 1024))).toBe("gone");
});

test("Markdown becomes WhatsApp's marks", () => {
  expect(toWhatsAppText("**Bold** and *italic* and ~~gone~~")).toBe("*Bold* and _italic_ and ~gone~");
  expect(toWhatsAppText("## Today\n- one\n- two")).toBe("*Today*\n- one\n- two");
  expect(toWhatsAppText("[docs](https://example.com) and https://example.com")).toBe(
    "docs (https://example.com) and https://example.com",
  );
  expect(toWhatsAppText("2 * 3 * 4")).toBe("2 * 3 * 4");
});

test("long text splits at a paragraph or a line, in order, never past the limit", () => {
  const text = `${"a".repeat(30)}\n\n${"b".repeat(30)}\n${"c".repeat(30)}`;
  const pieces = splitWhatsAppText(text, 40);
  expect(pieces).toEqual(["a".repeat(30), "b".repeat(30), "c".repeat(30)]);
  expect(splitWhatsAppText("x".repeat(90), 40).every((p) => p.length <= 40)).toBe(true);
  expect(splitWhatsAppText("  ")).toEqual([]);
});

test("a voice note's length comes from its last Ogg page", () => {
  const page = (granule: bigint) => {
    const b = new Uint8Array(40);
    b.set([0x4f, 0x67, 0x67, 0x53, 0], 0);
    new DataView(b.buffer).setBigUint64(6, granule, true);
    return b;
  };
  const file = new Uint8Array([...page(0n), ...page(48_000n * 7n)]);
  expect(oggOpusDurationMs(file)).toBe(7000);
  expect(oggOpusDurationMs(new Uint8Array(64))).toBeNull();
});
