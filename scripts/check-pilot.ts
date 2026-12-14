/** Run isolated local test groups. Requires the monorepo dependencies, no service credentials. */
if (process.env.TEST_DATABASE_URL || process.env.NODE_ENV === "production") {
  throw new Error("Use a disposable local environment");
}
const groups: Record<string, string[]> = {
  devices: [
    "apps/desktop/test/lens-capture.test.ts",
    "apps/extension/test/lens.test.ts",
    "apps/mobile/test/features/voice-input.test.ts",
    "apps/mobile/test/protected-push.test.ts",
    "apps/mobile/test/live-activity.test.ts",
  ],
  offline: [
    "scripts/desk-offline.test.ts",
    "scripts/dining-offline.test.ts",
    "scripts/check-migrations.test.ts",
    "scripts/pilot-cohorts.test.ts",
    "scripts/pilot-qualification.test.ts",
    "packages/config/src/index.test.ts",
  ],
  upgrade: ["packages/db/test/pilot-upgrade.test.ts"],
  interface: [
    "apps/web/test/master-desk.test.tsx",
    "apps/web/test/master-dining.test.tsx",
    "apps/web/test/master-commerce.test.tsx",
    "apps/web/test/master-team-deck.test.tsx",
    "apps/web/test/lens-stream.test.ts",
    "apps/web/test/master-governance.test.tsx",
    "apps/web/test/master-meetings.test.tsx",
    "apps/web/test/master-team.test.tsx",
    "apps/web/test/meeting-notes.test.ts",
    "apps/web/test/pilot-reports.test.ts",
    "apps/web/test/process-example.test.ts",
    "apps/web/test/receive-orbi.test.tsx",
    "apps/web/test/spoken-turns.test.tsx",
    "packages/ui/test/composer-voice.test.tsx",
    "packages/ui/test/lens.test.tsx",
  ],
  navigation: ["apps/web/test/pilot-page.test.tsx"],
  service: [
    "apps/server/test/master-desk.test.ts",
    "apps/server/test/channel-expiry.test.ts",
    "apps/server/test/boot-tasks.test.ts",
    "apps/server/test/master-monitor.test.ts",
    "apps/server/test/model-provider-policy.test.ts",
    "apps/server/test/lens.test.ts",
    "apps/server/test/master-dining.test.ts",
    "apps/server/test/master-governance.test.ts",
    "apps/server/test/master-meeting-review.test.ts",
    "apps/server/test/master-scim.test.ts",
    "apps/server/test/master-team-deck.test.ts",
    "apps/server/test/master-commerce.test.ts",
    "apps/server/test/master-meetings.test.ts",
    "apps/server/test/master-team.test.ts",
    "apps/server/test/meeting-transcript.test.ts",
    "apps/server/test/pilot-integration.test.ts",
    "apps/server/test/pilot-journey.test.ts",
    "apps/server/test/review-inbox.test.ts",
    "apps/server/test/reviewed-processes.test.ts",
  ],
  controls: [
    "apps/server/test/billing.test.ts",
    "apps/server/test/early-invites.test.ts",
    "apps/server/test/holds.test.ts",
    "apps/server/test/orbi-copies.test.ts",
    "apps/server/test/routines-control.test.ts",
    "apps/server/test/surface-links.test.ts",
  ],
  models: [
    "apps/server/test/agent-brain.test.ts",
    "apps/server/test/agent-details.test.ts",
    "apps/server/test/endpoints-api.test.ts",
    "apps/server/test/providers-api.test.ts",
    "packages/engine/test/credentials.test.ts",
  ],
  engine: [
    "packages/engine/test/lens.test.ts",
    "packages/engine/test/push.test.ts",
    "packages/engine/test/gateway.test.ts",
    "packages/engine/test/gateway-images.test.ts",
    "packages/engine/test/gateway-openrouter.test.ts",
    "packages/engine/test/stretch-budget.test.ts",
    "packages/engine/test/stretch.test.ts",
  ],
  budget: ["apps/server/test/pilot-budget.test.ts"],
  connections: [
    "packages/engine/test/machine-reconnect.test.ts",
    "packages/engine/test/github-events.test.ts",
    "packages/engine/test/mcp-caller-identity.test.ts",
    "packages/engine/test/telemetry.test.ts",
  ],
  publishing: [
    "packages/engine/test/native-x.test.ts",
    "packages/live/test/slides.test.ts",
    "packages/engine/test/office-pptx.test.ts",
    "packages/engine/test/billing-link.test.ts",
  ],
};
const names = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(groups);
const failed: string[] = [];
for (const name of names) {
  const suite = groups[name];
  if (!suite || !Object.hasOwn(groups, name)) throw new Error("Unknown test group");
  console.log("=== Orbit Labs / " + name + " ===");
  const test = Bun.spawn([process.execPath, "test", "--timeout", "90000", ...suite], {
    cwd: import.meta.dir + "/..",
    stdout: "inherit",
    stderr: "inherit",
  });
  if ((await test.exited) !== 0) failed.push(name);
}
if (failed.length) throw new Error("Failed groups " + failed.join(", "));

export {};
