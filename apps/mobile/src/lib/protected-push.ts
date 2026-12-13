import { settingUp } from "@cyryx-orbit/client/lib/guards";
import { isSafeId } from "../features/shared/logic";
import type { PushData } from "./push-payload";

export const protectedPush = (data: PushData) =>
  data.kind === "approval" || Boolean(data.approvalId) || data.kind?.startsWith("device.") === true;

interface Session {
  user: { id: string };
  organizations: readonly { id: string; role?: string; onboarding?: unknown; standing?: { state: string } }[];
}

/** An alert is a pointer. Only a foreground, freshly confirmed session may follow it. */
export async function canOpenProtectedPush(
  data: PushData,
  readSession: () => Promise<Session | null>,
  stillHere: () => boolean,
) {
  if (!stillHere() || !isSafeId(data.orgId)) return false;
  if (data.kind === "approval" || data.approvalId) {
    if (data.kind !== "approval" || !isSafeId(data.approvalId)) return false;
  }
  if (data.requestId && !isSafeId(data.requestId)) return false;
  if (data.phoneId && !isSafeId(data.phoneId)) return false;
  try {
    const me = await readSession();
    if (!stillHere() || !me || (data.user && data.user !== me.user.id)) return false;
    const org = me.organizations.find((o) => o.id === data.orgId);
    return Boolean(org && !settingUp(org) && org.standing?.state !== "suspended");
  } catch {
    return false;
  }
}
