import { MAX_INLINE_FILE_BYTES, policyRefusal } from "@cyryx-orbit/adapters";
import { ARTIFACT_LIMITS } from "../artifacts";
import { ToolOffError } from "../errors";
import { MachineRequestError, type MachineStatus } from "../machine-hub";
import { personAtComputerWay } from "../runner-update";
import { MB, notAllowedMessage } from "./words";

/** What a failed request was about, for the words. */
export interface FailedRequest {
  path?: string;
  /** A person's computer the agent named, not its own. */
  device?: boolean;
  /** What to say for `too_large` instead of the read limit. */
  tooLarge?: string;
}

/** Commands off on the computer: a switch where the runner reports access (protocol 10), else its start flag. */
function commandsOff(error: MachineRequestError, status: MachineStatus | null, name: string): Error {
  if (status?.access) {
    return new ToolOffError(
      `Commands are turned off on the computer ${name}: you can only read, write, list and upload files there. Tell the people: whoever connected ${name} turns commands on with the button under your reply, or ${personAtComputerWay(status, "Tools, Commands", ["tools enable commands"])}.`,
      { machineId: status.id, tool: "commands" },
      { cause: error },
    );
  }
  return new Error(
    `Commands are turned off on the computer ${name} (Orbit there was started with --no-exec): you can only read, write, list and upload files there. Tell the person; its owner can start it again without --no-exec.`,
    { cause: error },
  );
}

/**
 * A runner's error in the words the agent reads and tells the people. The runner's error stays as their `cause`, so a
 * caller can still tell where it failed (a Vault key's use, ADR 0144 §4). Two are given back as they are, since
 * callers read their code: the command policy's `never` (a push our git proxy refuses) and its hold
 * (`approval_needed`), whose message already says why and how to ask.
 */
export function explain(error: unknown, status: MachineStatus | null, request: FailedRequest = {}): Error {
  if (!(error instanceof MachineRequestError)) return error instanceof Error ? error : new Error(String(error));
  const { path, device = false, tooLarge } = request;
  const said = (message: string) => new Error(message, { cause: error });
  const name = status?.name ?? "computer";
  const file = path ?? "The file";
  switch (error.code) {
    case "exec_disabled":
      return commandsOff(error, status, name);
    // These say what is wrong (the path, the wait) and what to do: the runner's words are enough.
    case "outside_workspace":
    case "not_found":
    case "timeout":
    case "canceled":
      return said(error.message);
    case "too_large":
      return said(
        tooLarge ??
          `${file} is too large to read here (max ${MB(MAX_INLINE_FILE_BYTES)}). upload_file sends it to the Drive, up to ${MB(ARTIFACT_LIMITS.fileBytes)}.`,
      );
    case "upload_failed":
      return said(`${file} didn't reach the Drive. ${error.message}`);
    case "pull_failed":
      return said(`${file} didn't reach ${name}: ${error.message}`);
    case "not_allowed": {
      if (policyRefusal(error.message)) return error;
      const managed = status?.kind === "managed";
      return said(notAllowedMessage(name, error.message, path, managed, device && status ? status : undefined));
    }
    case "paused":
      return said(
        `The owner paused the computer ${name}: nothing new can start there until they resume it. Tell the people.`,
      );
    case "approval_needed":
      return error;
    default:
      return said(`The computer ${name} failed: ${error.message}`);
  }
}
