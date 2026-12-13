import { describe, expect, test } from "bun:test";
import type { AiStatus } from "@cyryx-orbit/client";
import { routinePreflight } from "../src/lib/routine-preflight";

const agentId = "selected";
const ai = (state: Omit<AiStatus["agents"][number], "agentId">) =>
  routinePreflight({ agentId, ai: { any: true, agents: [{ agentId, ...state }] } }).ai;

describe("routine preflight", () => {
  test("the background state wins over chat in both directions", () => {
    expect(ai({ state: "ready", background: "no_ai" })).toBe("background");
    expect(ai({ state: "no_ai", reason: "no_key", background: "ready" })).toBeUndefined();
    expect(ai({ state: "ready", background: "waiting" })).toBe("away");
    expect(ai({ state: "waiting", background: "no_ai", reason: "computer_away" })).toBe("background");
  });

  test("older servers distinguish an offline computer, missing device, missing key and expired login", () => {
    expect(ai({ state: "waiting" })).toBe("away");
    expect(ai({ state: "no_ai", reason: "no_computer" })).toBe("computer");
    expect(ai({ state: "no_ai", reason: "no_key" })).toBe("key");
    expect(ai({ state: "no_ai", reason: "not_signed_in" })).toBe("signIn");
    expect(ai({ state: "ready" })).toBeUndefined();
  });

  test("unknown, hidden and unrelated accounts are not treated as missing", () => {
    expect(routinePreflight({ agentId, inbox: true })).toEqual({ source: undefined, ai: undefined });
    const result = routinePreflight({
      agentId,
      ai: { any: false, agents: [{ agentId: "other", state: "no_ai" }] },
      accountId: "private",
      accounts: [{ id: "other", status: "needs_reconnect" }],
    });
    expect(result).toEqual({ ai: undefined, source: undefined });
    expect(routinePreflight({ agentId, connectionId: "service", servers: [{ id: "service" }] }).source).toBeUndefined();
    expect(
      routinePreflight({ agentId, inbox: true, accounts: [], access: [{ accountId: "hidden", level: "read" }] }).source,
    ).toBeUndefined();
  });

  test("reports only the selected source and keeps simultaneous AI warnings", () => {
    const accounts = [
      { id: "old", status: "needs_reconnect" },
      { id: "new", status: "pending" },
      { id: "ready", status: "active" },
    ] as const;
    const check = (accountId: string) => routinePreflight({ agentId, accountId, accounts: [...accounts] }).source;
    expect(check("old")).toBe("mail");
    expect(check("new")).toBe("pending");
    expect(check("ready")).toBeUndefined();
    const servers = [{ id: "old", status: "needs_reconnect" as const }];
    expect(
      routinePreflight({
        agentId,
        ai: { any: true, agents: [{ agentId, state: "waiting" }] },
        connectionId: "old",
        servers,
      }),
    ).toEqual({ ai: "away", source: "connector" });
    expect(routinePreflight({ agentId, servers, accounts: [...accounts] }).source).toBeUndefined();
  });

  test("an inbox template needs just one usable mailbox the agent can read", () => {
    const inbox = { agentId, inbox: true, access: [], accounts: [] };
    expect(routinePreflight(inbox).source).toBe("inbox");
    const accounts = [
      { id: "old", status: "needs_reconnect" as const },
      { id: "good", status: "active" as const },
    ];
    expect(routinePreflight({ ...inbox, accounts }).source).toBe("access");
    const access = [{ accountId: "old", level: "read" as const }];
    expect(routinePreflight({ ...inbox, accounts, access }).source).toBe("mail");
    expect(
      routinePreflight({ ...inbox, accounts, access: [...access, { accountId: "good", level: "read_write" }] }).source,
    ).toBeUndefined();
  });
});
