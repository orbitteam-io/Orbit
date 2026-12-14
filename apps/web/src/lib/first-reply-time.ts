import { sessionStore } from "./storage";

// One browser tab, one account and one workspace. Only times, never prompts or message content.
// Start on the first authenticated onboarding screen, including time before the workspace exists.
const MAX_MS = 60 * 60_000;
const draftKey = (user: string) => `orbit.first.pending.${user}`;
export const firstReplyKey = (user: string, org: string) => `orbit.first.reply.${user}.${org}`;
function valid(raw: string | null, now: number) {
  const value = Number(raw);
  return value > 0 && value <= now && now - value < MAX_MS ? value : null;
}
export function beginFirstRun(user: string, org: string | null, now = Date.now()) {
  const draft = draftKey(user);
  const before = valid(sessionStore.get(draft), now);
  if (!org) {
    if (!before) sessionStore.set(draft, String(now));
    return;
  }
  const key = firstReplyKey(user, org);
  const old = sessionStore.get(key);
  if (!old?.startsWith("{") && !valid(old, now)) sessionStore.set(key, String(before ?? now));
  sessionStore.remove(draft);
}
export function startedFirstRun(user: string, org: string, now = Date.now()) {
  return valid(sessionStore.get(firstReplyKey(user, org)), now);
}
export function markFirstReply(user: string, org: string, now = Date.now()) {
  const start = startedFirstRun(user, org, now);
  if (!start) return;
  const elapsedMs = now - start;
  sessionStore.set(firstReplyKey(user, org), JSON.stringify({ elapsedMs, under60s: elapsedMs < 60000 }));
}
