import {
  type AgentScope,
  type ExecRequest,
  type ExecResult,
  FILE_PULL_PROTOCOL,
  MAX_INLINE_FILE_BYTES,
  permissionWaitText,
  type SandboxProvider,
  SECRET_ACTIVATE_PROTOCOL,
  SECRETS_PROTOCOL,
} from "@cyryx-orbit/adapters";
import { ARTIFACT_LIMITS } from "../artifacts";
import { type MachineCaller, MachineRequestError } from "../machine-hub";
import { MachineOfflineError, MachinePausedError } from "../machines";
import { runnerUpdateWay } from "../runner-update";
import { explain } from "./explain";
import { MB, pullUpdateText } from "./words";

/** Provider id of connected machines; their computer id is the machine id. */
export const MACHINE_PROVIDER_ID = "machine";

type OnOutput = (stream: "stdout" | "stderr", chunk: string) => void;

/** Secret actions only a runner that activates what it is given (`SECRET_ACTIVATE_PROTOCOL`) may take. */
const SAFE_DELIVERY = new Set(["keypair", "deliver", "activate"]);

/**
 * Connected machines as a `SandboxProvider` (ADR 0025), over the hub. A machine is on while its runner is connected:
 * people pair it, and nothing here creates, starts or stops one. Files travel in base64 up to 5 MB; past that the
 * computer moves them itself over HTTP, to our upload URL (`push`) or from our file URL (`pull`). Every request is
 * for `agent`, kept in its own folder of the workspace by the runner. `device` is a person's computer the agent
 * named, for the words of a refusal.
 */
export function createMachineSandboxProvider(hub: MachineCaller, agent: AgentScope, device = false): SandboxProvider {
  /** Runs a request, turning the runner's errors into words; an offline or paused computer passes as it is. */
  async function guard<T>(id: string, fn: () => Promise<T>, path?: string, tooLarge?: string): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof MachineOfflineError || error instanceof MachinePausedError) throw error;
      throw explain(error, await hub.status(id), { path, device, tooLarge });
    }
  }

  async function pullRefusal(id: string) {
    const status = await hub.status(id);
    return status && status.protocol < FILE_PULL_PROTOCOL ? pullUpdateText(status) : null;
  }

  async function execOn(id: string, request: ExecRequest, onOutput?: OnOutput): Promise<ExecResult> {
    return guard(id, async () => {
      const op = {
        agent,
        op: "exec" as const,
        command: request.command,
        ...(request.cwd ? { cwd: request.cwd } : {}),
        timeoutSeconds: request.timeoutSeconds,
        stream: Boolean(onOutput),
        ...(request.approved ? { approved: true } : {}),
        ...(request.mergeRepos?.length ? { mergeRepos: request.mergeRepos } : {}),
        // Vault keys for this one command (ADR 0144), sealed to a one-use key of this computer.
        ...(request.vault ? { vault: request.vault } : {}),
      };
      const result = await hub.call(id, op, { signal: request.signal, onOutput });
      // A command waiting on the person at the computer says so after its own errors.
      const wait = result.permission
        ? permissionWaitText((await hub.status(id))?.name ?? "the computer", result.permission)
        : "";
      return {
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: wait ? `${result.stderr.trimEnd()}\n${wait}` : result.stderr,
        timedOut: result.timedOut,
        ...(result.canceled ? { canceled: result.canceled } : {}),
        ...(result.merge ? { merge: result.merge } : {}),
      };
    });
  }

  return {
    id: MACHINE_PROVIDER_ID,
    exec: (id, request) => execOn(id, request),
    execStream: (id, request, onOutput) => execOn(id, request, onOutput),

    async writeFile(id, path, data) {
      if (data.byteLength > MAX_INLINE_FILE_BYTES) {
        throw new Error(
          `${path} is too large to write in one piece (max ${MB(MAX_INLINE_FILE_BYTES)}). A Drive file reaches the computer whole with import_file, up to ${MB(ARTIFACT_LIMITS.fileBytes)}.`,
        );
      }
      const base64 = Buffer.from(data).toString("base64");
      await guard(id, () => hub.call(id, { agent, op: "write", path, base64 }), path);
    },

    async readFile(id, path) {
      const read = await guard(
        id,
        () => hub.call(id, { agent, op: "read", path, maxBytes: MAX_INLINE_FILE_BYTES }),
        path,
      );
      return read.base64 === null ? null : new Uint8Array(Buffer.from(read.base64, "base64"));
    },

    async listFiles(id, path, depth = 3) {
      const listed = await guard(id, () => hub.call(id, { agent, op: "list", path, depth }), path);
      return listed.entries;
    },

    async secret(id, request) {
      const status = await hub.status(id);
      if (status && status.protocol < SECRETS_PROTOCOL) {
        throw new Error(
          `The Orbit program on the computer ${status.name} is too old to keep secrets. ${runnerUpdateWay(status)}`,
        );
      }
      if (status && status.protocol < SECRET_ACTIVATE_PROTOCOL && SAFE_DELIVERY.has(request.action)) {
        throw new Error(
          `The Orbit program on the computer ${status.name} is too old for safe secret delivery. ${runnerUpdateWay(status)}`,
        );
      }
      try {
        return await hub.call(id, { agent, op: "secret", ...request });
      } catch (error) {
        // The runner's own words ("This request's key is gone…") fit better than the file tools' here.
        const runnerSaid =
          error instanceof MachineRequestError && error.code !== "timeout" && error.code !== "canceled";
        if (runnerSaid) throw new Error(error.message, { cause: error });
        throw error;
      }
    },

    async pushFile(id, path, target) {
      const limit = MB(target.maxBytes);
      const push = () =>
        hub
          .call(id, { agent, op: "push", path, url: target.url, uploadId: target.uploadId, maxBytes: target.maxBytes })
          .catch((error: unknown) => {
            if (!(error instanceof MachineRequestError) || error.code !== "too_large") throw error;
            throw new Error(
              `${path} is over the ${limit} the Drive takes per file, so it stayed on the computer. Make it smaller (a video: re-encode it at a lower resolution or bitrate) or send it in parts under ${limit}, then upload again.`,
              { cause: error },
            );
          });
      return guard(id, push, path, `${path} is too large to send to the Drive (max ${limit}).`);
    },

    pullRefusal,

    async pullFile(id, path, { signal, ...source }) {
      const refusal = await pullRefusal(id);
      if (refusal) throw new Error(refusal);
      await guard(id, () => hub.call(id, { agent, op: "pull", path, ...source }, { signal }), path);
    },
  };
}
