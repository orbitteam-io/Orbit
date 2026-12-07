import { and, type Database, desc, type Executor, eq, isNull, schema } from "@cyryx-orbit/db";
import {
  cheapModelOf,
  ensureOpenRouterModels,
  isKnownModel,
  modelInfo,
  ProviderError,
  routerModelOf,
} from "@cyryx-orbit/providers";
import { caches } from "../cache";
import type { ModelGateway } from "../gateway";

const { organizationSettings, providerCredentials } = schema;

/** Providers tried for a small model after the default key's, fastest and cheapest first. */
const SMALL_MODEL_ORDER = ["anthropic", "openai", "deepseek", "gemini", "zai", "minimax", "commandcode", "openrouter"];

/** A key that isn't revoked, of the organization. */
const liveKeyOf = (orgId: string) => and(eq(providerCredentials.orgId, orgId), isNull(providerCredentials.revokedAt));

/** The providers the organization holds a live key of. */
export async function orgKeyProviders(db: Executor, orgId: string): Promise<Set<string>> {
  const rows = await db
    .selectDistinct({ provider: providerCredentials.provider })
    .from(providerCredentials)
    .where(liveKeyOf(orgId));
  return new Set(rows.map((row) => row.provider));
}

/**
 * The provider of an organization's own model calls: its default key's, else its newest key's, else Anthropic (the
 * platform key). It is also what an agent on "Automático" without a key of its own picks from. Cached with the
 * default keys; `invalidateDefaults` drops it on any key or settings change.
 */
export async function orgModelProvider(db: Executor, orgId: string): Promise<string> {
  return (await caches.credentials.getOrLoad(`${orgId}:default:@provider`, async () => {
    const [byDefault] = await db
      .select({ provider: providerCredentials.provider })
      .from(organizationSettings)
      .innerJoin(providerCredentials, eq(providerCredentials.id, organizationSettings.defaultCredentialId))
      .where(and(eq(organizationSettings.orgId, orgId), isNull(providerCredentials.revokedAt)));
    if (byDefault?.provider) return byDefault.provider;
    const [newest] = await db
      .select({ provider: providerCredentials.provider })
      .from(providerCredentials)
      .where(liveKeyOf(orgId))
      .orderBy(desc(providerCredentials.createdAt))
      .limit(1);
    return newest?.provider ?? "anthropic";
  })) as string;
}

/**
 * The small model that routes and judges for an organization (ADR 0074 §2), or null. In order: its own
 * `router_model` while that provider has a key; the routing pick (`routerModelOf`, or `perProvider`'s) of its
 * default key's provider; then of each other provider it has a key of, in `SMALL_MODEL_ORDER`; then the server's own
 * Claude key. Never Kimi, whose cheapest model always thinks. No key is decrypted. Cached with the default keys
 * (`invalidateDefaults`).
 */
export async function smallModelFor(
  deps: { db: Executor; gateway: Pick<ModelGateway, "hasModelCredential"> },
  orgId: string,
  perProvider: Record<string, string> = {},
): Promise<string | null> {
  return (await caches.credentials.getOrLoad(`${orgId}:default:@router`, async () => {
    const pickOf = (provider: string) => {
      const own = perProvider[provider];
      return own && modelInfo(own)?.provider === provider ? own : routerModelOf(provider);
    };
    const reachable = async (model: string | null | undefined) =>
      model ? deps.gateway.hasModelCredential({ orgId, model, credentialId: null }) : false;
    const [settings] = await deps.db
      .select({ model: organizationSettings.routerModel })
      .from(organizationSettings)
      .where(eq(organizationSettings.orgId, orgId));
    const keys = await orgKeyProviders(deps.db, orgId);
    if (keys.has("openrouter")) await ensureOpenRouterModels();
    // Its own model only while it can be priced: one OpenRouter no longer lists, or hasn't listed yet, is passed over.
    const own = settings?.model;
    if (own && isKnownModel(own) && (await reachable(own))) return own;
    const order = new Set([await orgModelProvider(deps.db, orgId), ...SMALL_MODEL_ORDER]);
    for (const provider of order) {
      const model = pickOf(provider);
      if (keys.has(provider) && (await reachable(model))) return model;
    }
    // Last, the server's own Claude key (Orbit Cloud's platform key).
    const platform = pickOf("anthropic");
    return (await reachable(platform)) ? platform : null;
  })) as string | null;
}

/**
 * The cheap model for an organization's own calls (summaries, reflection): the one set for its default key's provider
 * (or its newest key's), else that provider's cheap model in the catalog. OpenRouter's comes with its list: until it
 * is read, an outage the caller waits out, never Claude, which is another key.
 */
export async function cheapModelForOrg(db: Database, orgId: string, perProvider: Record<string, string>) {
  const provider = await orgModelProvider(db, orgId);
  if (provider === "openrouter") await ensureOpenRouterModels();
  const model = perProvider[provider] ?? cheapModelOf(provider);
  if (model) return model;
  if (provider === "openrouter") throw new ProviderError("could not reach provider", true);
  return perProvider.anthropic ?? "claude-haiku-5-5";
}
