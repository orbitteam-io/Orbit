import { profiles } from "@cyryx-orbit/tokens/marketplace/catalog";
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
  return [
    "# Agent marketplace",
    "For agent selection only. Compare the visible team above first. Prefer an existing teammate when they cover the work. Recommend a hire only for a real gap, and explain when it is worthwhile, the expected first deliverable and required inputs. Answer in the person's language.",
    "These are catalog templates, not active teammates. Use only matching names below. If none fits or the goal is unclear, ask one clarifying question. To review a match, direct the person to Agent marketplace and search by its exact name. A recommendation never authorizes hiring, spending or connecting tools.",
    ...matches.map(({ profile: p }) =>
      [
        p.name,
        p.category,
        p.en.role,
        p.en.description,
        p.kind === "Plugin"
          ? "Needs a user-supplied authorized export or redacted sample from " + p.tool
          : p.kind === "Connector"
            ? "Requires authorized " + p.tool + " access. Verify availability first."
            : p.en.prompt,
      ].join(" | "),
    ),
  ].join("\n");
}
