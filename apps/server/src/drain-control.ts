import { lstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { DrainAdmission } from "./drain-admission";

// Only the container supervisor and this process share the private control directory.
// Never read directives from requests, the data volume, or a public port.
export function createDrainControl(dir = "/run/orbit-drain") {
  const info = lstatSync(dir);
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) {
    throw new Error("Controlled drain requires a private directory owned by the server");
  }
  const path = `${dir}/state`;
  writeFileSync(path, "open\n", { flag: "wx", mode: 0o600 });
  const admission = new DrainAdmission(() => readFileSync(path, "utf8").trim());
  function publish() {
    const snapshot = admission.snapshot();
    const tmp = `${dir}/progress.tmp`;
    writeFileSync(tmp, JSON.stringify({ ...snapshot, pid: process.pid }) + "\n", { flag: "wx", mode: 0o600 });
    renameSync(tmp, `${dir}/progress.json`);
  }
  return {
    admission,
    start() {
      publish();
      const timer = setInterval(() => {
        try {
          publish();
        } catch {
          admission.evidenceLost();
          clearInterval(timer);
          console.error("Drain observations unavailable. Controlled shutdown blocked.");
        }
      }, 200);
      timer.unref();
      return () => clearInterval(timer);
    },
  };
}
