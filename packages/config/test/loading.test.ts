import { describe, expect, test } from "bun:test";
import { ConfigError, loadConfig, testConfig } from "../src/index";
import { BASE, boot, refuses } from "./support";

describe("reading the environment", () => {
  test("a server with only the two required settings gets the documented defaults", () => {
    const c = boot();
    expect({
      port: c.PORT,
      migrate: c.RUN_MIGRATIONS_ON_BOOT,
      signUp: c.ALLOW_SIGNUP,
      model: c.AGENT_DEFAULT_MODEL,
      router: c.ROUTER_MODEL,
      hops: c.AGENT_MAX_HOPS,
      pathStyle: c.S3_PATH_STYLE,
      millionsend: c.MILLIONSEND_API_URL,
    }).toEqual({
      port: 3000,
      migrate: true,
      signUp: false,
      model: "claude-sonnet-5-5",
      router: "claude-haiku-5-5",
      hops: 100,
      pathStyle: false,
      millionsend: "https://api.millionsend.com",
    });
    // No sender address given: mail goes from ping@ on PUBLIC_URL's host.
    expect(c.EMAIL_FROM).toBeUndefined();
  });

  test("an empty value counts as not set", () => {
    expect(boot({ PORT: "" }).PORT).toBe(3000);
  });

  test("words and digits become booleans and numbers", () => {
    const c = boot({ ALLOW_SIGNUP: "true", PORT: "8080", AGENT_MAX_HOPS: "5" });
    expect([c.PORT, c.ALLOW_SIGNUP, c.AGENT_MAX_HOPS]).toEqual([8080, true, 5]);
  });

  test("names outside the schema are dropped", () => {
    expect((boot({ SOMETHING_ELSE: "1" }) as Record<string, unknown>).SOMETHING_ELSE).toBeUndefined();
  });

  test("one refusal lists every problem it found", () => {
    let caught: unknown;
    try {
      loadConfig({ PORT: "nope" });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    const all = (caught as ConfigError).issues.join("\n");
    for (const part of ["DATABASE_URL is required", "ORBIT_SECRET is required", "PORT:"]) expect(all).toContain(part);
  });

  test("the secret must be long and the database PostgreSQL", () => {
    refuses({ ORBIT_SECRET: "short" }, /ORBIT_SECRET/);
    refuses({ DATABASE_URL: "mysql://x" }, /DATABASE_URL/);
  });

  test("a model id is a slug, not a display name", () => {
    refuses({ AGENT_DEFAULT_MODEL: "Claude Sonnet" }, /AGENT_DEFAULT_MODEL/);
  });

  test("tests build a config with nothing in the environment", () => {
    expect(testConfig().NODE_ENV).toBe("test");
  });
});

describe("job slots", () => {
  test("defaults: 48 in flight, 12 for quick jobs, no ceiling, a pool of 20", () => {
    const c = boot();
    expect([c.OUTBOX_MAX_IN_FLIGHT, c.OUTBOX_QUICK_SLOTS, c.OUTBOX_MAX_IN_FLIGHT_CEILING, c.DATABASE_POOL_MAX]).toEqual(
      [48, 12, undefined, 20],
    );
  });

  test("quick jobs always leave agents' runs a slot", () => {
    refuses({ OUTBOX_MAX_IN_FLIGHT: "12" }, /OUTBOX_QUICK_SLOTS must be below/);
    expect(boot({ OUTBOX_MAX_IN_FLIGHT: "4", OUTBOX_QUICK_SLOTS: "0" }).OUTBOX_QUICK_SLOTS).toBe(0);
    expect(boot({ OUTBOX_MAX_IN_FLIGHT: "120" }).OUTBOX_MAX_IN_FLIGHT).toBe(120);
  });

  test("a ceiling may not sit below where the slots start", () => {
    refuses({ OUTBOX_MAX_IN_FLIGHT_CEILING: "40" }, /CEILING can't be below/);
    expect(boot({ OUTBOX_MAX_IN_FLIGHT_CEILING: "48" }).OUTBOX_MAX_IN_FLIGHT_CEILING).toBe(48);
  });
});

describe("server role", () => {
  test("everything by default; a worker only on a shared PostgreSQL", () => {
    expect(boot().SERVER_ROLE).toBe("all");
    expect(boot({ SERVER_ROLE: "worker" }).SERVER_ROLE).toBe("worker");
    refuses({ SERVER_ROLE: "web" }, /SERVER_ROLE/);
    refuses({ SERVER_ROLE: "worker", DATABASE_URL: "pglite:///data/db" }, /SERVER_ROLE=worker needs a PostgreSQL/);
  });
});

test("the two required settings load on their own", () => {
  expect(loadConfig({ ...BASE }).DATABASE_URL).toBe(BASE.DATABASE_URL);
});
