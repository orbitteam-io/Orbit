import { expect } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { type Config, loadConfig, redactConfig } from "../src/index";

/** The two settings every server needs; every case starts from these. */
export const BASE = {
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
  ORBIT_SECRET: "x".repeat(48),
} as const;

export type Env = Record<string, string>;

/** Loads the base settings with `extra` laid over them. */
export function boot(extra: Env = {}): Config {
  return loadConfig({ ...BASE, ...extra });
}

/** The base settings with `extra` laid over them must be refused with a message matching `why`. */
export function refuses(extra: Env, why: RegExp | string): void {
  expect(() => boot(extra)).toThrow(why);
}

/** What the startup log would print for one setting. */
export function logged(extra: Env, key: keyof Config): unknown {
  return redactConfig(boot(extra))[key];
}

export const MASK = "********";

/** A long value made of one letter, as long tokens and secrets are in these cases. */
export const long = (letter: string, size = 32): string => letter.repeat(size);

/** A fresh VAPID pair in the form the environment takes: the uncompressed public point and the private scalar, base64url. */
export function freshVapid(): { WEB_PUSH_VAPID_PUBLIC_KEY: string; WEB_PUSH_VAPID_PRIVATE_KEY: string } {
  const {
    x = "",
    y = "",
    d = "",
  } = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({
    format: "jwk",
  });
  const point = Buffer.concat([Uint8Array.of(4), Buffer.from(x, "base64url"), Buffer.from(y, "base64url")]);
  return { WEB_PUSH_VAPID_PUBLIC_KEY: point.toString("base64url"), WEB_PUSH_VAPID_PRIVATE_KEY: d };
}
