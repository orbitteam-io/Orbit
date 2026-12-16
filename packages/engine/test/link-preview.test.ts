import { expect, test } from "bun:test";
import { previewLinks } from "@cyryx-orbit/ui/markdown";
import { publicPreview } from "../src/link-preview";

test("metadata order is stable and a blocked image cannot hide a safe same-origin alternative", async () => {
  const calls: string[] = [];
  const read = async (url: URL) => {
    calls.push(url.href);
    if (url.pathname === "/photo.png")
      return { contentType: "image/png", body: Buffer.from("89504e470d0a1a0a0000000d49484452", "hex") };
    return {
      contentType: "text/html",
      body: Buffer.from(`<head><title>Fallback</title>
      <meta name="description" content="Fallback description">
      <meta name="twitter:title" content="Card title">
      <meta name="twitter:description" content="Card description">
      <meta property="og:title" content="   ">
      <meta property="og:image:secure_url" content="https://unrelated.example.org/p.png">
      <meta name="twitter:image:src" content="/photo.png">
      <link rel="alternate" type="application/json+oembed" href="https://unrelated.example.org/json"></head>`),
    };
  };
  const card = await publicPreview("https://cards.example.org/story", "https://orbit.example.org", read);
  expect(card).toMatchObject({ title: "Card title", description: "Card description" });
  expect(card?.thumbnail).toStartWith("data:image/png;base64,");
  expect(calls.sort()).toEqual([
    "https://cards.example.org/favicon.ico",
    "https://cards.example.org/photo.png",
    "https://cards.example.org/story",
  ]);
});
test("Open Graph wins over Twitter regardless of tag order and oEmbed may identify the author", async () => {
  const card = await publicPreview("https://stories.example.org/story", "https://orbit.example.org", async () => ({
    contentType: "text/html",
    body: Buffer.from(
      '<head><meta property="og:title" content="Story"><meta name="twitter:title" content="Social"><meta property="og:site_name" content="Publisher"></head>',
    ),
  }));
  expect(card).toMatchObject({ title: "Story", description: "Publisher" });
  const embed = await publicPreview("https://vimeo.com/123", "https://orbit.example.org", async () => ({
    contentType: "application/json",
    body: Buffer.from(JSON.stringify({ title: " ", author_name: "Artist", html: "<script>ignored</script>" })),
  }));
  expect(embed?.title).toBe("Artist");
});
test("public preview keeps images on the page origin and reuses validated icons", async () => {
  const calls: string[] = [];
  const read = async (url: URL) => {
    calls.push(url.href);
    if (url.pathname === "/logo.png")
      return { contentType: "image/png", body: Buffer.from("89504e470d0a1a0a0000000d49484452", "hex") };
    return {
      contentType: "text/html; charset=utf-8",
      body: Buffer.from(
        '<head><title>News</title><meta property="og:title" content="Main story"><meta name="description" content="Today"><meta property="og:image" content="https://outside.example.org/image"><link rel="icon" href="/logo.png"></head>',
      ),
    };
  };
  const preview = await publicPreview("https://news.example.org/item", "https://orbit.example.org", read);
  expect(preview).toMatchObject({ title: "Main story", description: "Today", thumbnail: null });
  expect(preview?.icon).toStartWith("data:image/png;base64,");
  await publicPreview("https://news.example.org/other", "https://orbit.example.org", read);
  await publicPreview("https://news.example.org/third", "https://orbit.example.org", read, "another-workspace");
  expect(calls).toEqual([
    "https://news.example.org/item",
    "https://news.example.org/logo.png",
    "https://news.example.org/other",
    "https://news.example.org/third",
    "https://news.example.org/logo.png",
  ]);
});
test("only exact, distinct public links are selectable and no prefix of a private link is accepted", () => {
  const a = "https://a.example.org/story";
  const b = "https://b.example.org";
  expect(previewLinks(`News ${a} ${a} ${b} ${b}?token=1 https://u@c.example.org`)).toEqual([a, b]);
  expect(previewLinks(`${a}?token=1`)).toEqual([]);
  expect(previewLinks(`${a} ${b} ${a}/2 ${b}/2`)).toHaveLength(3);
});
test("rejects credential-bearing URLs, custom ports, local and workspace links before fetching", async () => {
  let called = false;
  for (const url of [
    "http://example.org",
    "https://example.org/?secret=1",
    "https://user@example.org",
    "https://127.0.0.1",
    "https://localhost",
    "https://example.org:9443",
    "https://orbit.example.org/path",
  ]) {
    expect(
      await publicPreview(url, "https://orbit.example.org", async () => {
        called = true;
        throw Error();
      }),
    ).toBeNull();
  }
  expect(called).toBe(false);
});

test("only standalone public YouTube ids can carry a query", () => {
  const link = "https://www.youtube.com/watch?v=a1bc_de-123";
  expect(previewLinks(link)).toEqual([link]);
  for (const other of [link + "&key=123", link + "#secret", link.replace(".com", ".com.evil.org"), link + "d"])
    expect(previewLinks(other)).toEqual([]);
});

test("trusted oEmbed fallbacks supply text and validated media without running embed HTML", async () => {
  for (const [source, host, cdn] of [
    ["https://www.youtube.com/watch?v=a1bc_de-123", "www.youtube.com", "i.ytimg.com"],
    ["https://youtu.be/a1bc_de-123", "www.youtube.com", "i.ytimg.com"],
    ["https://player.vimeo.com/video/12", "vimeo.com", "i.vimeocdn.com"],
    ["https://open.spotify.com/track/123", "open.spotify.com", "i.scdn.co"],
    ["https://www.tiktok.com/@example/video/123", "www.tiktok.com", "p16.tiktokcdn.com"],
  ] as const) {
    const seen: string[] = [];
    const preview = await publicPreview(source, "https://orbit.example.org", async (url) => {
      seen.push(url.hostname);
      if (url.searchParams.get("url") === source)
        return {
          contentType: "application/json; charset=utf-8",
          body: Buffer.from(
            JSON.stringify({
              title: "Story",
              provider_name: "Media",
              thumbnail_url: "https://" + cdn + "/pic.jpg",
              html: "<script>bad()</script>",
            }),
          ),
        };
      if (url.hostname === cdn)
        return { contentType: "image/png", body: Buffer.from("89504e470d0a1a0a0000000d49484452", "hex") };
      throw new Error("unavailable");
    });
    expect(seen[1]).toBe(host);
    expect(preview).toMatchObject({ title: "Story", description: "Media" });
    expect(preview?.thumbnail).toStartWith("data:image/png;base64,");
  }
});
test("oEmbed cannot nominate an unrelated image host or replace an existing title", async () => {
  const seen: string[] = [];
  const result = await publicPreview("https://vimeo.com/123", "https://orbit.example.org", async (url) => {
    seen.push(url.hostname);
    if (url.search)
      return {
        contentType: "application/json",
        body: Buffer.from(
          JSON.stringify({ title: "Bad", thumbnail_url: "https://i.vimeocdn.com.untrusted.org/p.png" }),
        ),
      };
    return { contentType: "text/html", body: Buffer.from("<head><title>Original</title></head>") };
  });
  expect(result).toMatchObject({ title: "Original", thumbnail: null });
  expect(seen.every((host) => host === "vimeo.com")).toBe(true);
});
