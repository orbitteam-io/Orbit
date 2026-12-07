import type { LiveActivityMessage, PushMessage, PushResult, PushSender } from "./kinds";

/**
 * Test sender: records every message, never sends. Tokens in `unregistered`
 * come back unregistered at once; tokens in `failing` as a failure that can be
 * retried (as FCM's and APNs' 429 and 5xx). Live Activity pushes (ADR 0210) are
 * recorded in `liveActivities`, under the same rules.
 */
export function createFakePushSender(options: { unregistered?: Iterable<string>; failing?: Iterable<string> } = {}) {
  const sent: PushMessage[] = [];
  const liveActivities: LiveActivityMessage[] = [];
  const unregistered = new Set(options.unregistered ?? []);
  const failing = new Set(options.failing ?? []);
  /** The answer a token gets; one taken is recorded in `log`. */
  function answer<M extends { to: string }>(message: M, log: M[]): PushResult {
    const token = message.to;
    if (unregistered.has(token)) return { token, ok: false, unregistered: true, error: "DeviceNotRegistered" };
    if (failing.has(token)) return { token, ok: false, unregistered: false, retryable: true, error: "unavailable" };
    log.push(message);
    return { token, ok: true, unregistered: false };
  }
  const sender: PushSender & {
    sent: PushMessage[];
    liveActivities: LiveActivityMessage[];
    unregistered: Set<string>;
    failing: Set<string>;
  } = {
    id: "fake",
    sent,
    liveActivities,
    unregistered,
    failing,
    async send(messages) {
      return messages.map((message) => answer(message, sent));
    },
    async sendLiveActivity(messages) {
      return messages.map((message) => answer(message, liveActivities));
    },
  };
  return sender;
}
