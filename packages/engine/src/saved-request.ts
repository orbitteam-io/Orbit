type RequestTarget = {
  site: string | null;
  targetKind: string;
  name: string;
  codeDigits: number | null;
  username: string | null;
  requestedForUserId: string;
  orgId: string;
};
type Candidate = {
  ownerUserId: string | null;
  orgId: string;
  keyName: string | null;
  kind: string;
  website: string | null;
  username: string | null;
  missing: boolean;
  connectionId: string | null;
  hasValue: boolean;
};

// The card changes access to a built-in personal item, never a team or connected vault's policy.
export function matchesSavedRequest(r: RequestTarget, item: Candidate) {
  if (
    item.orgId !== r.orgId ||
    item.ownerUserId !== r.requestedForUserId ||
    !item.hasValue ||
    item.missing ||
    item.connectionId !== null ||
    r.codeDigits !== null
  )
    return false;
  if (r.targetKind === "env") return !r.site && item.kind === "key" && item.keyName === r.name;
  if (r.targetKind !== "site" || item.kind !== "login" || !r.site || !r.site.startsWith("https://")) return false;
  return item.website === r.site && (!r.username || item.username === r.username);
}
