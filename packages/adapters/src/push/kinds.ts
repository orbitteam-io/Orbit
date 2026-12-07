/** What every phone push sender shares (ADR 0035, ADR 0152, ADR 0178, ADR 0210): messages, results, errors. */

export type PushPlatform = "ios" | "android";

export interface PushMessage {
  /** The phone's token: FCM registration token (Android) or APNs device token (hex, iOS). */
  to: string;
  platform: PushPlatform;
  title: string;
  body: string;
  /** Deep link data for the app (`{ orgId, kind, notificationId, … }`). */
  data: Record<string, unknown>;
  /** `high` wakes the device right away (things waiting for the person). */
  priority?: "default" | "high";
  /** The app's notification category (iOS `aps.category`): the buttons it shows on the lock screen. */
  category?: string;
  /**
   * iOS: the app the token belongs to (its bundle id, the APNs topic) and whether it is a development build,
   * whose tokens are the APNs sandbox's (ADR 0178). No topic: the sender's first app.
   */
  apns?: { topic?: string; sandbox?: boolean };
}

export interface PushResult {
  token: string;
  ok: boolean;
  /** The token no longer reaches a device (app uninstalled, notifications off): delete it. */
  unregistered: boolean;
  /** Not taken now, but may be later (rate limited, the service unavailable): the outbox may try again. */
  retryable?: boolean;
  /**
   * Not sent because this server sends nothing to the phone's platform (`PUSH_SENDER=off`, or `direct` without
   * that platform's credentials): not a failure, and the device stays for when it does.
   */
  skipped?: boolean;
  error?: string;
}

/**
 * A Live Activity push (ADR 0210): an iPhone's activity started, updated or ended by the server, with Apple's
 * `liveactivity` push type. `to` is the activity's own push token (update, end) or the app's push-to-start token
 * (start), hex. Times are Unix seconds, as Apple reads them.
 */
export interface LiveActivityMessage {
  to: string;
  event: "start" | "update" | "end";
  /**
   * What the activity shows: the app's layout (`name`) and its `props`, a JSON string (the shape expo-widgets
   * decodes; fields set straight in the content state are ignored by it).
   */
  contentState: { name: string; props: string };
  /** When this content was made: the phone drops a push older than what it already shows. */
  timestamp: number;
  /** From then on the system dims the content as out of date. */
  staleDate?: number;
  /** With `end`: when the system takes it off the Lock Screen. */
  dismissalDate?: number;
  /** The system's alert (a start: lights the screen and opens the island). */
  alert?: { title: string; body: string };
  /** With `start`: the type of the app's activity attributes, their values, and asking for the activity's own token. */
  attributesType?: string;
  attributes?: Record<string, unknown>;
  inputPushToken?: boolean;
  /** 10: delivered now (a start, an end, a request waiting); 5: when it suits the phone's battery. */
  priority: 5 | 10;
  /** The app the tokens belong to (its bundle id) and whether it is a development build (ADR 0178). */
  apns?: { topic?: string; sandbox?: boolean };
}

export interface PushSender {
  readonly id: string;
  /** One result per message, in order. Throws `PushError` when the whole request failed. */
  send(messages: PushMessage[]): Promise<PushResult[]>;
  /**
   * Live Activity pushes (ADR 0210), iPhones only: one result per message, in order. Absent: this sender pushes
   * none (the server answers them as `skipped`).
   */
  sendLiveActivity?(messages: LiveActivityMessage[]): Promise<PushResult[]>;
}

/** A request failure; `retryable` drives the outbox retry. */
export class PushError extends Error {
  readonly retryable: boolean;
  readonly status?: number;
  constructor(message: string, retryable: boolean, status?: number) {
    super(message);
    this.name = "PushError";
    this.retryable = retryable;
    this.status = status;
  }
}
