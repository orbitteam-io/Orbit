import type { Profile } from "./catalog";

export type Recommendation = {
  profile: Profile;
  score: number;
  evidence: string[];
};

const fold = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

const words = (value: string) => fold(value).match(/[a-z0-9][a-z0-9+#]*(?:[.-][a-z0-9]+)*/g) ?? [];
const ignored = new Set([
  "desejo",
  "does",
  "doesnt",
  "our",
  "someone",
  "would",
  "who",
  "best",
  "use",
  "to",
  "can",
  "my",
  "anyone",
  "recommend",
  "suggest",
  "looking",
  "want",
  "an",
  "do",
  "kepler",
  "what",
  "is",
  "orbit",
  "you",
  "how",
  "alguem",
  "pro",
  "pra",
  "de",
  "na",
  "no",
  "da",
  "os",
  "ao",
  "um",
  "que",
  "quero",
  "quem",
  "indica",
  "indique",
  "recomenda",
  "recomende",
  "melhor",
  "pode",
  "minha",
  "meu",
  "ajudar",
  "contratacao",
  "em",
  "com",
  "mais",
  "about",
  "agent",
  "agents",
  "ajuda",
  "agente",
  "agentes",
  "como",
  "for",
  "from",
  "help",
  "me",
  "need",
  "hire",
  "para",
  "please",
  "preciso",
  "qual",
  "quais",
  "contratar",
  "contrate",
  "that",
  "the",
  "this",
  "which",
  "should",
  "uma",
  "with",
]);

const intents: Record<string, readonly string[]> = {
  grow: ["growth", "marketing", "acquisition", "conversion", "experiment"],
  growing: ["growth", "marketing", "acquisition", "conversion", "experiment"],
  growth: ["experiment", "acquisition", "conversion", "marketing"],
  crescer: ["crescimento", "marketing", "aquisicao", "conversao", "experimento"],
  crescimento: ["experimento", "aquisicao", "conversao", "marketing"],
  aquisicao: ["acquisition", "growth", "crescimento"],
  acquisition: ["aquisicao", "growth", "conversion"],
  conversao: ["conversion", "growth", "crescimento"],
  conversion: ["conversao", "growth", "acquisition"],
  experiment: ["experimento", "test", "hypothesis"],
  experiments: ["experiment", "experimento", "tests", "hypothesis"],
  experimento: ["experiment", "teste", "hipotese"],
  experimentos: ["experiment", "experimento", "testes", "hipotese"],
  coaching: ["coach", "conversation", "calls", "evidence"],
  treinamento: ["coaching", "coach", "conversas", "calls"],
  transcricoes: ["transcript", "calls", "evidence"],
  calls: ["conversation", "transcript", "coaching"],
  customer: ["cliente", "support", "suporte"],
  cliente: ["customer", "support", "suporte"],
  service: ["support", "response", "customer"],
  suporte: ["support", "atendimento"],
  atendimento: ["support", "suporte"],
  support: ["atendimento", "suporte"],
  vendas: ["sales", "vendas"],
  prospeccao: ["outbound", "leads", "prospecting"],
  prospecting: ["outbound", "prospects"],
  vendasb2b: ["outbound", "sales"],
  lead: ["pipeline", "outbound", "prospecting"],
  leads: ["lead", "pipeline", "outbound", "prospecting"],
  videos: ["video"],
  reels: ["short-form", "clip", "video"],
  relatorios: ["reporting", "reports"],
  sell: ["sales", "pipeline", "lead", "prospect", "revenue", "crm"],
  vender: ["sales", "pipeline", "lead", "prospect", "revenue", "crm"],
  campaign: ["marketing", "campaign", "content", "audience", "seo"],
  campanha: ["marketing", "campaign", "content", "audience", "seo"],
  code: ["engineering", "code", "developer", "debug", "software"],
  codigo: ["engineering", "code", "developer", "debug", "software"],
  design: ["design", "brand", "interface", "visual", "ux"],
  data: ["data", "analytics", "analysis", "dashboard", "metric"],
  dados: ["data", "analytics", "analysis", "dashboard", "metric"],
  finance: ["finance", "accounting", "budget", "invoice", "legal"],
  financeiro: ["finance", "accounting", "budget", "invoice", "legal"],
  research: ["research", "evidence", "source", "experiment"],
  pesquisa: ["research", "evidence", "source", "experiment"],
  operations: ["operations", "process", "workflow", "checklist"],
  operacoes: ["operations", "process", "workflow", "checklist"],
  email: ["inbox", "collaboration", "email", "reply", "message"],
};

const unique = <T>(items: readonly T[]) => [...new Set(items)];

/** A deterministic, local catalog ranker. It never hires, runs, or grants an agent access. */
export function recommendProfiles(
  profiles: readonly Profile[],
  need: string,
  lang: "en" | "pt" = "en",
  limit = 3,
): Recommendation[] {
  const query = unique(words(need.slice(0, 1000)).filter((word) => word.length > 1 && !ignored.has(word))).slice(0, 32);
  if (!query.length || limit <= 0) return [];
  const tokens = unique([
    ...query,
    ...query.flatMap((word) => (Object.hasOwn(intents, word) ? (intents[word] ?? []) : [])),
  ]);
  const request = ` ${words(need.slice(0, 1000)).join(" ")} `;
  const matches = (phrase: string) => {
    const normalized = words(phrase).join(" ");
    return normalized.length > 1 && request.includes(` ${normalized} `);
  };
  const results: Recommendation[] = [];
  for (const profile of profiles) {
    const copy = profile[lang];
    const exactTool = !!profile.tool && matches(profile.tool);
    const normalizedName = words(profile.name).join(" ");
    const deliberateName =
      request.trim() === normalizedName ||
      request.includes(` about ${normalizedName} `) ||
      request.includes(` called ${normalizedName} `) ||
      request.includes(` named ${normalizedName} `) ||
      request.includes(` does ${normalizedName} `) ||
      request.includes(` is ${normalizedName} `);
    const exactName = matches(profile.name) && (words(profile.name).length > 1 || deliberateName);
    const role = new Set(words(`${profile.en.role} ${profile.pt.role}`));
    const category = new Set(words(profile.category));
    const detail = new Set(words(`${profile.en.description} ${profile.pt.description}`));
    const example = new Set(words(`${copy.prompt} ${copy.instructions}`));
    const tool = new Set(words(profile.tool ?? ""));
    let score = (exactTool ? 120 + words(profile.tool ?? "").length * 12 : 0) + (exactName ? 90 : 0);
    const evidence: string[] = [];
    for (const token of tokens) {
      const weight = query.includes(token) ? 2 : 1;
      if (role.has(token)) {
        score += 9 * weight;
        evidence.push(copy.role);
      }
      if (category.has(token)) {
        score += 5 * weight;
        evidence.push(profile.category);
      }
      if (detail.has(token)) {
        score += 4 * weight;
        evidence.push(copy.description);
      }
      if (example.has(token)) score += weight;
      if (profile.tool && tool.has(token)) {
        score += 6 * weight;
        evidence.push(profile.tool);
      }
    }
    const supportNeed = query.some((token) => ["support", "suporte", "atendimento"].includes(token));
    if (supportNeed && role.has("support")) score += 30;
    const callCoachingNeed =
      tokens.some((token) => ["coaching", "coach", "treinamento"].includes(token)) &&
      tokens.some((token) => ["calls", "call", "transcript", "transcricoes"].includes(token));
    if (callCoachingNeed && role.has("coach") && (example.has("transcript") || example.has("transcricao"))) score += 40;
    if (exactTool && profile.tool) evidence.unshift(profile.tool);
    if (exactName) {
      evidence.unshift(copy.role);
      if (request.trim() === words(profile.name).join(" ")) score += 500;
    }
    if (!evidence.length) continue;
    // Prefer a general specialist unless the request actually names a tool.
    if (profile.tool && !exactTool && !exactName) {
      const categoryMatch = tokens.filter((token) => category.has(token));
      score *= categoryMatch.length >= 2 ? 0.85 : 0.4;
    }
    results.push({ profile, score, evidence: unique(evidence).slice(0, 2) });
  }
  return results.sort((a, b) => b.score - a.score).slice(0, limit);
}
