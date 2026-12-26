import { expect, test } from "bun:test";
import { parsePackage } from "../src/lib/import";

test("B11 copies an OpenBot profile and shared group without private chats or inherited access", () => {
  const manifest = {
    format: "openbot-agent-import",
    version: 1,
    source: { app: "grok-bot" },
    agents: [
      {
        key: "scout",
        name: "Scout",
        description: "Summarize releases.",
        credentials: ["excluded-account"],
        grants: ["excluded-permission"],
        messages: ["excluded-dm"],
      },
    ],
    channels: [
      { key: "general", name: "General", members: ["scout"], messages: ["excluded-message"] },
      { key: "personal", name: "excluded-private", private: true, members: ["scout"], memories: ["excluded-memory"] },
      { key: "direct", name: "excluded-direct", kind: "dm", members: ["scout"] },
    ],
  };
  const { bundle } = parsePackage([{ name: "openbot-import.json", text: JSON.stringify(manifest) }]);
  expect(bundle.agents.map((a) => a.name)).toEqual(["Scout"]);
  expect(bundle.agents[0]?.instructions).toContain("Summarize releases.");
  expect(bundle.channels.map((c) => c.key)).toEqual(["general"]);
  expect(bundle.channels[0]?.agents.map((a) => a.key)).toEqual(["scout"]);
  expect(JSON.stringify(bundle)).not.toContain("excluded-");
});
