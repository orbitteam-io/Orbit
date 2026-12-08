import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { WhatsAppLink } from "@cyryx-orbit/client";
import { whatsAppLine } from "../../src/features/me/surface";
import { translator } from "./fixtures";

const link = (over: Partial<WhatsAppLink> = {}): WhatsAppLink => ({
  id: "w1",
  orgId: "o1",
  orgName: "Acme",
  keyHint: "a1b2",
  display: null,
  profileName: null,
  waitingFirstMessage: false,
  failure: null,
  confirmedAt: "2026-12-07T12:00:00.000Z",
  lastSeenAt: null,
  pinSet: false,
  ...over,
});

test("WhatsApp's row says why it waits, a refused key first, then who wrote", async () => {
  const t = await translator("en");
  expect(whatsAppLine(t, null, "Kepler")).toBeUndefined();
  expect(whatsAppLine(t, link({ waitingFirstMessage: true }), "Kepler")).toBe(
    "Send Kepler a message on WhatsApp to finish",
  );
  expect(whatsAppLine(t, link({ waitingFirstMessage: true, failure: "auth" }), "Kepler")).toBe(
    "WhatsApp stopped accepting the key. Paste a new one.",
  );
  expect(whatsAppLine(t, link({ profileName: "Ana" }), "Kepler")).toBe("Ana");
  expect(whatsAppLine(t, link(), "Kepler")).toBeUndefined();
  const pt = await translator("pt-BR");
  expect(whatsAppLine(pt, link({ failure: "auth" }), "Kepler")).not.toContain("WhatsApp stopped");
});

test("Notificações shows WhatsApp and Instagram beside the chat bridge", () => {
  const page = readFileSync(join(import.meta.dir, "../../src/features/me/PreferencePages.tsx"), "utf8");
  expect(page).toContain("<WhatsAppRow />");
  expect(page).toContain('<SurfaceLinkRow surface="instagram" />');
});
