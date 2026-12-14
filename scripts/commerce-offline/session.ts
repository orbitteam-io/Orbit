// Standalone fixture. The component still calls pilotRequest, but no request transport exists here.
import {
  applyCommerce,
  commerceAction,
  commerceView,
  emptyCommerce,
} from "../../apps/server/src/routes/app/master-commerce-domain";

function session() {
  return {
    scope: {
      orgId: "offline",
      owner: "sample",
      memberSince: new Date().toISOString(),
      key: globalThis.crypto.getRandomValues(new Uint8Array(32)) as Buffer,
    },
    version: 0,
    ledger: emptyCommerce(),
  };
}
let local = session();
export function reset() {
  local = session();
}
export async function pilotRequest(orgId: string, path: string, body?: unknown, signal?: AbortSignal) {
  if (orgId !== "offline" || path !== "commerce" || signal?.aborted) throw new Error("Unknown sample");
  const now = Date.now();
  if (body !== undefined) {
    const cmd = commerceAction.parse(body);
    const { state, event } = applyCommerce(local.ledger, local.version, cmd, local.scope, now);
    if (event) {
      local.version++;
      local.ledger = state;
    }
  }
  return commerceView(local.ledger, local.version, local.scope, true, now);
}
