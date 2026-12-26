import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { en, serverText } from "@cyryx-orbit/i18n";
import { LOCALE_CODES } from "@cyryx-orbit/i18n/locale";
import type { Message } from "../src";
import { turnOnAdvice } from "../src/connectors/server-apps";
import { NAMED_BUTTONS_LINE, toTurns } from "../src/context";
import { HOW_TO_GET } from "../src/tools/directory";
import { ownCardNote, UI_WORDS, uiGlossLine, uiQuote, uiWord } from "../src/ui-words";

const msg = (over: Partial<Message>): Message =>
  ({ authorUserId: null, authorAgentId: null, body: "", ...over }) as Message;

/** Every text the app itself shows in English (`en` holds them all). */
function appLabels(): Set<string> {
  const out = new Set<string>();
  const walk = (o: unknown) => {
    if (typeof o === "string") out.add(o);
    else if (o && typeof o === "object") for (const v of Object.values(o)) walk(v);
  };
  walk(en);
  return out;
}

test("every label an agent may name is real text of the app, in every language", () => {
  for (const [word, key] of Object.entries(UI_WORDS)) {
    // `serverText` gives the key back when no text has it: a renamed or removed key fails here.
    for (const code of LOCALE_CODES) {
      const text = serverText(code, key);
      expect(text, `${word} in ${code}`).not.toBe(key);
      expect(text.trim().length, `${word} in ${code}`).toBeGreaterThan(0);
      expect(text, `${word} in ${code}`).not.toContain("{{");
    }
  }
});

test("labels come out as the person's app shows them", () => {
  expect(uiWord("createTeam", "en")).toBe("Create the team");
  expect(uiWord("createTeam", "pt-BR")).toBe("Criar o time");
  expect(uiQuote("undo", "pt-BR")).toBe('"Desfazer"');
  // No language known: English, the app's default.
  expect(uiWord("undo", null)).toBe("Undo");
});

test("a person whose app is in another language gets the labels the rules name, in their words", () => {
  expect(uiGlossLine("en")).toBeNull();
  expect(uiGlossLine(null)).toBeNull();
  const pt = uiGlossLine("pt-BR") ?? "";
  expect(pt).toContain('Undo = "Desfazer"');
  expect(pt).toContain('Download PDF = "Baixar PDF"');
  expect(pt).toContain('Apps and connectors = "Apps e conectores"');
  // It goes with every turn: short.
  expect(pt.length).toBeLessThan(260);
  expect(pt).toContain("never your own translation");
  expect(uiGlossLine("de") ?? "").toContain('Undo = "Rückgängig"');
});

test("a card of the agent's own says it is a card, its button as the person sees it, and when it is settled", () => {
  const team = { actionCard: { kind: "team_proposal", state: "pending", expiresAt: "2099-01-01T00:00:00Z" } };
  const open = ownCardNote(team, { locale: "pt-BR" });
  expect(open).toContain("a card proposing agents you posted");
  expect(open).toContain('Its button reads "Criar o time".');
  expect(open).toContain("don't say it still waits unless you know");
  // A personal workspace's card says "Create the agents".
  expect(ownCardNote(team, { locale: "en", personal: true })).toContain('"Create the agents"');
  // Used, declined, connected or expired: no button to send anyone to.
  for (const card of [
    { ...team.actionCard, state: "created" },
    { ...team.actionCard, expiresAt: "2020-01-01T00:00:00Z" },
    { kind: "connect_app", connectedAt: "2026-12-10T10:00:00Z", params: {} },
    { kind: "autonomy_proposal", state: "never" },
  ])
    expect(ownCardNote({ actionCard: card }, { locale: "en" })).toContain(
      "It is settled now: don't send anyone to it.",
    );
  // A card whose buttons aren't listed: what to do, never a guessed label.
  const unknown = ownCardNote({ actionCard: { kind: "approvals" } }, { locale: "en" });
  expect(unknown).toContain("say what to do there without naming a button");
  expect(unknown).not.toContain("Its button reads");
  expect(ownCardNote({ actionCard: { kind: "something_new" } }, { locale: "en" })).toContain("a card you posted");
  expect(ownCardNote({}, { locale: "en" })).toBe("");
  expect(ownCardNote(null, { locale: "en" })).toBe("");
});

