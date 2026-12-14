/**
 * Workspace directory pilot (RFC 7643 / RFC 7644). A directory never controls a
 * global Orbit account. It may manage one explicitly mapped membership only.
 */
import { timingSafeEqual } from "node:crypto";
import { holdEvents } from "@cyryx-orbit/adapters";
import { and, eq, inArray, isNull, schema, sql, type Transaction } from "@cyryx-orbit/db";
import {
  announceMembers,
  assertInviting,
  ConflictError,
  ForbiddenError,
  getMembership,
  joinOrganization,
  lockOrgMembers,
  lockWorkspacesOf,
  recordAudit,
  removeMember,
  requireChangePermission,
  revokeInvitation,
  sha256,
} from "@cyryx-orbit/engine";
import { OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import type { AppDeps } from "./context";
import { pilotWorkspace } from "./master-flags";

const USER = "urn:ietf:params:scim:schemas:core:2.0:User";
const GROUP = "urn:ietf:params:scim:schemas:core:2.0:Group";
const CONFIG = "urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig";
const PROTOCOL = "urn:ietf:params:scim:api:messages:2.0:";
const {
  orbitRecords: records,
  users,
  organizationMembers: members,
  orgRoles: roles,
  organizationMemberRoles: assigned,
} = schema;
const opaque = z.string().regex(/^[a-zA-Z0-9._:@-]{1,200}$/);
const external = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const install = z.strictObject({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
  orgId: z.uuid().toLowerCase(),
  ownerId: opaque,
  tokenSha256: z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt: z.iso.datetime(),
  bindings: z
    .array(z.strictObject({ externalId: external, userId: opaque }))
    .min(1)
    .max(500),
  // Directory groups project an approved subset of locally managed custom roles. Never assign one remotely.
  groupIds: z.array(z.uuid().toLowerCase()).max(100).default([]),
});
type Installation = z.infer<typeof install>;
const unique = (v: string[]) => v.length === new Set(v).size;
export function scimInstallations(value?: string): Installation[] {
  if (!value) return [];
  try {
    const list = z.array(install).max(100).parse(JSON.parse(value));
    if (!unique(list.map((i) => i.id)) || !unique(list.map((i) => i.orgId)) || !unique(list.map((i) => i.tokenSha256)))
      return [];
    for (const i of list) {
      if (
        !unique(i.bindings.map((b) => b.userId)) ||
        !unique(i.bindings.map((b) => b.externalId)) ||
        !unique(i.groupIds) ||
        i.bindings.some((b) => b.userId === i.ownerId)
      )
        return [];
    }
    return list.filter((i) => Date.parse(i.expiresAt) > Date.now());
  } catch {
    return [];
  }
}

const email = z.email().max(254).toLowerCase();
const createInput = z
  .strictObject({
    schemas: z.tuple([z.literal(USER)]),
    externalId: external,
    userName: email,
    active: z.boolean().default(true),
    displayName: z.string().max(200).optional(),
    name: z
      .strictObject({
        givenName: z.string().max(200).optional(),
        familyName: z.string().max(200).optional(),
        formatted: z.string().max(300).optional(),
      })
      .optional(),
    emails: z
      .array(z.strictObject({ value: email, primary: z.boolean().optional(), type: z.string().max(50).optional() }))
      .max(1)
      .optional(),
  })
  .refine((v) => !v.emails?.length || v.emails[0]?.value === v.userName);
type Input = z.infer<typeof createInput>;
const activeValue = z.union([
  z.boolean(),
  z
    .string()
    .toLowerCase()
    .pipe(z.enum(["true", "false"]))
    .transform((x) => x === "true"),
]);
const patchInput = z.strictObject({
  schemas: z.tuple([z.literal(PROTOCOL + "PatchOp")]),
  Operations: z.tuple([
    z.union([
      z.strictObject({
        op: z.string().toLowerCase().pipe(z.literal("replace")),
        path: z.string().toLowerCase().pipe(z.literal("active")),
        value: activeValue,
      }),
      z.strictObject({
        op: z.string().toLowerCase().pipe(z.literal("replace")),
        value: z.strictObject({ active: activeValue }),
      }),
    ]),
  ]),
});
class Failure extends Error {
  constructor(
    readonly status: number,
    detail: string,
    readonly scimType?: string,
  ) {
    super(detail);
  }
}
const denied = () => new Failure(403, "This directory action is not authorized.");
const missing = () => new Failure(404, "Resource not found.");
const stale = () => new Failure(412, "Read the current resource and review its version.");
const conflict = () => new Failure(409, "This identity is already managed or changed.", "uniqueness");
function json(value: unknown, status = 200, extra?: Record<string, string>) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/scim+json; charset=utf-8", "Cache-Control": "no-store", ...extra },
  });
}
function error(f: Failure) {
  return json(
    { schemas: [PROTOCOL + "Error"], status: String(f.status), scimType: f.scimType, detail: f.message },
    f.status,
    f.status === 401 ? { "WWW-Authenticate": 'Bearer realm="Orbit SCIM"' } : undefined,
  );
}

