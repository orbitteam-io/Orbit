import { expect, test } from "bun:test";
import { browser, createTestServer, seedOrg, signUp } from "./harness";

test("Lens HTTP requires a session and exact active destination, rejects injected options, and sends only a reviewed crop", async () => {
  const server = await createTestServer({
    env: { ORBIT_PILOT_FEATURES: "lens" },
    reply: () => ({ chunks: ["One visible pixel."] }),
  });
  try {
    const owner = browser(server);
    await signUp(owner, "lens@pilot.example");
    const { orgId, credentialId } = await seedOrg(owner);
    const path = "/api/app/organizations/" + orgId + "/lens";
    expect((await browser(server)(path)).status).toBe(401);
    const result = await owner(path);
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toContain("no-store");
    const options = (await result.json()) as { agents: { target: string; name: string }[] };
    expect(JSON.stringify(options)).not.toContain(credentialId);
    const target = options.agents.find((a) => a.name === "Deimos")?.target;
    expect(target).toBeTruthy();
    const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
    const input = { target, question: "Describe the image.", items: [{ kind: "crop", data }], history: [] };
    const calls = server.provider.calls.length;
    expect((await owner(path, { json: { ...input, tools: [{ name: "send" }] } })).status).toBe(400);
    expect((await owner(path, { json: { ...input, target: "0".repeat(64) } })).status).toBe(409);
    expect(server.provider.calls).toHaveLength(calls);
    const response = await owner(path, { json: input });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ answer: "One visible pixel." });
    expect(server.provider.calls).toHaveLength(calls + 1);
    const sent = server.provider.calls.at(-1)?.request;
    expect(sent?.tools).toBeUndefined();
    expect(JSON.stringify(sent?.messages)).toContain(data);
    expect(JSON.stringify(sent)).not.toContain("Acme builds rockets.");
  } finally {
    await server.close();
  }
}, 90000);
