import { afterEach, expect, test } from "bun:test";
import { MCP_GUIDES, mcpGuide } from "@cyryx-orbit/adapters/mcp-guides";
import { schema } from "@cyryx-orbit/db";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { type CustomDeps, connectCustomServer, mcpSessionOver, setOwnOAuthClient } from "../src";
import { mcpHttpTransport } from "../src/connectors/work-iq";
import { type Fixture, setup } from "./fixtures";

let fixture: Fixture | undefined;
afterEach(async () => {
  await fixture?.close();
  fixture = undefined;
});

/** No DNS, external requests or tool calls. The server exposes initialize even without a token. */
function mockServer(f: Fixture, auth: "none" | "registered" | "dynamic"): CustomDeps {
  const issuer = "https://auth.example.com";
  const http = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (init?.method === "POST" && mcpGuide(url.href)) {
      if (url.href === "https://workiq.svc.cloud.microsoft/mcp") {
        expect(new Headers(init.headers).get("mcp-protocol-version")).toBe("2025-06-18");
        expect(JSON.parse(String(init.body)).params.protocolVersion).toBe("2025-06-18");
      }
      return Response.json({ result: {} });
    }
    if (auth === "none") return new Response(null, { status: 404 });
    if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) {
      return Response.json({ authorization_servers: [issuer], scopes_supported: ["read"] });
    }
    if (url.href === `${issuer}/.well-known/oauth-authorization-server`) {
      return Response.json({
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        code_challenge_methods_supported: ["S256"],
        ...(auth === "dynamic" ? { registration_endpoint: `${issuer}/register` } : {}),
      });
    }
    if (auth === "dynamic" && url.href === `${issuer}/register`) return Response.json({ client_id: "dynamic-client" });
    throw new Error("Unexpected mock request");
  }) as typeof fetch;
  return {
    db: f.db,
    keyWrappers: [f.keyWrapper],
    publicUrl: "https://orbit.example.com",
    resolveHost: async () => ["93.184.216.34"],
    connect: async () => {
      throw new Error("Listing tools before authorization");
    },
    http,
  };
}

test("official addresses require OAuth even if an anonymous MCP initialize succeeded", async () => {
  const f = await setup();
  fixture = f;
  const deps = mockServer(f, "none");
  for (const { url } of MCP_GUIDES) {
    expect(mcpGuide(`${url}?redirect=example`)).toBeUndefined();
    await expect(connectCustomServer(deps, f.owner.id, f.org.id, { serverUrl: url })).rejects.toMatchObject({
      code: "connector.oauth_discovery",
    });
  }
  expect(await f.db.select().from(schema.connectorConnections)).toHaveLength(0);
});

test("without dynamic registration an admin's OAuth app is required, and authorization uses PKCE", async () => {
  const f = await setup();
  fixture = f;
  const deps = mockServer(f, "registered");
  const input = { serverUrl: "https://bigquery.googleapis.com/mcp" };
  expect(await connectCustomServer(deps, f.owner.id, f.org.id, input)).toEqual({
    status: "needs_key",
    reason: "not_approved",
  });
  await setOwnOAuthClient(deps, f.owner.id, f.org.id, { ...input, clientId: "registered-client" });
  const start = await connectCustomServer(deps, f.owner.id, f.org.id, input);
  if (start.status !== "oauth") throw new Error("Expected OAuth authorization");
  const params = new URL(start.authorizeUrl).searchParams;
  expect(params.get("client_id")).toBe("registered-client");
  expect(params.get("code_challenge_method")).toBe("S256");
  expect(await f.db.select().from(schema.connectorConnections)).toHaveLength(0);
});

test("a regional server that supports dynamic OAuth starts sign-in without storing an anonymous account", async () => {
  const f = await setup();
  fixture = f;
  const deps = mockServer(f, "dynamic");
  const start = await connectCustomServer(deps, f.owner.id, f.org.id, { serverUrl: "https://mcp.eu.vanta.com/mcp" });
  if (start.status !== "oauth") throw new Error("Expected OAuth authorization");
  expect(new URL(start.authorizeUrl).searchParams.get("client_id")).toBe("dynamic-client");
  expect(await f.db.select().from(schema.connectorConnections)).toHaveLength(0);
});

test("Work IQ negotiates the documented protocol from initialize through tool discovery, only at its exact URL", async () => {
  const server = "https://workiq.svc.cloud.microsoft/mcp";
  expect(mcpHttpTransport(`${server}/other`)).toBe(StreamableHTTPClientTransport);
  const Transport = mcpHttpTransport(server);
  const messages: string[] = [];
  const transport = new Transport(new URL(server), {
    fetch: async (_, init) => {
      if (init?.method !== "POST") return new Response(null, { status: 405 });
      const { method, id, params } = JSON.parse(String(init.body));
      const headers = new Headers(init.headers);
      expect(headers.get("mcp-protocol-version")).toBe("2025-06-18");
      messages.push(method);
      if (method === "initialize") {
        expect(params.protocolVersion).toBe("2025-06-18");
        const result = {
          protocolVersion: "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "workiq-test", version: "1" },
        };
        return Response.json({ jsonrpc: "2.0", id, result }, { headers: { "mcp-session-id": "session" } });
      }
      expect(headers.get("mcp-session-id")).toBe("session");
      if (id === undefined) return new Response(null, { status: 202 });
      return Response.json({ jsonrpc: "2.0", id, result: { tools: [] } });
    },
  });
  const session = await mcpSessionOver(transport);
  await session.listTools();
  await session.close();
  expect(messages).toEqual(["initialize", "notifications/initialized", "tools/list"]);
});
