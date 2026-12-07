/**
 * Phone pushes (ADR 0035, ADR 0178). The pieces live in `./push/*`: the shapes every sender shares
 * (`kinds.ts`), the sender that splits a batch by platform (`phones.ts`) and the fake for tests (`fake.ts`).
 * Apple's and Google's senders are `./push-apns` and `./push-fcm`; the relay is `./push-relay`.
 */
export { createFakePushSender } from "./push/fake";
export {
  type LiveActivityMessage,
  PushError,
  type PushMessage,
  type PushPlatform,
  type PushResult,
  type PushSender,
} from "./push/kinds";
export { createPhonePushSender } from "./push/phones";
