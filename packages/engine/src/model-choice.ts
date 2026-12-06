import type { Database } from "@cyryx-orbit/db";
import { customModelId, endpointModelId, isAutoModel, parseCustomModel } from "@cyryx-orbit/providers";
import { modelInfoFor, usableCredentialRow } from "./credentials";
import { ValidationError } from "./errors";

/**
 * Which model and key an agent ends up on when it is made or changed (ADR 0146).
 *
 * A workspace key to an endpoint (`custom`) runs only the models its endpoint lists, and has no catalog tiers for
 * Automatic to pick from. So the model an agent asks for is read against the key it will think with:
 *
 * - a model named as the endpoint lists it (`llama-4`) becomes its full id (`custom:<key>:llama-4`);
 * - Automatic on an endpoint key becomes the endpoint's best model (`endpointModelId`: checked ones first);
 * - a catalog model picked alone, while the agent's key is of another provider, leaves that key for the workspace's
 *   default one of the new provider, which is the only key that could run it.
 *
 * Everything else is kept as sent.
 */
export interface ModelChoice {
  model?: string;
  credentialId?: string | null;
}

/** The endpoint's models when `credentialId` is a usable endpoint key of the workspace, else null. */
async function endpointOf(db: Database, orgId: string, credentialId: string | null | undefined) {
  if (!credentialId) return null;
  const key = await usableCredentialRow(db, orgId, credentialId);
  if (key?.provider !== "custom") return null;
  return { id: key.id, models: key.options?.endpoint?.models ?? [] };
}

/** `model` as the agent will store it, on the key `credentialId`: see the rules above. */
async function onKey(db: Database, orgId: string, model: string, credentialId: string | null | undefined) {
  if (parseCustomModel(model)) return model;
  const endpoint = await endpointOf(db, orgId, credentialId);
  if (!endpoint) return model;
  if (isAutoModel(model)) {
    const best = endpointModelId(endpoint.id, endpoint.models);
    if (!best) throw new ValidationError("An endpoint needs at least one model");
    return best;
  }
  return endpoint.models.some((m) => m.id === model) ? customModelId(endpoint.id, model) : model;
}

/** A new agent's model, on the key it is made with. */
export async function modelForNewAgent(db: Database, orgId: string, model: string, credentialId?: string | null) {
  return onKey(db, orgId, model, credentialId);
}

/**
 * What a change to an agent sets of its model and key, from what was sent (`patch`) and what it has (`current`).
 * Returns only the fields to write over the patch.
 */
export async function modelForChange(
  db: Database,
  orgId: string,
  current: { model: string; credentialId: string | null },
  patch: ModelChoice,
): Promise<ModelChoice> {
  const keySent = patch.credentialId !== undefined;
  const key = keySent ? patch.credentialId : current.credentialId;
  let model = patch.model;
  let credentialId = patch.credentialId;

  // A plain model name: an endpoint's when a key came with it, or when no catalog or OpenRouter model has that id (the
  // picker sends endpoint models by their full id, so a known id sent alone is a catalog pick).
  const plain = model !== undefined && !isAutoModel(model) && !parseCustomModel(model);
  if (plain && model && (keySent || !(await modelInfoFor(db, model, orgId)))) {
    model = await onKey(db, orgId, model, key);
  }

  // A catalog model picked alone, on a key of another provider: the key would refuse every turn.
  if (!keySent && model && !isAutoModel(model) && !parseCustomModel(model) && current.credentialId) {
    const [own, info] = await Promise.all([
      usableCredentialRow(db, orgId, current.credentialId),
      modelInfoFor(db, model, orgId),
    ]);
    if (own && info && own.provider !== info.provider) credentialId = null;
  }

  // A key sent alone (the connect flow) or Automatic picked: Automatic on an endpoint key takes one of its models.
  if (keySent || isAutoModel(model)) {
    const wanted = model ?? current.model;
    const settled = await onKey(db, orgId, wanted, credentialId === undefined ? current.credentialId : credentialId);
    if (settled !== wanted) model = settled;
  }

  const out: ModelChoice = {};
  if (model !== patch.model) out.model = model;
  if (credentialId !== patch.credentialId) out.credentialId = credentialId;
  return out;
}
