import { afterEach, describe, expect, test } from "bun:test";
import {
  CHROME_CLOSE,
  type ChromeConnection,
  type ChromeHub,
  type ChromeSocket,
  chromeLinkOfToken,
  createChromeHub,
  createChromeLink,
  createChromeToolSource,
  listChromeLinks,
  redeemChromeCode,
  revokeChromeLink,
  siteAllowed,
  type ToolContext,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";
import { runContext } from "./mail-fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
  f = undefined as never;
});

/** A socket as the hub sees it: every frame it sent and how it was closed. */
function fakeConn() {
  const sent: Record<string, unknown>[] = [];
  const state = { closed: null as number | null };
  const conn: ChromeConnection = {
    send: (text) => sent.push(JSON.parse(text) as Record<string, unknown>),
    close: (code) => {
      state.closed = code;
    },
  };
  return { conn, sent, state };
}

async function linked(hub: ChromeHub, userId: string, tabs: { id: number; title: string; url: string }[]) {
  const { code } = await createChromeLink(f.db, userId, f.org.id);
  const { token, linkId } = await redeemChromeCode(f.db, { code, name: "Chrome on Windows" });
  const c = fakeConn();
  const socket = hub.open(c.conn);
  await hub.message(socket, JSON.stringify({ t: "hello", token, version: 1, tabs }));
  return { ...c, socket, token, linkId };
}

/** Answers every batch with `reply` (a look of the page unless set). */
function answering(
  hub: ChromeHub,
  socket: ChromeSocket,
  sent: Record<string, unknown>[],
  reply?: (frame: Record<string, unknown>) => unknown[],
) {
  const seen = new Set<unknown>();
  const timer = setInterval(() => {
    for (const frame of sent) {
      if (frame.t !== "batch" || seen.has(frame.id)) continue;
      seen.add(frame.id);
      const commands = frame.commands as { command: string }[];
      const answers =
        reply?.(frame) ??
        commands.map((c) =>
          c.command === "snapshot"
            ? {
                ok: true,
                data: {
                  snapshot: '- textbox "Post text" [ref=e1]\n- button "Post" [ref=e2]',
                  url: "https://x.com/compose/post",
                },
              }
            : { ok: true, data: {} },
        );
      void hub.message(socket, JSON.stringify({ t: "answer", id: frame.id, answers }));
    }
  }, 5);
  return () => clearInterval(timer);
}

describe("linking a person's own browser (ADR 0277 §2)", () => {
  test("a one-time code becomes a token once, and a removed link refuses its token", async () => {
    f = await setup();
    const { link, code } = await createChromeLink(f.db, f.owner.id, f.org.id);
    expect(link.connected).toBe(false);
    const got = await redeemChromeCode(f.db, { code, name: "Brave on macOS" });
    expect(got.token.startsWith("ocx_")).toBe(true);
    expect(got.org.id).toBe(f.org.id);
    await expect(redeemChromeCode(f.db, { code, name: "again" })).rejects.toThrow();
    expect((await chromeLinkOfToken(f.db, got.token)).userId).toBe(f.owner.id);
    const [listed] = await listChromeLinks(f.db, f.owner.id, f.org.id);
    expect(listed?.name).toBe("Brave on macOS");
    await revokeChromeLink(f.db, f.owner.id, f.org.id, got.linkId);
    await expect(chromeLinkOfToken(f.db, got.token)).rejects.toThrow();
  });

  test("a person can't remove someone else's link", async () => {
    f = await setup();
    const other = await addMember(f.db, f.org.id, "member", "Bia");
    const { code } = await createChromeLink(f.db, f.owner.id, f.org.id);
    const got = await redeemChromeCode(f.db, { code, name: "" });
    await expect(revokeChromeLink(f.db, other.id, f.org.id, got.linkId)).rejects.toThrow();
  });
});

describe("the socket hub (ADR 0277 §4)", () => {
  test("hello with a token is welcomed and its tabs are the person's", async () => {
    f = await setup();
    const hub = createChromeHub({ db: f.db });
    const s = await linked(hub, f.owner.id, [{ id: 7, title: "Home / X", url: "https://x.com/home" }]);
    expect(s.sent[0]).toEqual({ t: "welcome", linkId: s.linkId });
    expect(hub.anyIn(f.org.id)).toBe(true);
    expect(hub.linksOf(f.org.id, f.owner.id)[0]?.tabs).toEqual([
      { id: "7", title: "Home / X", url: "https://x.com/home" },
    ]);
  });

  test("a bad token is told it is unlinked", async () => {
    f = await setup();
    const hub = createChromeHub({ db: f.db });
    const c = fakeConn();
    const socket = hub.open(c.conn);
    await hub.message(socket, JSON.stringify({ t: "hello", token: "ocx_nope", version: 1, tabs: [] }));
    expect(c.state.closed).toBe(CHROME_CLOSE.unlinked);
  });

  test("a batch is answered, and a call waiting when the socket closes fails", async () => {
    f = await setup();
    const hub = createChromeHub({ db: f.db });
    const s = await linked(hub, f.owner.id, [{ id: 7, title: "X", url: "https://x.com/home" }]);
    const stop = answering(hub, s.socket, s.sent);
    const answers = await hub.batch(s.linkId, {
      kind: "batch",
      tabId: "7",
      agent: "Nova",
      commands: [{ command: "snapshot", args: [], timeoutSeconds: 5 }],
    });
    stop();
    expect(answers[0]?.ok).toBe(true);
    const waiting = hub.batch(s.linkId, { kind: "batch", tabId: "7", agent: "Nova", commands: [] });
    hub.close(s.socket);
    await expect(waiting).rejects.toThrow();
  });

  test("a second socket for the same link replaces the first; a revoked link closes", async () => {
    f = await setup();
    const hub = createChromeHub({ db: f.db });
    const s = await linked(hub, f.owner.id, []);
    const again = fakeConn();
    const socket2 = hub.open(again.conn);
    await hub.message(socket2, JSON.stringify({ t: "hello", token: s.token, version: 1, tabs: [] }));
    expect(s.state.closed).toBe(CHROME_CLOSE.replaced);
    hub.revoke(s.linkId);
    expect(again.state.closed).toBe(CHROME_CLOSE.unlinked);
    expect(hub.anyIn(f.org.id)).toBe(false);
  });
});

