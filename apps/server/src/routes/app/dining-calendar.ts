import { and, type Executor, eq, schema } from "@cyryx-orbit/db";
import { ConflictError, can, ForbiddenError, getMembership, NotFoundError } from "@cyryx-orbit/engine";
import type { DiningLedger } from "./dining-engine";

const { calendarEvents: events, calendarAttendees: attendees } = schema;
type Choice = {
  id: string;
  version: number;
  click: "ADD_PRIVATE_TEST_EVENT" | "UPDATE_PRIVATE_TEST_EVENT" | "REMOVE_PRIVATE_TEST_EVENT";
};
function changed(): never {
  throw new ConflictError("Your calendar event changed. Review it in Calendar.", "dining.calendar_changed");
}

/** The simulator never invites anyone or triggers a mail connector. The user opts into one
 * private test event per verified booking. A calendar failure leaves the receipt untouched.
 * Each later edit or removal is a separate explicit action on the verified revision. */
export async function syncTestEvent(
  tx: Executor,
  ledger: DiningLedger,
  scope: { orgId: string; userId: string },
  choice: Choice,
) {
  const { orgId, userId } = scope;
  if (!can(await getMembership(tx, userId, orgId), "post")) throw new ForbiddenError();
  const item = [...ledger.history].reverse().find((row) => row.receipt.id === choice.id)?.receipt;
  if (!item) throw new NotFoundError();
  if (ledger.pending || (ledger.review && ledger.review.expiresAt > Date.now()) || item.version !== choice.version)
    throw new ConflictError("Verify the current receipt first", "dining.stale");
  ledger.calendar ??= {};
  const links = ledger.calendar;
  const link = links[item.id];
  const cancelled = item.state === "cancelled";
  if (link?.version === item.version) return false;
  if (cancelled && !link) throw new NotFoundError();
  const expected = cancelled
    ? "REMOVE_PRIVATE_TEST_EVENT"
    : link
      ? "UPDATE_PRIVATE_TEST_EVENT"
      : "ADD_PRIVATE_TEST_EVENT";
  if (choice.click !== expected) throw new ConflictError("Review this calendar action again", "dining.stale");
  const entry = {
    title: `[Orbit simulation] ${item.offer.name}`,
    description: "Fictional test event. No reservation was made. / Evento fictício. Nenhuma reserva foi feita.",
    timezone: item.offer.zone,
    startAt: new Date(item.offer.at),
    endAt: new Date(item.offer.at + 90 * 60_000),
    updatedAt: new Date(),
  };
  if (!link) {
    const [created] = await tx
      .insert(events)
      .values({ orgId, ...entry, createdByType: "person", createdById: userId })
      .returning();
    if (!created) changed();
    await tx.insert(attendees).values({
      orgId,
      eventId: created.id,
      attendeeType: "person",
      attendeeId: userId,
      status: "accepted",
      respondedAt: new Date(),
    });
    links[item.id] = { eventId: created.id, version: item.version, stamp: created.updatedAt.toISOString() };
  } else {
    const target = and(
      eq(events.orgId, orgId),
      eq(events.id, link.eventId),
      eq(events.createdById, userId),
      eq(events.createdByType, "person"),
    );
    const [event] = await tx.select().from(events).where(target).for("update");
    if (
      !event ||
      event.deletedAt ||
      event.updatedAt.toISOString() !== link.stamp ||
      event.channelId ||
      event.issueId ||
      event.rule ||
      event.recurrence !== "none"
    )
      changed();
    const audience = await tx.select().from(attendees).where(eq(attendees.eventId, link.eventId)).for("update");
    if (audience.length !== 1 || audience[0]?.attendeeType !== "person" || audience[0]?.attendeeId !== userId)
      changed();
    const [updated] = await tx
      .update(events)
      .set(cancelled ? { deletedAt: new Date(), updatedAt: new Date() } : entry)
      .where(target)
      .returning();
    if (!updated) changed();
    links[item.id] = { eventId: link.eventId, version: item.version, stamp: updated.updatedAt.toISOString() };
  }
  return true;
}