type Profile = { externalId: string; userName: string; generation: string | null };
type Entry = { id: string; userId: string; profile: Profile; version: number; created: Date; updated: Date };
const domain = (i: Installation) => "scim:" + i.id;
const scope = (i: Installation) => and(eq(records.orgId, i.orgId), eq(records.area, domain(i)));
const etag = (e: Entry) => 'W/"' + e.id + "." + e.version + '"';
const generation = sql<string>`extract(epoch from ${members.createdAt})::text`;
const base = (url: string, i: Installation) => url.replace(/\/+$/, "") + "/api/scim/v2/" + i.id;
const location = (origin: string, e: Entry) => origin + "/Users/" + e.id;
function asUser(origin: string, e: Entry) {
  return {
    schemas: [USER],
    id: e.id,
    userName: e.profile.userName,
    externalId: e.profile.externalId,
    active: e.profile.generation !== null,
    meta: {
      resourceType: "User",
      created: e.created.toISOString(),
      lastModified: e.updated.toISOString(),
      location: location(origin, e),
      version: etag(e),
    },
  };
}
const sendUser = (origin: string, e: Entry, status = 200) =>
  json(asUser(origin, e), status, { Location: location(origin, e), ETag: etag(e) });

async function current(tx: Transaction, i: Installation) {
  const allowed = new Map(i.bindings.map((b) => [b.userId, b.externalId]));
  const list = await tx
    .select()
    .from(records)
    .where(
      and(scope(i), inArray(records.ownerId, [...allowed.keys()]), sql`${records.data}->>'externalId' is not null`),
    );
  return list.flatMap((r) => {
    const profile = r.data as Profile;
    if (allowed.get(r.ownerId) !== profile.externalId) return [];
    return [{ id: r.key, userId: r.ownerId, profile, version: r.version, created: r.createdAt, updated: r.updatedAt }];
  });
}
async function person(tx: Transaction, id: string) {
  const [u] = await tx
    .select({
      email: users.email,
      verified: users.emailVerified,
      blocked: users.blockedAt,
      deleting: users.deletionDueAt,
    })
    .from(users)
    .where(eq(users.id, id))
    .for("share");
  return u;
}
async function member(tx: Transaction, orgId: string, userId: string) {
  const [m] = await tx
    .select({ role: members.role, outsideOf: members.outsideOf, generation })
    .from(members)
    .where(and(eq(members.orgId, orgId), eq(members.userId, userId)))
    .for("share");
  return m;
}
async function admin(tx: Transaction, i: Installation) {
  if (Date.parse(i.expiresAt) <= Date.now()) throw denied();
  const owner = await person(tx, i.ownerId);
  if (!owner?.verified || owner.blocked || owner.deleting) throw denied();
  const access = await requireChangePermission(tx, i.ownerId, i.orgId, "manage_members");
  if (access.role !== "owner") throw denied();
  return access;
}
async function audit(tx: Transaction, i: Installation, e: Entry, action: string) {
  await recordAudit(tx, {
    orgId: i.orgId,
    actor: { type: "person", id: i.ownerId },
    action: "scim." + action,
    target: { type: "scim_user", id: e.id },
    details: { installation: i.id, version: e.version },
  });
}
async function checkMember(tx: Transaction, i: Installation, id: string) {
  if (id === i.ownerId) throw denied();
  const m = await member(tx, i.orgId, id);
  if (m && (m.role !== "member" || m.outsideOf !== null)) throw denied();
  return m;
}
async function enroll(tx: Transaction, i: Installation, userId: string, userName: string, existing: boolean) {
  const u = await person(tx, userId);
  if (!u?.verified || u.blocked || u.deleting || u.email.toLowerCase() !== userName) throw denied();
  const m = await checkMember(tx, i, userId);
  if (m && !existing) throw conflict();
  if (!m) {
    assertInviting(await admin(tx, i));
    await joinOrganization(tx, i.orgId, userId, "member");
  }
  // The workspace may have changed the default role's permissions.
  const membership = await getMembership(tx, userId, i.orgId);
  if (!membership || membership.permissions.has("administrator") || membership.permissions.has("manage_members"))
    throw denied();
  const enrolled = m ?? (await checkMember(tx, i, userId));
  if (!enrolled) throw denied();
  return enrolled.generation;
}

