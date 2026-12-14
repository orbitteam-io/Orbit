import { createAgent, NEW_AGENT_DEFAULTS } from "@cyryx-orbit/engine";
import type { Browser, TestServer } from "./harness";

/** Model the state predating a policy rollout. A new API selection is now rejected by the picker itself. */
export async function seedExistingModel(server: TestServer, owner: Browser) {
  const { user } = (await (await owner("/api/app/me")).json()) as { user: { id: string } };
  const org = await owner("/api/app/organizations", { json: { name: "Policy rollout" } });
  if (!org.ok) throw new Error("Missing fixture workspace");
  const { organization } = (await org.json()) as { organization: { id: string } };
  const orgId = organization.id;
  const response = await owner("/api/app/organizations/" + orgId + "/credentials", {
    json: { provider: "anthropic", label: "fixture", apiKey: "sk-ant-api-secret-9876" },
  });
  if (!response.ok) throw new Error("Missing fixture credential");
  const { id: credentialId } = (await response.json()) as { id: string };
  const agent = await createAgent(
    server.db,
    user.id,
    orgId,
    { name: "Deimos", handle: "deimos", role: "Test", instructions: "Test", model: "claude-sonnet-5-5", credentialId },
    NEW_AGENT_DEFAULTS,
  );
  return { orgId, agentId: agent.id, credentialId };
}