describe("the tools (ADR 0277 §5, §6)", () => {
  async function ready() {
    f = await setup();
    const hub = createChromeHub({ db: f.db });
    const source = createChromeToolSource({ hub });
    const ctx = await runContext(f);
    return { hub, source, ctx };
  }
  const tool = async (source: ReturnType<typeof createChromeToolSource>, ctx: ToolContext, name: string) => {
    const t = (await source.tools(ctx)).find((d) => d.name === name);
    if (!t) throw new Error(`no ${name}`);
    return t;
  };

  test("offered only while the person who typed the request has their browser connected", async () => {
    const { hub, source, ctx } = await ready();
    expect(await source.tools(ctx)).toEqual([]);
    const other = await addMember(f.db, f.org.id, "member", "Bia");
    await linked(hub, other.id, [{ id: 1, title: "X", url: "https://x.com/home" }]);
    expect(await source.tools(ctx)).toEqual([]);
    await linked(hub, f.owner.id, [{ id: 2, title: "X", url: "https://x.com/home" }]);
    expect((await source.tools(ctx)).map((t) => t.name)).toEqual([
      "chrome_tabs",
      "chrome_read",
      "chrome_do",
      "chrome_publish",
    ]);
  });

  test("reads a shared tab, and a step that would post asks for chrome_publish instead", async () => {
    const { hub, source, ctx } = await ready();
    const s = await linked(hub, f.owner.id, [{ id: 2, title: "X", url: "https://x.com/compose/post" }]);
    const stop = answering(hub, s.socket, s.sent);
    try {
      const read = await (await tool(source, ctx, "chrome_read")).execute({}, ctx);
      expect(read.isError).toBeFalsy();
      expect(read.content).toContain('button "Post"');
      const posting = await (await tool(source, ctx, "chrome_do")).execute(
        {
          steps: [
            { do: "fill", target: "e1", text: "hi" },
            { do: "click", target: "e2" },
          ],
        },
        ctx,
      );
      expect(posting.isError).toBe(true);
      expect((posting.data as { code?: string }).code).toBe("browser.publish_asks");
      // Nothing ran in the tab: only looks went out (the read's, and the one that read what e2 says).
      const commands = s.sent.filter((x) => x.t === "batch").flatMap((x) => x.commands as { command: string }[]);
      expect(commands.every((c) => c.command === "snapshot")).toBe(true);
    } finally {
      stop();
    }
  });

  test("publishing shows its words on the card and runs once they match the steps", async () => {
    const { hub, source, ctx } = await ready();
    const s = await linked(hub, f.owner.id, [{ id: 2, title: "X", url: "https://x.com/compose/post" }]);
    const publish = await tool(source, ctx, "chrome_publish");
    expect(publish.sensitive).toBe(true);
    const input = {
      where: "X",
      text: "Launch day!",
      steps: [
        { do: "fill", target: "e1", text: "Launch day!" },
        { do: "click", target: "e2" },
      ],
    };
    expect(publish.describe?.(input)).toEqual({ title: "Publish on X from your browser", detail: "Launch day!" });
    const mismatch = await publish.execute({ ...input, text: "Something else" }, ctx);
    expect(mismatch.isError).toBe(true);
    const stop = answering(hub, s.socket, s.sent);
    try {
      const out = await publish.execute(input, ctx);
      expect(out.isError).toBeFalsy();
      const commands = s.sent.filter((x) => x.t === "batch").flatMap((x) => x.commands as { command: string }[]);
      expect(commands.map((c) => c.command)).toContain("fill");
      expect(commands.map((c) => c.command)).toContain("click");
    } finally {
      stop();
    }
  });

  test("sites outside the agent's list stay closed", () => {
    expect(siteAllowed("https://x.com/home", ["x.com"])).toBe(true);
    expect(siteAllowed("https://mobile.x.com/", ["*.x.com"])).toBe(true);
    expect(siteAllowed("https://evil.com/x.com", ["x.com"])).toBe(false);
    expect(siteAllowed("https://any.example/", [])).toBe(true);
  });
});
