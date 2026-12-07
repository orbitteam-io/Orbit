import { MAX_INLINE_FILE_BYTES, policyRefusal } from "@cyryx-orbit/adapters";
import type { MachineStatus } from "../machine-hub";
import { personAtComputerWay, runnerUpdateWay } from "../runner-update";

/** Bytes as whole megabytes, for the agent. */
export const MB = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

const ASK_POINTER = " (ask for it with request_folder_access)";
const NOT_ALLOWED = "Not allowed on this computer";

/** On the workspace's own computer nobody can allow a folder: what the agent does instead of asking. */
export const foldersFixedMessage = (name: string) =>
  `Nobody can allow folders on ${name}, the workspace's own computer: work in your folder, read from your home, or copy what you need into your folder with a command.`;

/** A path the agent may ask for: absolute, home-based or on a drive. */
const isAbsolute = (path?: string) => Boolean(path && /^(\/|~|[A-Za-z]:)/.test(path));

/**
 * What the agent reads for a runner's `not_allowed` (protocol 10): the path is outside its folders there, or the tool
 * is off. It points to `request_folder_access` where someone can answer: on the workspace's own computer
 * (`managed`) nobody can, and on a person's computer the agent named (`device`) only that person, at it. The command
 * policy's own refusal (`policyRefusal`) already says where to go and is kept as it is.
 */
export function notAllowedMessage(
  name: string,
  detail: string,
  path?: string,
  managed = false,
  device?: Pick<MachineStatus, "os" | "executors">,
) {
  if (policyRefusal(detail)) return detail;
  if (managed) {
    if (detail.includes(ASK_POINTER)) return `${detail.replace(ASK_POINTER, ".")} ${foldersFixedMessage(name)}`;
    return `${(detail || NOT_ALLOWED).replace(/\.$/, "")}. Tell the people.`;
  }
  const absolute = isAbsolute(path);
  if (device) {
    const said = (detail || NOT_ALLOWED).replace(/ \(ask for it with request_folder_access\)|\.$/g, "");
    const next = absolute
      ? `Only the person at ${name} can allow ${path}, ${personAtComputerWay(device, "Folders", [`folders allow ${path}`])}: tell them, or work inside your own folder.`
      : `On ${name}, only the person at it can allow folders or turn tools on: tell them.`;
    return `${said}. ${next}`;
  }
  const next = absolute
    ? `${path} is outside the folders you may use on ${name}: ask its owner for it with request_folder_access (path and a short reason), or work inside your own folder.`
    : `On ${name}, only the person at the computer can allow folders or turn tools on: for a folder outside your own, ask with request_folder_access; for a tool that is off, tell the people.`;
  return `${detail || `${NOT_ALLOWED}.`} ${next}`;
}

/** A computer too old for something (`what`), with how it gets its update (`runnerUpdateWay`): the Vault, ADR 0144. */
export const vaultUpdateText = (
  status: { name: string; kind?: MachineStatus["kind"]; executors?: { mode?: string } | null },
  what: string,
) => `The computer ${status.name} needs an update to ${what}. ${runnerUpdateWay(status)}`;

/** A computer too old for `pull`, asked for a file bigger than one `write` carries. */
export const pullUpdateText = (status: Pick<MachineStatus, "name" | "kind" | "executors">) =>
  vaultUpdateText(status, `receive files over ${MB(MAX_INLINE_FILE_BYTES)}`);
