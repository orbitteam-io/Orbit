/** Mail server failures as the adapter reports them, never carrying the password. */

import { MailAuthError, MailError, type MailTestError } from "../mail";

/** What IMAP and SMTP clients put on their errors. */
interface ServerFailure {
  code?: string;
  message?: string;
  authenticationFailed?: boolean;
  tlsFailed?: boolean;
  serverResponseCode?: string;
  responseCode?: number;
  command?: string;
}

/** Codes of failures worth trying again: timeouts, throttling, dropped or refused connections. */
const TRANSIENT_CODES = new Set([
  "ETIMEOUT",
  "ETIMEDOUT",
  "CONNECT_TIMEOUT",
  "GREETING_TIMEOUT",
  "UPGRADE_TIMEOUT",
  "ETHROTTLE",
  "NoConnection",
  "EConnectionClosed",
  "ClosedAfterConnectText",
  "ECONNRESET",
  "ECONNREFUSED",
  "EPIPE",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ECONNECTION",
  "ESOCKET",
  "LockTimeout",
]);

/** Codes of certificate and TLS failures. */
const TLS_CODES = new Set([
  "CERT_HAS_EXPIRED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "ERR_SSL_WRONG_VERSION_NUMBER",
  "ClosedAfterConnectTLS",
  "ETLS",
]);

/** Codes of a host that can't be found or reached. */
const UNREACHABLE_CODES = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "EDNS"]);

/** Server response codes that mean a moment of trouble on its side. */
const TRANSIENT_RESPONSES = new Set(["UNAVAILABLE", "INUSE", "LIMIT", "SERVERBUG"]);

const failureOf = (error: unknown): ServerFailure =>
  typeof error === "object" && error !== null ? (error as ServerFailure) : { message: String(error) };

const TIMED_OUT = /timed? ?out/i;

export function isAuthError(error: unknown): boolean {
  const failure = failureOf(error);
  if (failure.authenticationFailed || failure.code === "EAUTH") return true;
  const response = failure.serverResponseCode?.toUpperCase();
  if (response === "AUTHENTICATIONFAILED" || response === "AUTHORIZATIONFAILED") return true;
  // SMTP: authentication failed (535) or a stronger mechanism is required (534).
  return failure.responseCode === 535 || failure.responseCode === 534;
}

export function isTlsError(error: unknown): boolean {
  const failure = failureOf(error);
  if (failure.tlsFailed || (failure.code !== undefined && TLS_CODES.has(failure.code))) return true;
  return /certificate|self[- ]signed|\bssl\b|\btls\b/i.test(failure.message ?? "");
}

function worthRetrying(error: unknown): boolean {
  const failure = failureOf(error);
  if (failure.code !== undefined && TRANSIENT_CODES.has(failure.code)) return true;
  if (TRANSIENT_RESPONSES.has(failure.serverResponseCode?.toUpperCase() ?? "")) return true;
  const { responseCode } = failure;
  // SMTP 4xx replies are temporary by definition.
  if (typeof responseCode === "number" && responseCode >= 400 && responseCode < 500) return true;
  return /timed? ?out|throttl|too many|try again/i.test(failure.message ?? "");
}

/** `message` without the password, nor its base64 form as AUTH PLAIN sends it. */
export function redact(message: string, secret?: string): string {
  if (!secret) return message;
  const forms = [secret];
  const base64 = Buffer.from(secret).toString("base64");
  if (base64.length >= 4) forms.push(base64);
  return forms.reduce((text, form) => text.split(form).join("***"), message);
}

/** Any failure as a login refusal or a mail error that says whether to try again. */
export function toMailError(error: unknown, secret?: string): MailAuthError | MailError {
  if (error instanceof MailAuthError || error instanceof MailError) return error;
  if (isAuthError(error)) return new MailAuthError("The mail server refused the login");
  const failure = failureOf(error);
  const detail = redact(String(failure.message ?? "unknown error"), secret).slice(0, 300);
  const code = failure.code ? `${failure.code}: ` : "";
  return new MailError(`Mail server error: ${code}${detail}`, worthRetrying(error));
}

/** Why a connection test failed, in the words the person is shown. */
export function classifyTestError(error: unknown, stage: "imap" | "smtp"): MailTestError {
  if (isAuthError(error)) return "auth";
  if (isTlsError(error)) return "tls";
  const failure = failureOf(error);
  const { code } = failure;
  const knownUnreachable = code ? TRANSIENT_CODES.has(code) || UNREACHABLE_CODES.has(code) : false;
  if (knownUnreachable || TIMED_OUT.test(failure.message ?? "")) {
    return stage === "imap" ? "imap_unreachable" : "smtp_unreachable";
  }
  return "unknown";
}
