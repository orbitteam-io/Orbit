import { describe, expect, test } from "bun:test";
import { parseFirebaseServiceAccount } from "../src/pem";
import { boot, freshVapid, logged, MASK, refuses } from "./support";

describe("browser push", () => {
  test("on unless switched off", () => {
    expect(boot().WEB_PUSH).toBe("on");
    expect(boot({ WEB_PUSH: "off" }).WEB_PUSH).toBe("off");
  });

  test("a VAPID pair is both halves of one key or nothing", () => {
    const pair = freshVapid();
    expect(boot(pair).WEB_PUSH_VAPID_PUBLIC_KEY).toBe(pair.WEB_PUSH_VAPID_PUBLIC_KEY);
    refuses({ WEB_PUSH_VAPID_PUBLIC_KEY: pair.WEB_PUSH_VAPID_PUBLIC_KEY }, /go together/);
    // A public half from another key would have every push refused by the browsers' services.
    refuses({ ...pair, WEB_PUSH_VAPID_PUBLIC_KEY: freshVapid().WEB_PUSH_VAPID_PUBLIC_KEY }, /public half/);
  });
});

describe("phone push", () => {
  test("sent directly by default; the relay is opt-in and https only", () => {
    const c = boot();
    expect([c.PUSH_SENDER, c.PUSH_RELAY_URL, c.PUSH_RELAY_SERVE]).toEqual([
      "direct",
      "https://app.orbitteam.io/api/push-relay/v1",
      "off",
    ]);
    expect(boot({ PUSH_SENDER: "off", PUSH_RELAY_SERVE: "on" })).toMatchObject({
      PUSH_SENDER: "off",
      PUSH_RELAY_SERVE: "on",
    });
    refuses({ PUSH_SENDER: "expo" }, "PUSH_SENDER");
    refuses({ PUSH_RELAY_URL: "http://relay.example/v1" }, "PUSH_RELAY_URL");
  });
});

describe("Apple push key", () => {
  // Invented, and assembled here so the secret scanner finds no key in the file.
  const armor = (label: string, body: string) => `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----\n`;
  const P8 = armor("PRIVATE KEY", "MIGHAgEAMBMGByqGSM49AgEGCCqGSM49");

  test("read from PEM or base64 with its ids; masked; Orbit's apps by default", () => {
    const set = { APNS_KEY: P8, APNS_KEY_ID: "ABC123DEFG", APNS_TEAM_ID: "XYZ987WVUT" };
    const c = boot(set);
    expect([c.APNS_KEY, c.APNS_KEY_ID, c.APNS_TEAM_ID]).toEqual([P8.trim(), "ABC123DEFG", "XYZ987WVUT"]);
    expect(c.APNS_APP_IDS).toEqual([
      "com.cyryxlabs.orbit.app",
      "com.cyryxlabs.orbit.app.preview",
      "com.cyryxlabs.orbit.app.development",
    ]);
    expect(logged(set, "APNS_KEY")).toBe(MASK);
    expect(boot({ APNS_KEY: Buffer.from(P8).toString("base64") }).APNS_KEY).toBe(P8.trim());
    expect(boot({ APNS_APP_IDS: " com.example.app , com.example.app.beta " }).APNS_APP_IDS).toEqual([
      "com.example.app",
      "com.example.app.beta",
    ]);
    expect(boot().APNS_KEY).toBeUndefined();
  });

  test.each([
    [{ APNS_KEY: "not-a-key" }, "APNS_KEY"],
    [{ APNS_KEY: armor("EC PRIVATE KEY", "MHcCAQEEIA==") }, ".p8"],
    [{ APNS_KEY_ID: "short" }, "APNS_KEY_ID"],
    [{ APNS_TEAM_ID: "lowercase1" }, "APNS_TEAM_ID"],
    [{ APNS_APP_IDS: "com.cyryxlabs.orbit.app,not a bundle id" }, "APNS_APP_IDS"],
    [{ APNS_APP_IDS: " , " }, "APNS_APP_IDS"],
  ])("refused: %o names %s", (extra, named) => refuses(extra, named));
});

describe("Firebase service account", () => {
  const KEY = "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----\n";
  const EMAIL = "firebase-adminsdk@acme-push.iam.gserviceaccount.com";
  const TOKEN_URI = "https://oauth2.googleapis.com/token";
  const FILE = JSON.stringify({
    type: "service_account",
    project_id: "acme-push",
    private_key_id: "abc123",
    private_key: KEY,
    client_email: EMAIL,
    token_uri: TOKEN_URI,
  });
  const READ = { projectId: "acme-push", clientEmail: EMAIL, privateKey: KEY, tokenUri: TOKEN_URI };

  test("the file's JSON or its base64 reads the same; masked in the log; unset by default", () => {
    expect(parseFirebaseServiceAccount(FILE)).toEqual(READ);
    expect(parseFirebaseServiceAccount(Buffer.from(FILE).toString("base64"))).toEqual(READ);
    expect(boot({ FIREBASE_SERVICE_ACCOUNT: FILE }).FIREBASE_SERVICE_ACCOUNT).toEqual(READ);
    expect(logged({ FIREBASE_SERVICE_ACCOUNT: FILE }, "FIREBASE_SERVICE_ACCOUNT")).toBe(MASK);
    expect(boot().FIREBASE_SERVICE_ACCOUNT).toBeUndefined();
  });

  test("other files are refused, and the refusal never quotes the key", () => {
    expect(() => parseFirebaseServiceAccount("not-json")).toThrow("service account's JSON key");
    expect(() => parseFirebaseServiceAccount(JSON.stringify({ type: "authorized_user", private_key: KEY }))).toThrow(
      '"type": "service_account"',
    );
    const noEmail = JSON.stringify({ type: "service_account", project_id: "p", private_key: KEY });
    expect(() => parseFirebaseServiceAccount(noEmail)).toThrow("client_email");
    let message = "";
    try {
      boot({ FIREBASE_SERVICE_ACCOUNT: noEmail });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("FIREBASE_SERVICE_ACCOUNT");
    expect(message).not.toContain("MIIEvQ");
  });
});
