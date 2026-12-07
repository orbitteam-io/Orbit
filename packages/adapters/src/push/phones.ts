import type { PushMessage, PushPlatform, PushResult, PushSender } from "./kinds";
import { skipped } from "./shared";

/** Whether a sender's failure may work later: a `PushError` says so; anything else (the network, a store) may. */
const mayRetry = (error: unknown) => (error as { retryable?: unknown } | null)?.retryable !== false;

const PLATFORMS: readonly PushPlatform[] = ["android", "ios"];

/**
 * The phone sender the server uses: each message goes to its platform's sender, in one `send` per
 * platform (both at once), and the results come back in the messages' order. A platform with no sender
 * answers its messages as `skipped`: neither sent, failed nor unregistered, so the device stays for when the
 * server sends there.
 *
 * One sender failing as a whole (a `PushError`) never keeps the other platform's phones from their push. When
 * no phone took it, that error is thrown (a retryable one first) as a single sender's would be, so the outbox
 * decides; when some did, the failed platform's phones answer it as their own failure instead, since a retry
 * would push the others twice.
 */
export function createPhonePushSender(senders: { android?: PushSender | null; ios?: PushSender | null }): PushSender {
  const senderFor = (platform: PushPlatform) => senders[platform] ?? null;
  const tokenAt = (messages: PushMessage[], index: number) => messages[index]?.to ?? "";
  return {
    id: "phones",
    // Live Activities are the iPhone's own (ADR 0210): its sender's, or none sent.
    async sendLiveActivity(messages) {
      const ios = senderFor("ios");
      if (ios?.sendLiveActivity) return ios.sendLiveActivity(messages);
      return messages.map((message) => skipped(message.to, "this server sends no Live Activity push"));
    },
    async send(messages) {
      const results = new Array<PushResult>(messages.length);
      const failures: { indexes: number[]; error: unknown }[] = [];

      async function sendPlatform(platform: PushPlatform) {
        const indexes: number[] = [];
        messages.forEach((message, index) => {
          if (message.platform === platform) indexes.push(index);
        });
        if (indexes.length === 0) return;
        const sender = senderFor(platform);
        if (sender === null) {
          for (const index of indexes) {
            results[index] = skipped(tokenAt(messages, index), `this server sends no ${platform} push`);
          }
          return;
        }
        try {
          const answers = await sender.send(indexes.map((index) => messages[index] as PushMessage));
          indexes.forEach((index, n) => {
            results[index] = answers[n] ?? {
              token: tokenAt(messages, index),
              ok: false,
              unregistered: false,
              error: "no result",
            };
          });
        } catch (error) {
          failures.push({ indexes, error });
        }
      }

      await Promise.all(PLATFORMS.map(sendPlatform));
      const reported = failures.find((failure) => mayRetry(failure.error)) ?? failures[0];
      const anyTaken = results.some((result) => result?.ok);
      if (reported && !anyTaken) throw reported.error;
      for (const { indexes, error } of failures) {
        const retryable = mayRetry(error);
        const text = error instanceof Error ? error.message : String(error);
        for (const index of indexes) {
          results[index] = { token: tokenAt(messages, index), ok: false, unregistered: false, retryable, error: text };
        }
      }
      return results;
    },
  };
}