// Only users explicitly bound in this installation can appear in a projection.
// A local removal does not turn an unrelated later invitation into managed access.
async function visible(tx: Transaction, i: Installation, entries: Entry[]) {
  if (!entries.length) return [];
  const live = await tx
    .select({ id: members.userId, generation, role: members.role, outside: members.outsideOf })
    .from(members)
    .where(
      and(
        eq(members.orgId, i.orgId),
        inArray(
          members.userId,
          entries.map((e) => e.userId),
        ),
      ),
    );
  const byId = new Map(live.map((m) => [m.id, m]));
  return entries.map((e) => {
    const row = byId.get(e.userId);
    if (row && row.generation === e.profile.generation && row.role === "member" && row.outside === null) return e;
    return { ...e, profile: { ...e.profile, generation: null } };
  });
}
async function groups(tx: Transaction, i: Installation, entries: Entry[], origin: string) {
  if (!i.groupIds.length) return [];
  const byId = new Map(entries.filter((e) => e.profile.generation !== null).map((e) => [e.userId, e.id]));
  const rows = await tx
    .select({ id: roles.id, displayName: roles.name })
    .from(roles)
    .where(and(eq(roles.orgId, i.orgId), eq(roles.kind, "custom"), inArray(roles.id, i.groupIds)));
  const links = byId.size
    ? await tx
        .select({ roleId: assigned.roleId, userId: assigned.userId })
        .from(assigned)
        .where(
          and(
            eq(assigned.orgId, i.orgId),
            inArray(assigned.roleId, i.groupIds),
            inArray(assigned.userId, [...byId.keys()]),
          ),
        )
    : [];
  return rows.map((group) => ({
    ...group,
    schemas: [GROUP],
    meta: { resourceType: "Group", location: origin + "/Groups/" + group.id },
    members: links.filter((x) => x.roleId === group.id).map((x) => ({ value: byId.get(x.userId) })),
  }));
}
function list<T extends { id: string; userName?: string; externalId?: string; displayName?: string }>(
  values: T[],
  query: URLSearchParams,
  users: boolean,
) {
  for (const key of query.keys()) {
    if (!["filter", "startIndex", "count"].includes(key) || query.getAll(key).length !== 1)
      throw new Failure(400, "Unsupported query parameter.", "invalidValue");
  }
  const filter = query.get("filter");
  if (filter !== null) {
    const match = /^\s*(userName|externalId|displayName|id)\s+eq\s+"([^"\\]{1,254})"\s*$/i.exec(filter);
    const key = match?.[1]?.toLowerCase();
    const value = match?.[2];
    if (!key || !value || (users && key === "displayname") || (!users && key !== "displayname" && key !== "id"))
      throw new Failure(400, "Unsupported equality filter.", "invalidFilter");
    values = values.filter((v) =>
      key === "id"
        ? v.id === value
        : key === "externalid"
          ? v.externalId === value
          : (key === "username" ? v.userName : v.displayName)?.toLowerCase() === value.toLowerCase(),
    );
  }
  const start = query.get("startIndex") ?? "1";
  const count = query.get("count") ?? "100";
  if (!/^-?\d{1,9}$/.test(start) || !/^-?\d{1,9}$/.test(count))
    throw new Failure(400, "Invalid pagination.", "invalidValue");
  const startIndex = Math.max(1, Number(start)),
    size = Math.max(0, Math.min(100, Number(count)));
  const page = values.sort((a, b) => a.id.localeCompare(b.id)).slice(startIndex - 1, startIndex - 1 + size);
  return json({
    schemas: [PROTOCOL + "ListResponse"],
    totalResults: values.length,
    startIndex,
    itemsPerPage: page.length,
    Resources: page,
  });
}
async function create(tx: Transaction, i: Installation, userId: string, input: Input, origin: string) {
  if (!input.active) throw new Failure(400, "New memberships require active=true.", "invalidValue");
  const [prior] = await tx
    .select({ id: records.key })
    .from(records)
    .where(
      and(
        scope(i),
        sql`(${records.data}->>'externalId'=${input.externalId} OR ${records.data}->>'removed'=${sha256(input.externalId)} OR
    (${records.ownerId}=${userId} AND ${records.data}->>'externalId' IS NOT NULL))`,
      ),
    )
    .limit(1);
  if (prior) throw conflict();
  const joined = await enroll(tx, i, userId, input.userName, true);
  const now = new Date();
  const e: Entry = {
    id: crypto.randomUUID(),
    userId,
    version: 1,
    created: now,
    updated: now,
    profile: { externalId: input.externalId, userName: input.userName, generation: joined },
  };
  await tx.insert(records).values({
    orgId: i.orgId,
    area: domain(i),
    key: e.id,
    ownerId: userId,
    data: e.profile,
    createdAt: now,
    updatedAt: now,
  });
  await audit(tx, i, e, "enrolled");
  return sendUser(origin, e, 201);
}
async function mutate(
  tx: Transaction,
  i: Installation,
  e: Entry,
  active: boolean | null,
  version: string | null,
  origin: string,
  pubsub: AppDeps["adapters"]["pubsub"],
) {
  if (version !== null && version !== etag(e)) throw stale();
  const wasActive = e.profile.generation !== null;
  const m = await checkMember(tx, i, e.userId);
  if (m && m.generation !== e.profile.generation) throw conflict();
  if (wasActive && active === true && !m) throw conflict();
  if (active === wasActive) return sendUser(origin, e);
  // A stale "active" event must never restore a deleted membership. After
  // recovery, require a version for later removals as well.
  if ((active === true || e.version >= 3) && !version) throw stale();
  const joined = active ? await enroll(tx, i, e.userId, e.profile.userName, false) : null;
  if (!active && m) {
    // An unspent invitation from before provisioning must not re-admit a leaver.
    const u = await person(tx, e.userId);
    if (u?.email.toLowerCase() === e.profile.userName) {
      const inv = schema.organizationInvitations;
      const outstanding = await tx
        .select({ id: inv.id })
        .from(inv)
        .where(and(eq(inv.orgId, i.orgId), eq(inv.email, e.profile.userName), isNull(inv.acceptedAt)))
        .for("update");
      for (const invitation of outstanding) await revokeInvitation(tx, i.ownerId, i.orgId, invitation.id);
    }
    await removeMember(tx, i.ownerId, i.orgId, e.userId, { pubsub });
    if (await member(tx, i.orgId, e.userId)) throw conflict();
  }
  const next = { ...e, version: e.version + 1, updated: new Date(), profile: { ...e.profile, generation: joined } };
  const data = active === null ? { removed: sha256(e.profile.externalId) } : next.profile;
  await tx
    .update(records)
    .set({ data, version: next.version, updatedAt: next.updated })
    .where(and(scope(i), eq(records.key, e.id)));
  await audit(tx, i, next, active === null ? "deleted" : active ? "restored" : "deactivated");
  return active === null
    ? new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } })
    : sendUser(origin, next);
}

