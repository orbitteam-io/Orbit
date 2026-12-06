import { configFacts, redactConfig } from "./load/facts";
import { CROSS_RULES, referralsLinkSecret } from "./load/rules";
import { type Config, configSchema, envVars } from "./schema";

export { composioAuthConfigs, connectorOAuthApps, githubAppConfig, mcpCallerIdentity } from "./connectors";
export { type Config, type EnvVarDefinition, type EnvVarName, envVars } from "./schema";
export { configFacts, redactConfig, referralsLinkSecret };

/** Every problem found in the environment, listed together. */
export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid configuration:\n${issues.map((issue) => `  - ${issue}`).join("\n")}`);
    this.name = "ConfigError";
  }
}

/** Orbit's own hosts, whose legal pages and sender address are Orbit's. */
const ORBIT_HOSTS = ["app.orbitteam.io", "orbitteam.io", "www.orbitteam.io"];

/**
 * The configuration, read from environment variables and checked. A `ConfigError` lists every variable's problem at
 * once, so whoever runs the server fixes `.env` in one pass; rules between variables report one at a time.
 */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // `FOO=` in a .env file means unset, so the variable falls back to its default.
  const raw: Record<string, string | undefined> = {};
  for (const name of Object.keys(envVars)) raw[name] = env[name] === "" ? undefined : env[name];
  const parsed = configSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ConfigError(
      parsed.error.issues.map(({ path, message }) => {
        const name = String(path[0]);
        return raw[name] === undefined ? `${name} is required` : `${name}: ${message}`;
      }),
    );
  }
  const config = parsed.data;
  for (const rule of CROSS_RULES) {
    const problem = rule(config);
    if (problem) throw new ConfigError([problem]);
  }
  const site = new URL(config.PUBLIC_URL);
  if (ORBIT_HOSTS.includes(site.hostname)) {
    config.TERMS_URL ??= `${site.origin}/terms`;
    config.PRIVACY_URL ??= `${site.origin}/privacy`;
    config.EMAIL_FROM ??= "Orbit <ping@orbitteam.io>";
  }
  return config;
}

/** A config for tests: a fixed secret and no real database, so `bun test` needs no `.env`. Never outside tests. */
export function testConfig(overrides: Record<string, string> = {}): Config {
  return loadConfig({
    NODE_ENV: "test",
    DATABASE_URL: "postgres://unused/test",
    ORBIT_SECRET: "test-secret-".padEnd(48, "x"),
    PUBLIC_URL: "http://localhost:3000",
    ...overrides,
  });
}
