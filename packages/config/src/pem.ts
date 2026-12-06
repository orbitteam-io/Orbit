/*
 * Keys pasted into environment variables. Hosting panels take one line best, so each accepts the file itself, the
 * file with `\n` written for its line breaks, or the whole file in base64.
 */

/** Real line breaks where a paste wrote them as `\n`. */
const withLineBreaks = (text: string) => text.replaceAll("\\n", "\n");

/** Text that was pasted as base64, decoded and trimmed. */
const fromBase64 = (text: string) => Buffer.from(text, "base64").toString("utf8").trim();

/** A PEM private key: the PEM itself, the PEM with `\n` for line breaks, or base64 of the PEM file. Throws otherwise. */
export function parsePemKey(raw: string): string {
  const pasted = raw.trim();
  const pem = pasted.includes("-----BEGIN") ? pasted : fromBase64(pasted);
  if (!pem.includes("-----BEGIN")) {
    throw new Error("must be a PEM key, a PEM key with \\n for newlines, or base64 of the PEM file");
  }
  return withLineBreaks(pem);
}

/** What the server needs from a Firebase service account key to send Android pushes (ADR 0152). */
export interface FirebaseServiceAccount {
  projectId: string;
  clientEmail: string;
  /** A PKCS #8 PEM. */
  privateKey: string;
  tokenUri: string;
}

const GOOGLE_TOKEN_URI = "https://oauth2.googleapis.com/token";

/** A non-empty text field of a parsed key, else undefined. */
const textField = (fields: Record<string, unknown>, name: string) => {
  const value = fields[name];
  return typeof value === "string" ? value : undefined;
};

/**
 * A Firebase service account key: the JSON file's contents, or the file in base64. Throws when it isn't one, quoting
 * none of it, since it holds a private key.
 */
export function parseFirebaseServiceAccount(raw: string): FirebaseServiceAccount {
  const pasted = raw.trim();
  const json = pasted.startsWith("{") ? pasted : fromBase64(pasted);
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error("must be a service account's JSON key, or base64 of the file");
  }
  const fields: Record<string, unknown> =
    parsed !== null && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  if (fields.type !== "service_account") {
    throw new Error('must be a service account\'s JSON key ("type": "service_account")');
  }
  const projectId = textField(fields, "project_id");
  if (!projectId) throw new Error("the service account has no project_id");
  const clientEmail = textField(fields, "client_email");
  if (!clientEmail?.includes("@")) throw new Error("the service account has no client_email");
  const privateKey = textField(fields, "private_key");
  if (!privateKey?.includes("BEGIN PRIVATE KEY")) throw new Error("the service account has no private_key");
  const tokenUri = textField(fields, "token_uri");
  return {
    projectId,
    clientEmail,
    privateKey: withLineBreaks(privateKey),
    tokenUri: tokenUri?.startsWith("https://") ? tokenUri : GOOGLE_TOKEN_URI,
  };
}
