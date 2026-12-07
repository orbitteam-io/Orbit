/**
 * Connected computers as a sandbox (ADR 0025): requests over the hub, a runner's errors in words the agent reads, and
 * the Vault's one-use keys and made passwords (ADR 0144). The code is in `machine-provider/*`.
 */

export { createMachineSandboxProvider, MACHINE_PROVIDER_ID } from "./machine-provider/sandbox";
export { requestMadePassword, requestVaultKey, type VaultKey } from "./machine-provider/vault";
export { foldersFixedMessage, notAllowedMessage, pullUpdateText, vaultUpdateText } from "./machine-provider/words";
