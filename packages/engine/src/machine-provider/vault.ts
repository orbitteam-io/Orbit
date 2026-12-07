import {
  type AgentScope,
  generateSecretKeyPair,
  madePasswordAad,
  openSecret,
  PASSWORD_CLASSES,
  PASSWORD_LENGTH,
  type PasswordClass,
  VAULT_PASSWORD_PROTOCOL,
  VAULT_PROTOCOL,
} from "@cyryx-orbit/adapters";
import { type MachineCaller, MachineRequestError } from "../machine-hub";
import { MachineOfflineError, MachinePausedError } from "../machines";
import { explain } from "./explain";
import { vaultUpdateText } from "./words";

const VAULT_CALL_MS = 30_000;

/** Errors about the computer itself, which reach the caller as they are. */
const isComputerDown = (error: unknown) => error instanceof MachineOfflineError || error instanceof MachinePausedError;

/** A site's password rules as the tool got them; whatever is missing takes the strong default. */
function passwordRules(input: { length?: unknown; classes?: unknown }) {
  const length = typeof input.length === "number" ? input.length : PASSWORD_LENGTH.default;
  const asked = Array.isArray(input.classes) ? (input.classes as unknown[]) : [];
  const given = PASSWORD_CLASSES.filter((c) => asked.includes(c));
  return { length, classes: (given.length > 0 ? given : [...PASSWORD_CLASSES]) as PasswordClass[] };
}

/**
 * A new password made on the agent's computer (ADR 0144 §8). It comes back sealed to a key pair made for this call
 * alone, whose private half never leaves here, so the hub, a relay or root in system mode only ever hold a box.
 * Opened for the caller, who seals it into the Vault at once.
 */
export async function requestMadePassword(
  hub: MachineCaller,
  machineId: string,
  agent: AgentScope,
  input: { length?: unknown; classes?: unknown },
  signal?: AbortSignal,
): Promise<string> {
  const status = await hub.status(machineId);
  const name = status?.name ?? "computer";
  if (!status || status.protocol < VAULT_PASSWORD_PROTOCOL) {
    throw new Error(vaultUpdateText(status ?? { name }, "make passwords"));
  }
  const pair = await generateSecretKeyPair();
  const requestId = crypto.randomUUID();
  try {
    const reply = await hub.call<"vault.password">(
      machineId,
      { agent, op: "vault.password", requestId, publicKey: pair.publicKey, rules: passwordRules(input) },
      { signal, timeoutMs: VAULT_CALL_MS },
    );
    return await openSecret(pair.privateKey, reply.box, madePasswordAad({ requestId, agentId: String(agent.id) }));
  } catch (error) {
    if (isComputerDown(error)) throw error;
    if (error instanceof MachineRequestError) throw explain(error, status);
    throw new Error(`The password from the computer ${name} didn't open. Nothing was saved. Try again.`);
  }
}

/** A one-use key on the agent's computer (ADR 0144, protocol 45): a Vault value is sealed to it, never sent bare. */
export type VaultKey = { keyId: string; publicKey: string; expiresAt: string };

/**
 * A one-use key from the agent's runner (`vault.key`). Its private half stays in that computer's memory (the agent's
 * own worker in system mode) for two minutes and one opening. A computer too old for it (`what` says for what) or
 * one that refuses throws words the agent reads.
 */
export async function requestVaultKey(
  hub: MachineCaller,
  machineId: string,
  agent: AgentScope,
  what: string,
  signal?: AbortSignal,
): Promise<VaultKey> {
  const status = await hub.status(machineId);
  const name = status?.name ?? "computer";
  if (!status || status.protocol < VAULT_PROTOCOL) throw new Error(vaultUpdateText(status ?? { name }, what));
  try {
    const reply = await hub.call<"vault.key">(
      machineId,
      { agent, op: "vault.key" },
      { signal, timeoutMs: VAULT_CALL_MS },
    );
    const key = reply?.vaultKey;
    if (!key?.keyId || !key.publicKey) throw new Error(`The computer ${name} made no key for the Vault.`);
    return { keyId: key.keyId, publicKey: key.publicKey, expiresAt: key.expiresAt };
  } catch (error) {
    if (isComputerDown(error)) throw error;
    throw explain(error, status);
  }
}
