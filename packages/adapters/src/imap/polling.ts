/** Where the next poll of a folder starts. */

export interface PollPlan {
  /** null: nothing to fetch now; keep `state`. */
  fetchFrom: number | null;
  state: { lastUid: number; uidValidity: number };
}

/**
 * From the UID after the last one seen. A first poll, or one after the folder was recreated (its UIDVALIDITY
 * changed), starts from now and fetches nothing.
 */
export function planPoll(
  state: { lastUid: number; uidValidity: number } | null,
  mailbox: { uidValidity: number; uidNext: number },
): PollPlan {
  if (!state || state.uidValidity !== mailbox.uidValidity) {
    const lastUid = Math.max(0, mailbox.uidNext - 1);
    return { fetchFrom: null, state: { lastUid, uidValidity: mailbox.uidValidity } };
  }
  const nothingNew = mailbox.uidNext > 0 && mailbox.uidNext - 1 <= state.lastUid;
  return { fetchFrom: nothingNew ? null : state.lastUid + 1, state };
}
