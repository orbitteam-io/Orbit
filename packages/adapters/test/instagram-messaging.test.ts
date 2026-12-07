import { expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import {
  createInstagramMessaging,
  InstagramError,
  instagramSignatureOk,
  parseInstagramWebhook,
  splitInstagramText,
  toInstagramText,
} from "../src/instagram-messaging";

test("a webhook body is Meta's only when signed with the app's secret", () => {
  const raw = JSON.stringify({ object: "instagram", entry: [] });
  const sig = `sha256=${createHmac("sha256", "app-secret").update(raw).digest("hex")}`;
  expect(instagramSignatureOk("app-secret", raw, sig)).toBe(true);
  expect(instagramSignatureOk("other-secret", raw, sig)).toBe(false);
  expect(instagramSignatureOk("app-secret", `${raw} `, sig)).toBe(false);
  expect(instagramSignatureOk("app-secret", raw, null)).toBe(false);
  expect(instagramSignatureOk("app-secret", raw, "sha1=abc")).toBe(false);
});

test("the webhook's events: a message with its files and ref, an opened ig.me link, an echo", () => {
  const events = parseInstagramWebhook({
    object: "instagram",
    entry: [
      {
        id: "1784",
        time: 1,
        messaging: [
          {
            sender: { id: "111" },
            recipient: { id: "1784" },
            timestamp: 5,
            message: {
              mid: "m1",
              text: "hi",
              attachments: [{ type: "image", payload: { url: "https://scontent.cdninstagram.com/a.jpg" } }],
              referral: { ref: "ABCD-EFGH", source: "SHORTLINKS", type: "OPEN_THREAD" },
            },
          },
          { sender: { id: "111" }, recipient: { id: "1784" }, referral: { ref: "WXYZ-2345", type: "OPEN_THREAD" } },
          { sender: { id: "1784" }, recipient: { id: "111" }, message: { mid: "m2", text: "reply", is_echo: true } },
          { sender: { id: "111" }, recipient: { id: "1784" }, read: { mid: "m2" } },
        ],
      },
    ],
  });
  expect(events).toEqual([
    {
      sender: "111",
      recipient: "1784",
      timestamp: 5,
      kind: "message",
      mid: "m1",
      text: "hi",
      attachments: [{ type: "image", url: "https://scontent.cdninstagram.com/a.jpg" }],
      ref: "ABCD-EFGH",
      echo: false,
      deleted: false,
    },
    expect.objectContaining({ kind: "referral", ref: "WXYZ-2345", mid: null }),
    expect.objectContaining({ kind: "message", echo: true }),
  ]);
  expect(parseInstagramWebhook({ object: "page", entry: [] })).toEqual([]);
  expect(parseInstagramWebhook(null)).toEqual([]);
});

test("Markdown as Instagram shows it: plain words, links as label (url)", () => {
  expect(
    toInstagramText("# Today\n**Three** meetings, *one* ~~moved~~. See [board](https://x.example/b) and `code`."),
  ).toBe("Today\nThree meetings, one moved. See board (https://x.example/b) and code.");
});

test("text is cut into pieces of at most 1000 bytes, never inside a character", () => {
  const long = `${"ação ".repeat(300)}fim`;
  const pieces = splitInstagramText(long);
  expect(pieces.length).toBeGreaterThan(1);
  for (const p of pieces) expect(Buffer.byteLength(p, "utf8")).toBeLessThanOrEqual(1000);
  expect(pieces.join(" ").replace(/\s+/g, " ")).toBe(long.replace(/\s+/g, " "));
  const word = "é".repeat(800);
  for (const p of splitInstagramText(word)) expect(Buffer.byteLength(p, "utf8")).toBeLessThanOrEqual(1000);
  expect(splitInstagramText(word).join("")).toBe(word);
});

test("Meta's errors by class: an expired token, past the 24 hours, a send that may have gone", async () => {
  const answer = (status: number, error: Record<string, unknown>) =>
    createInstagramMessaging({
      fetch: async () => new Response(JSON.stringify({ error }), { status }),
    });
  const failureOf = async (p: Promise<unknown>) => {
    try {
      await p;
      return "ok";
    } catch (e) {
      return e instanceof InstagramError ? e.failure : String(e);
    }
  };
  expect(await failureOf(answer(401, { code: 190 }).sendText("t", { to: "1", text: "x" }))).toBe("auth");
  expect(await failureOf(answer(400, { code: 10, error_subcode: 2534022 }).sendText("t", { to: "1", text: "x" }))).toBe(
    "window",
  );
  expect(await failureOf(answer(429, { code: 4 }).sendText("t", { to: "1", text: "x" }))).toBe("rate_limited");
  expect(await failureOf(answer(500, { code: 2 }).sendText("t", { to: "1", text: "x" }))).toBe("ambiguous");
  expect(await failureOf(answer(400, { code: 100 }).sendText("t", { to: "1", text: "x" }))).toBe("rejected");
});

test("a send goes to /me/messages with the bearer; files are fetched only from Instagram's hosts", async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const client = createInstagramMessaging({
    fetch: async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ message_id: "mid.1" }), { status: 200 });
    },
  });
  expect(await client.sendText("tok", { to: "42", text: "hello" })).toBe("mid.1");
  expect(calls[0]?.url).toBe("https://graph.instagram.com/v25.0/me/messages");
  expect(new Headers(calls[0]?.init?.headers).get("authorization")).toBe("Bearer tok");
  expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ recipient: { id: "42" }, message: { text: "hello" } });
  await expect(client.download("https://evil.example.com/a.jpg", 1000)).rejects.toThrow(InstagramError);
  await expect(client.download("http://scontent.cdninstagram.com/a.jpg", 1000)).rejects.toThrow(InstagramError);
});

