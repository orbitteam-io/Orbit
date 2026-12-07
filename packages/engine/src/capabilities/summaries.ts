import { capabilityKeys, groupName } from "./groups";

const NOTHING = "conversation only";

const named = (scopes: string[]) => capabilityKeys(scopes).map((key) => groupName({ scope: key }));

/** What a set of scopes allows in a few words ("Files (Drive), GitHub"), told to other agents. */
export function summarizeScopes(scopes: string[]) {
  const groups = named(scopes);
  return groups.length === 0 ? NOTHING : groups.join(", ");
}

/**
 * What an agent's grants allow, in words, for the router ("Sentry, Files (Drive)"). Built-in scopes go by group, a
 * connection by its label (its grant is `connector:*` or `tool:…`, which names nothing), and `*` is every tool of the
 * organization with the connections it reaches. A denial adds nothing.
 */
export function summarizeGrants(rows: { scope: string; connectionLabel: string | null }[], orgConnections: string[]) {
  const labels = new Set<string>();
  const scopes: string[] = [];
  let all = false;
  for (const { scope, connectionLabel } of rows) {
    if (scope.startsWith("deny:")) continue;
    if (connectionLabel) labels.add(connectionLabel);
    else if (scope === "*") all = true;
    else if (!scope.startsWith("tool:") && !scope.startsWith("connector:")) scopes.push(scope);
  }
  const parts = named(scopes);
  if (all) {
    const apps = new Set([...orgConnections, ...labels]);
    const reach = apps.size === 0 ? "" : ` (${[...apps].join(", ")})`;
    parts.unshift(`every tool of the organization${reach}`);
  } else parts.push(...labels);
  return parts.length === 0 ? NOTHING : [...new Set(parts)].join(", ");
}
