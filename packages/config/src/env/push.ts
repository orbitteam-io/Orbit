import { z } from "zod";
import { parseFirebaseServiceAccount, parsePemKey } from "../pem";
import { parsedBy } from "./kinds";

/* Pushes to the phone apps (directly or through the push relay) and to browsers. */

/** A switch written as a yes or no that the server keeps as the word `on` or `off`. */
const onOff = (whenUnset: "on" | "off") =>
  z
    .stringbool()
    .transform((on) => (on ? "on" : "off") as "on" | "off")
    .default(whenUnset);

/** An APNs auth key: a PEM key, and the PKCS #8 kind a .p8 file holds. */
function apnsKey(raw: string): string {
  const pem = parsePemKey(raw);
  if (!pem.includes("BEGIN PRIVATE KEY")) throw new Error("must be the .p8 key (-----BEGIN PRIVATE KEY-----)");
  return pem;
}

const appleTenCharacters = (message: string) =>
  z
    .string()
    .regex(/^[A-Z0-9]{10}$/, message)
    .optional();

/** A bundle id: a letter first, then dot-separated parts, two to eleven of them, 155 characters at most. */
const isBundleId = (id: string) => /^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+){1,10}$/.test(id) && id.length <= 155;

export const pushVars = {
  FIREBASE_SERVICE_ACCOUNT: {
    schema: parsedBy(parseFirebaseServiceAccount),
    description:
      "For Android pushes sent straight to Firebase Cloud Messaging: the JSON key of a service account in the Firebase project the Android app is built with (Firebase console › Project settings › Service accounts), as the file's contents or the file in base64. Only for a server sending with its own Firebase project (`PUSH_SENDER`) or running the push relay (`PUSH_RELAY_SERVE`); the store app is reached through the relay.",
    section: "Push",
    secret: true,
  },
  APNS_KEY: {
    schema: parsedBy(apnsKey),
    description:
      "For iPhone pushes sent straight to Apple (APNs): an APNs auth key (the .p8 file from Apple Developer › Keys, with the Apple Push Notifications service enabled) as PEM, as PEM with `\\n` for line breaks, or the file in base64, together with `APNS_KEY_ID` and `APNS_TEAM_ID`. Only for a server sending to an iPhone app signed by its own Apple team (`PUSH_SENDER`) or running the push relay (`PUSH_RELAY_SERVE`); the App Store app is reached through the relay.",
    section: "Push",
    secret: true,
  },
  APNS_KEY_ID: {
    schema: appleTenCharacters("must be the 10-character id of the APNs key"),
    description: "The 10-character id of `APNS_KEY`, shown next to the key in the Apple Developer account.",
    section: "Push",
    example: "ABC123DEFG",
  },
  APNS_TEAM_ID: {
    schema: appleTenCharacters("must be the 10-character Apple team id"),
    description: "The 10-character Apple Developer team that owns `APNS_KEY` and the iPhone app.",
    section: "Push",
    example: "XYZ987WVUT",
  },
  APNS_APP_IDS: {
    schema: z
      .string()
      .default("com.cyryxlabs.orbit.app,com.cyryxlabs.orbit.app.preview,com.cyryxlabs.orbit.app.development")
      .transform((value, ctx) => {
        const ids = value
          .split(",")
          .map((id) => id.trim())
          .filter(Boolean);
        const bad = ids.find((id) => !isBundleId(id));
        if (ids.length > 0 && bad === undefined) return ids;
        ctx.addIssue({ code: "custom", message: `must be bundle ids separated by commas${bad ? ` (${bad})` : ""}` });
        return z.NEVER;
      }),
    description:
      "The iPhone apps (bundle ids, separated by commas) this server pushes to with `APNS_KEY`. Pushes for any other app are refused, because one key signs for all of its team's apps. A phone that doesn't say which app it runs gets the first.",
    section: "Push",
  },
  PUSH_SENDER: {
    schema: z.enum(["auto", "direct", "relay", "off"]).default("direct"),
    description:
      "How pushes reach the phone apps, decided per platform. `auto`: Android straight to Firebase when `FIREBASE_SERVICE_ACCOUNT` is set and iPhones straight to Apple when `APNS_KEY` is, otherwise through the push relay (a server that is itself the relay sends nothing for a platform it has no credentials for). `relay`: through Orbit's push relay (`PUSH_RELAY_URL`), which is how the store apps get this server's pushes; the server registers there on its first push with no account, and each push's text passes through the relay. `direct` (default): straight to Firebase with `FIREBASE_SERVICE_ACCOUNT` and to Apple with `APNS_KEY`, for apps built with your own Firebase project and Apple team. `off`: no phone pushes.",
    section: "Push",
  },
  PUSH_RELAY_URL: {
    schema: z
      .url()
      .refine((u) => u.startsWith("https://"), "must be an https URL")
      .default("https://app.orbitteam.io/api/push-relay/v1"),
    description:
      "The push relay used with `PUSH_SENDER=relay`, or with `auto` for a platform without its own credentials.",
    section: "Push",
  },
  PUSH_RELAY_SERVE: {
    schema: onOff("off"),
    description:
      "Serve the push relay at `/api/push-relay/v1` for other installations' phone pushes, sent with this server's `FIREBASE_SERVICE_ACCOUNT` (Android) and `APNS_KEY` (iPhone). Meant for Orbit's own servers; `on` with neither credential serves nothing.",
    section: "Push",
  },
  WEB_PUSH: {
    schema: onOff("on"),
    description:
      "Browser push notifications (Web Push) for people who turn them on in the web app. Nothing to configure: the server creates its own key pair the first time and stores it in the database. `off` disables them.",
    section: "Push",
  },
  WEB_PUSH_VAPID_PUBLIC_KEY: {
    schema: z
      .string()
      .regex(/^[A-Za-z0-9_-]{86,88}={0,2}$/, "must be a base64url P-256 public key (65 bytes)")
      .optional(),
    description:
      "Fixes the Web Push key pair (the VAPID public key, base64url) in place of the one the server creates, together with `WEB_PUSH_VAPID_PRIVATE_KEY`. Changing it makes every browser subscribe again.",
    section: "Push",
  },
  WEB_PUSH_VAPID_PRIVATE_KEY: {
    schema: z
      .string()
      .regex(/^[A-Za-z0-9_-]{42,44}={0,2}$/, "must be a base64url P-256 private key (32 bytes)")
      .optional(),
    description: "The private half of `WEB_PUSH_VAPID_PUBLIC_KEY`, in base64url.",
    section: "Push",
    secret: true,
  },
} as const;