const discovery = {
  schemas: [CONFIG],
  patch: { supported: true },
  bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
  filter: { supported: true, maxResults: 100 },
  changePassword: { supported: false },
  sort: { supported: false },
  etag: { supported: true },
  authenticationSchemes: [
    { type: "oauthbearertoken", name: "Bearer", description: "Workspace-scoped directory token", primary: true },
  ],
};
function authorize(deps: AppDeps, key: string, authorization: string | null) {
  const i = scimInstallations(deps.config.ORBIT_SCIM_INSTALLATIONS).find((item) => item.id === key);
  const token = /^Bearer ([a-zA-Z0-9._~+/=-]{32,256})$/i.exec(authorization ?? "")?.[1];
  if (!i || !token || !timingSafeEqual(Buffer.from(sha256(token), "hex"), Buffer.from(i.tokenSha256, "hex")))
    throw new Failure(401, "A valid directory token is required.");
  if (!pilotWorkspace(deps.config, i.orgId)) throw missing();
  if (deps.config.NODE_ENV === "production" && !deps.config.PUBLIC_URL.startsWith("https://")) throw denied();
  return i;
}
async function requestBody(req: Request) {
  if (!/^application\/(?:scim\+)?json(?:\s*;|$)/i.test(req.headers.get("Content-Type") ?? ""))
    throw new Failure(415, "Use application/scim+json.");
  try {
    return (await req.json()) as unknown;
  } catch {
    throw new Failure(400, "Invalid JSON.", "invalidSyntax");
  }
}
async function handle(deps: AppDeps, i: Installation, kind: string, id: string | undefined, req: Request) {
  const read = req.method === "GET" || req.method === "HEAD";
  const origin = base(deps.config.PUBLIC_URL, i);
  const isCreate = kind === "Users" && !id && req.method === "POST";
  const isPatch = kind === "Users" && !!id && req.method === "PATCH";
  const isDelete = kind === "Users" && !!id && req.method === "DELETE";
  if (!["Users", "Groups", "ServiceProviderConfig"].includes(kind)) throw missing();
  if (!read && !isCreate && !isPatch && !isDelete) throw new Failure(405, "Method not supported.");
  if (id && !z.uuid().safeParse(id).success) throw missing();
  const url = new URL(req.url);
  if ((!read || id) && url.search) throw new Failure(400, "Unsupported query parameter.", "invalidValue");
  const input = isCreate ? createInput.parse(await requestBody(req)) : undefined;
  const replacement = isPatch ? patchInput.parse(await requestBody(req)).Operations[0].value : null;
  const action = typeof replacement === "object" && replacement !== null ? replacement.active : replacement;
  const target = input ? i.bindings.find((b) => b.externalId === input.externalId)?.userId : undefined;
  if (input && !target) throw denied();
  const held = holdEvents(deps.adapters.pubsub);
  const result = await deps.db.transaction(async (tx) => {
    if (!read) {
      // Account deletion locks a person's workspaces first. Preserve that order on provisioning.
      if (target) await lockWorkspacesOf(tx, target);
      if (id && action === true) {
        const [prior] = await tx
          .select({ userId: records.ownerId })
          .from(records)
          .where(and(scope(i), eq(records.key, id)));
        if (prior) await lockWorkspacesOf(tx, prior.userId);
      }
    }
    await lockOrgMembers(tx, i.orgId);
    await admin(tx, i);
    if (kind === "ServiceProviderConfig" && !id) return json(discovery);
    if (input && target) return create(tx, i, target, input, origin);
    const entries = await current(tx, i);
    if (!read) {
      const entry = entries.find((e) => e.id === id);
      if (!entry) throw missing();
      return mutate(tx, i, entry, action, req.headers.get("If-Match"), origin, held.pubsub);
    }
    const selected = await visible(tx, i, entries);
    if (kind === "Groups") {
      const available = await groups(tx, i, selected, origin);
      if (!id) return list(available, url.searchParams, false);
      const group = available.find((g) => g.id === id);
      if (!group) throw missing();
      return json(group);
    }
    if (kind !== "Users") throw missing();
    if (!id)
      return list(
        selected.map((e) => asUser(origin, e)),
        url.searchParams,
        true,
      );
    const entry = selected.find((e) => e.id === id);
    if (!entry) throw missing();
    return sendUser(origin, entry);
  });
  if (!read) {
    // Clear any read that raced the membership transaction, then release the original events.
    await announceMembers(held.pubsub, i.orgId);
    await held.flush();
  }
  return result;
}
export function scimRoutes(deps: AppDeps) {
  const app = new OpenAPIHono();
  app.use(
    "/*",
    bodyLimit({ maxSize: 32 * 1024, onError: () => error(new Failure(413, "Directory payload is too large.")) }),
  );
  app.all("/:installation/:kind/:id?", async (c) => {
    try {
      const i = authorize(deps, c.req.param("installation"), c.req.header("authorization") ?? null);
      if (!(await deps.adapters.rateLimiter.consume("scim:" + i.orgId, { limit: 240, windowMs: 60_000 })).allowed)
        throw new Failure(429, "Too many directory requests.");
      return await handle(deps, i, c.req.param("kind"), c.req.param("id"), c.req.raw);
    } catch (err) {
      if (err instanceof Failure) return error(err);
      if (err instanceof z.ZodError)
        return error(new Failure(400, "Unsupported or malformed resource.", "invalidValue"));
      if (err instanceof ForbiddenError) return error(denied());
      if (err instanceof ConflictError) return error(conflict());
      return error(new Failure(500, "Directory request could not be completed."));
    }
  });
  return app;
}