test("the history tells the agent which of its messages was a card, on the people's side", () => {
  const names = new Map([["u1", "Ana"]]);
  const turns = toTurns(
    [
      msg({ id: "m1", authorUserId: "u1", body: "conecta o Linear" }),
      msg({
        id: "m2",
        authorAgentId: "me",
        body: "Connect Linear: to read your issues",
        meta: { actionCard: { kind: "connect_app", params: { connector: "linear" } } },
      }),
      msg({ id: "m3", authorUserId: "u1", body: "não acho o botão" }),
    ],
    "me",
    names,
    "m3",
    { locale: "pt-BR" },
  );
  expect(turns[1]).toEqual({ role: "assistant", content: "Connect Linear: to read your issues" });
  expect(String(turns[2]?.content)).toContain(
    'a card to connect an app you posted, not words you said. Its button reads "Conectar".',
  );
  // A plain reply of its own gets no such note.
  const plain = toTurns(
    [msg({ id: "a", authorUserId: "u1", body: "oi" }), msg({ id: "b", authorAgentId: "me", body: "oi!" })],
    "me",
    names,
  );
  expect(JSON.stringify(plain)).not.toContain("you posted");
});

test("the rule against guessed buttons", () => {
  expect(NAMED_BUTTONS_LINE).toContain("never one you guess");
  expect(NAMED_BUTTONS_LINE).toContain("never translate a label yourself");
});

test("where to get a connector names screens and buttons the app has, never a label it doesn't", () => {
  const labels = appLabels();
  // Each "A › B › C" way through the screens: from the last " in " before it to where the sentence goes on.
  const crumbs = (text: string) =>
    [...text.matchAll(/([^.›]+)((?: › [^.›]+?)+)(?= and clicks| on its|\.(?:\s|$))/g)].flatMap((m) => [
      (m[1] ?? "").split(" in ").at(-1)?.trim() ?? "",
      ...(m[2] ?? "")
        .split(" › ")
        .map((s) => s.trim())
        .filter(Boolean),
    ]);
  const texts = [
    HOW_TO_GET.not_connected("Linear"),
    HOW_TO_GET.not_given("Linear"),
    HOW_TO_GET.soon("Linear"),
    HOW_TO_GET.needs_reconnect("Linear"),
    turnOnAdvice("Meta Ads") ?? "",
  ];
  for (const text of texts) {
    // Only English: the person's own words come from their notes (`uiGlossLine`), never a second language here.
    expect(text).not.toMatch(/in Portuguese|Configurações/);
    for (const crumb of crumbs(text).filter((c) => !["Linear", "Composio", "Meta Ads"].includes(c)))
      expect(labels.has(crumb), `"${crumb}" in: ${text}`).toBe(true);
  }
  expect(HOW_TO_GET.soon("Linear")).toContain("Settings › Apps and connectors › Connect by address");
});

/** Labels outside the app: the browser extension's own panel, and what a phone's system asks. */
function outsideLabels(): Set<string> {
  const path = join(import.meta.dir, "../../../apps/extension/public/_locales/en/messages.json");
  const messages = JSON.parse(readFileSync(path, "utf8")) as Record<string, { message: string }>;
  return new Set([
    ...Object.values(messages).map((m) => m.message),
    "Allow",
    "Trust",
    "Always allow from this computer",
  ]);
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith(".ts") ? [path] : [];
  });
}

test("what agents read never tells anyone to press a label the app doesn't show", () => {
  const labels = appLabels();
  const outside = outsideLabels();
  // "click "Share this tab"", "clicks 'Criar o time'", "press «Go»": a quoted label after a verb of pressing.
  const pressed =
    /\b(?:click|clicks|clicking|tap|taps|tapping|press|presses|pressing)\s+(?:on\s+)?(?:the\s+)?\\?["'«“‘]([^"'»”’\\]{2,40})\\?["'»”’]/g;
  const wrong: string[] = [];
  for (const file of sourceFiles(join(import.meta.dir, "../src"))) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => {
      // Comments speak to the code's readers, in whatever words; only text in the code reaches an agent.
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      for (const m of line.matchAll(pressed)) {
        const label = m[1] ?? "";
        if (!labels.has(label) && !outside.has(label)) wrong.push(`${file.split("/src/")[1]}:${i + 1} "${label}"`);
      }
    });
  }
  expect(wrong).toEqual([]);
});
