/** Local transport for the standalone demo only. No credentials, storage or network. */

import {
  beginDining,
  type DiningLedger,
  emptyLedger,
  holdDining,
  releaseDining,
  searchDining,
  verifyDining,
  visibleDining,
} from "../apps/server/src/routes/app/dining-engine";
import { emptySandbox, sandboxProvider } from "../apps/server/src/routes/app/dining-provider";
import type { DiningQuery } from "../packages/client/src/lib/dining";
import { randomUUID } from "./dining-offline-crypto";

const fresh = () => ({ pool: emptySandbox(), guests: { A: emptyLedger(), B: emptyLedger() } });
let demo = fresh();
export type Guest = keyof typeof demo.guests;
const notify = () => window.dispatchEvent(new CustomEvent("orbit-dining-update"));
export function reset() {
  demo = fresh();
  notify();
}
const scheduled = (ledger: DiningLedger) =>
  ledger.history.flatMap(({ receipt }) => {
    const appointment = ledger.calendar?.[receipt.id];
    return appointment?.version === receipt.version && receipt.state === "confirmed" ? [receipt] : [];
  });
export const agenda = (guest: Guest) => structuredClone(scheduled(demo.guests[guest]));
function localAppointment(ledger: DiningLedger, choice: { id: string; version: number; click: string }) {
  const item = visibleDining(ledger, true).receipts.find((r) => r.id === choice.id);
  const previous = ledger.calendar?.[choice.id];
  if (!item || item.version !== choice.version || ledger.pending || ledger.review)
    throw new Error("Recarregue o comprovante.");
  if (previous?.version === item.version) return;
  const expected =
    item.state === "cancelled"
      ? "REMOVE_PRIVATE_TEST_EVENT"
      : previous
        ? "UPDATE_PRIVATE_TEST_EVENT"
        : "ADD_PRIVATE_TEST_EVENT";
  if (choice.click !== expected || (!previous && item.state === "cancelled")) throw new Error("Revise a agenda local.");
  ledger.calendar ??= {};
  ledger.calendar[choice.id] = {
    version: item.version,
    stamp: new Date().toISOString(),
    eventId: previous?.eventId ?? randomUUID(),
  };
}
type Approval = Parameters<typeof beginDining>[2];
type Hold = Parameters<typeof holdDining>[2];
type Appointment = Parameters<typeof localAppointment>[1];
export async function pilotRequest<T>(id: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  if (id !== "A" && id !== "B") throw new Error("Sessão local inválida");
  const tx = structuredClone(demo);
  const ledger = tx.guests[id];
  const scope = { orgId: "offline", userId: id };
  const adapter = sandboxProvider(tx.pool, scope, true);
  const now = Date.now();
  let response: unknown;
  switch (path) {
    case "dining/search": {
      const query = body as DiningQuery;
      if (!Number.isInteger(query.party) || query.party < 1 || query.party > 12) throw new Error("Grupo inválido");
      const meetings = scheduled(ledger);
      const busy = query.checkCalendar
        ? (at: number) => meetings.some((r) => Math.abs(r.offer.at - at) < 90 * 60_000)
        : undefined;
      response = searchDining(ledger, query, now, busy, adapter);
      break;
    }
    case "dining/holds":
      holdDining(ledger, scope, body as Hold, now, adapter);
      break;
    case "dining/release":
      releaseDining(ledger, (body as { actionId: string }).actionId, adapter);
      break;
    case "dining/bookings": {
      if (body) {
        const approval = body as Approval;
        const result = beginDining(ledger, scope, approval, now, adapter);
        if (result.verify) verifyDining(ledger, approval.actionId, now, adapter);
      }
      break;
    }
    case "dining/verify":
      verifyDining(ledger, (body as { actionId: string }).actionId, now, adapter);
      break;
    case "dining/calendar":
      localAppointment(ledger, body as Appointment);
      break;
    default:
      throw new Error("Função indisponível na simulação offline");
  }
  signal?.throwIfAborted();
  demo = tx;
  if (body) notify();
  return structuredClone(response ?? visibleDining(ledger, true, now)) as T;
}
