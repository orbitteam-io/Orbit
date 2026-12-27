import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDrainControl } from "../src/drain-control";

test.skipIf(process.platform === "win32")(
  "the controller requires a private fresh directory and publishes the current generation",
  () => {
    const dir = mkdtempSync(join(tmpdir(), "orbit-drain-"));
    let stop: (() => void) | undefined;
    try {
      chmodSync(dir, 0o755);
      expect(() => createDrainControl(dir)).toThrow("private directory");
      chmodSync(dir, 0o700);
      const control = createDrainControl(dir);
      expect(() => createDrainControl(dir)).toThrow();
      const gate = control.admission;
      gate.observe({ pendingRequests: 0, pendingWebSockets: 0 }, null);
      const state = join(dir, "state");
      expect(gate.closed).toBe(false);
      writeFileSync(state, "closed");
      expect(gate.closed).toBe(true);
      stop = control.start();
      const published = JSON.parse(readFileSync(join(dir, "progress.json"), "utf8"));
      expect(published.pid).toBe(process.pid);
      expect(published.phase).toBe("closed");
      expect(published.listenerIdle).toBe(true);
      writeFileSync(state, "seal:stale");
      expect(gate.snapshot().phase).toBe("closed");
      writeFileSync(state, "seal:" + published.epoch);
      expect(gate.snapshot().phase).toBe("sealed");
      expect(gate.requestStop()).toBe(true);
    } finally {
      stop?.();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