test("Unified login: graph.facebook.com, the account by its id, a subscription and no refresh", async () => {
  const calls: { url: string; method: string; auth: string | null }[] = [];
  const client = createInstagramMessaging({
    accountId: "17841400000000001",
    fetch: async (url, init) => {
      calls.push({
        url,
        method: init?.method ?? "GET",
        auth: new Headers(init?.headers).get("authorization"),
      });
      const body = url.includes("/messages")
        ? { message_id: "mid.1" }
        : url.includes("subscribed_apps")
          ? { success: true }
          : { id: "17841400000000001", username: "orbit" };
      return new Response(JSON.stringify(body), { status: 200 });
    },
  });
  expect(client.unified).toBe(true);
  expect(await client.sendText("SUAT", { to: "111", text: "hi" })).toBe("mid.1");
  expect(await client.me("SUAT")).toEqual({ id: "17841400000000001", username: "orbit" });
  await client.subscribe?.("SUAT");
  expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
    "POST https://graph.facebook.com/v25.0/17841400000000001/messages",
    "GET https://graph.facebook.com/v25.0/17841400000000001?fields=id,username",
    "POST https://graph.facebook.com/v25.0/17841400000000001/subscribed_apps?subscribed_fields=messages,messaging_referrals",
  ]);
  expect(calls.every((c) => c.auth === "Bearer SUAT")).toBe(true);
  await expect(client.refresh("SUAT")).rejects.toBeInstanceOf(InstagramError);
  expect(() => createInstagramMessaging({ accountId: "../me" })).toThrow();
});

test("Instagram login keeps graph.instagram.com and /me, and subscribes there", async () => {
  const urls: string[] = [];
  const client = createInstagramMessaging({
    fetch: async (url) => {
      urls.push(url);
      return new Response(JSON.stringify({ message_id: "mid.2", success: true }), { status: 200 });
    },
  });
  expect(client.unified).toBeUndefined();
  await client.sendText("IGAA", { to: "111", text: "hi" });
  await client.subscribe?.("IGAA");
  expect(urls).toEqual([
    "https://graph.instagram.com/v25.0/me/messages",
    "https://graph.instagram.com/v25.0/me/subscribed_apps?subscribed_fields=messages,messaging_referrals",
  ]);
});
