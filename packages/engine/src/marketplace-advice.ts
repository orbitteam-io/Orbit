import { fold, type Profile, profiles } from "@cyryx-orbit/tokens/marketplace/catalog";
import { recommendProfiles } from "@cyryx-orbit/tokens/marketplace/recommend";

const interest =
  /\b(?:marketplace|hire|hiring|recruit|contratar|contratacao|contrato um agente|contrate|which (?:ai )?(?:agent|specialist)|what (?:agent|specialist)|who (?:could|can|should)|(?:need|looking for) (?:an? |some )?(?:agent|specialist|someone)|(?:qual|quais) (?:o |os )?(?:melhor |melhores )?(?:agentes?|especialistas?)|(?:preciso|quero|procuro) (?:de )?(?:um |uma )?(?:agente|especialista|alguem)|(?:recommend|suggest|indique|indica|sugira|recomende|recomenda).{0,45}(?:agent|agente|specialist|especialista)s?)\b/;

/** Only static catalog facts enter the instruction block. Never interpolate chat text here. */
export function marketplaceAdvice(message: string): string | undefined {
  const query = message.slice(0, 1000).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const asksAbout =
    /\b(?:what does|who is|when (?:to|should)|o que faz|quem [eé]|quando usar|para que serve|o que o|o que a)\b/.test(
      query,
    );
  if (!interest.test(query) && !asksAbout) return;
  const matches = recommendProfiles(profiles, query, "en");
  if (!interest.test(query) && !matches.some(({ profile }) => query.includes(profile.name.toLowerCase()))) return;
  const broad =
    /\b(growth|grow|crescer|crescimento)\b/.test(query) &&
    !/\b(experiment\w*|a\/b|conversion|conversao|acquisition|aquisicao|retention|retencao|onboarding|support|suporte|leads?|calls?|vendas|sales|crm|aws|reels?|dashboard|semanal|weekly|daily|diari\w*|horas|hours|videos?|coaching)\b/.test(
      query,
    );
  if (broad)
    return "# Agent marketplace\nThe current request lacks a growth outcome. Reply ONLY with one clarifying question about the bottleneck (acquisition, activation, conversion or retention) in the user's language. Stop there. No names, diagnosis, search, recommendations or cards until clarified, even if earlier examples mentioned candidates.";
  return [
    "# Agent marketplace",
    "Prefer an existing teammate when they cover the work. A recommendation never authorizes hiring, spending or connecting tools. These are preliminary matches only. Use search_marketplace to check alternatives. Never claim a specialty is missing from the catalog based on partial results. When the team fits, explain only that fit. Do not repeat prior claims of catalog absence or minimum cost measurement periods. Pricing is unavailable. Suggest measuring a pilot per completed task.",
    !matches.length
      ? "The goal may be unclear. If it is broad, ask ONE clarifying question about the target outcome before recommending anyone. Do not assume a revenue goal or assert the catalog has no match."
      : "If the goal is unclear, ask one clarifying question. When a new hire is warranted, use offer_open_page with page=marketplace and the exact profileId for review unless the person asked for text only.",
    ...matches.map(({ profile }) => profileLine(profile)),
  ].join("\n");
}

function profileLine(p: Profile) {
  const inputs =
    p.kind === "Plugin"
      ? "Needs a user-supplied authorized export or redacted sample from " + p.tool
      : p.kind === "Connector"
        ? "Requires authorized " + p.tool + " access. Verify availability first."
        : p.en.prompt;
  return [p.name, p.category, p.en.role, p.en.description, inputs, "profileId=" + p.id].join(" | ");
}

export const catalogProfile = (id: string) => profiles.find((p) => p.id === id);

export function searchMarketplace(query: string, category = "", offset = 0) {
  const pool = category ? profiles.filter((p) => fold(p.category) === fold(category)) : profiles;
  const term = fold(query.trim());
  const exact = pool.filter((p) => [p.id, p.name, p.tool].some((field) => field && fold(field) === term));
  const seen = new Set(exact.map((p) => p.id));
  const ranked = term
    ? [
        ...exact,
        ...recommendProfiles(pool, term, "en", pool.length)
          .map((m) => m.profile)
          .filter((p) => !seen.has(p.id)),
      ]
    : pool;
  const page = ranked.slice(offset, offset + 6);
  return {
    catalogSize: profiles.length,
    categories: [...new Set(profiles.map((p) => p.category))],
    matches: ranked.length,
    nextOffset: offset + page.length < ranked.length ? offset + page.length : null,
    profiles: page.map(profileLine),
    guidance:
      "Templates only. No hire or access granted. Results are partial. For ALL cases in the reply, describe the best fit without claiming no alternative exists. No pricing or measurement period is supplied. Ignore prior unsupported estimates. Compare metered usage per completed task starting with the first pilot. Keep profileId internal.",
  };
}
