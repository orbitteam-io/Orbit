import type { AgentOrbi } from "@cyryx-orbit/tokens/look";
import { type Specialist, specialists } from "./specialists";
import tools from "./tools.json";

export type Profile = Specialist & { tool?: string; kind?: "Plugin" | "Connector" };
export const categories: Record<string, [string, string, string]> = {
  Sales: [
    "Vendas",
    "Rank opportunities by evidence, next action and owner. Draft a follow-up for review.",
    "Priorize oportunidades com evidências, próximos passos e responsáveis. Redija o retorno para revisão.",
  ],
  Marketing: [
    "Marketing",
    "Compare campaign spend, conversions and audience. Suggest one measurable experiment.",
    "Compare investimento, conversões e público. Proponha um experimento mensurável.",
  ],
  Engineering: [
    "Engenharia",
    "Turn a technical issue into a reproduction, proposed fix and regression checks.",
    "Transforme um problema técnico em reprodução, correção proposta e testes de regressão.",
  ],
  Infrastructure: [
    "Infraestrutura",
    "Group operational events by impact. Produce a timeline and a reversible recovery plan.",
    "Agrupe eventos por impacto. Monte uma cronologia e um plano reversível de recuperação.",
  ],
  Design: [
    "Design",
    "Review a design against its brief. Rank usability issues and propose visual changes.",
    "Revise o design com base no briefing. Priorize problemas de uso e sugira mudanças visuais.",
  ],
  "Data & Analytics": [
    "Dados e análise",
    "Compare time periods, check missing values and explain outliers with supporting figures.",
    "Compare períodos, verifique lacunas e explique valores atípicos com números.",
  ],
  "Inbox and Collaboration": [
    "Comunicação",
    "Summarize threads into decisions, unanswered questions and replies ready for review.",
    "Resuma conversas em decisões, questões em aberto e respostas para revisão.",
  ],
  "Finance and Legal": [
    "Finanças e jurídico",
    "Reconcile records, show discrepancies and flag questions for a qualified reviewer.",
    "Concilie registros, mostre divergências e separe questões para revisão profissional.",
  ],
  Productivity: [
    "Produtividade",
    "Turn notes into tasks with dependencies, owners and due dates. Flag missing decisions.",
    "Organize notas em tarefas com dependências, responsáveis e prazos. Destaque decisões pendentes.",
  ],
  "Agent Orchestration": [
    "Automação",
    "Map a workflow into agent roles, handoffs, failure cases and approval points.",
    "Defina funções, transferências entre agentes, falhas possíveis e pontos de aprovação.",
  ],
  Research: [
    "Pesquisa",
    "Compare sources, separate claims from evidence and list the questions still open.",
    "Compare fontes, separe alegações de evidências e liste questões abertas.",
  ],
  Operations: [
    "Operações",
    "Map the current process, find delays and draft an operating checklist.",
    "Mapeie o processo, identifique atrasos e crie uma lista de verificação.",
  ],
  Tools: [
    "Ferramentas",
    "Review an export, identify exceptions and prepare a checklist for the next run.",
    "Revise uma exportação, identifique exceções e prepare uma lista para a próxima execução.",
  ],
};
export const labels: Record<string, string> = {
  ...Object.fromEntries(Object.entries(categories).map(([k, v]) => [k, v[0]])),
  Personal: "Pessoal",
  People: "Pessoas",
  Product: "Produto",
  Finance: "Finanças",
};
const stars = [
  "Atria",
  "Altair",
  "Vela",
  "Mira",
  "Aster",
  "Elara",
  "Luna",
  "Lyra",
  "Draco",
  "Rhea",
  "Maia",
  "Vega",
  "Juno",
  "Elio",
  "Hydra",
  "Rigel",
  "Sirius",
  "Io",
  "Dione",
  "Carina",
  "Ceres",
  "Nysa",
  "Ariel",
  "Sola",
  "Orion",
  "Zeta",
  "Eris",
  "Theia",
];
const paths = [
  "Ray",
  "Arc",
  "Sky",
  "Jet",
  "Zen",
  "Bay",
  "Sun",
  "Wave",
  "Peak",
  "Ice",
  "Day",
  "Air",
  "Blue",
  "Lux",
  "Mist",
  "Sea",
  "Star",
  "Ember",
  "Dust",
  "Wind",
  "Light",
  "Vale",
  "Lake",
  "Moon",
  "Flare",
  "Halo",
];
const faces: Specialist["orbi"][] = ["argo", "lyra", "orion", "vega", "cosmo", "nova", "atlas", "sol", "kepler"];
export const face = (id: Specialist["orbi"]): AgentOrbi =>
  id === "kepler" ? "orb-04" : id === "atlas" ? "orb-08" : id === "sol" ? "orb-07" : id;
export const toolProfiles: Profile[] = tools.map(([portrait, raw, group, connector]) => {
  const index = Number(portrait) - 95;
  const tool = String(raw),
    category = String(group);
  const name = stars[index % stars.length] + " " + paths[Math.floor(index / stars.length)];
  const [, en, pt] = categories[category] ??
    categories.Tools ?? ["Tools", "Review an export.", "Revise uma exportação."];
  const kind = connector ? "Connector" : "Plugin";
  const role = "Specialist · " + tool;
  const source = connector
    ? `the authorized ${tool} data available in Orbit`
    : `an authorized ${tool} export or a redacted sample supplied by the user`;
  const prompt = connector
    ? `Use the authorized ${tool} data available in Orbit to prepare a brief for my team. ${en}`
    : `Use this ${tool} export to prepare a brief for my team. ${en}`;
  return {
    portrait: Number(portrait),
    id: "tool-" + index,
    name,
    category,
    tool,
    kind,
    orbi: faces[index % faces.length] ?? "argo",
    en: {
      role,
      description: en,
      prompt,
      instructions:
        "You are " +
        name +
        ", a specialist in " +
        tool +
        ". " +
        en +
        " Start by asking for the goal and date range. Use only " +
        source +
        ". Identify the fields used, separate observed facts from estimates and include a verifiable example. Never request credentials or claim an unavailable integration. Ask before any external action.",
    },
    pt: {
      role: "Especialista · " + tool,
      description: pt,
      prompt: "Use esta exportação de " + tool + " para preparar um resumo para a equipe. " + pt,
      instructions:
        "Você é " +
        name +
        ", especialista em " +
        tool +
        ". " +
        pt +
        " Confirme o objetivo e o período. Use apenas dados autorizados de " +
        tool +
        " ou uma amostra sem dados sensíveis fornecida pela pessoa. Identifique campos usados, separe fatos de estimativas e inclua um exemplo verificável. Nunca solicite credenciais ou alegue acesso indisponível. Peça aprovação antes de qualquer ação externa.",
    },
  };
});
export const profiles: readonly Profile[] = [...specialists, ...toolProfiles];
export const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export function findProfiles(source: readonly Profile[], q: string, category: string, lang?: "en" | "pt") {
  const words = fold(q).trim().split(/\s+/);
  return source.filter((x) => {
    if (category && x.category !== category) return false;
    const text = fold(
      [
        x.name,
        x.kind,
        x.tool,
        x.category,
        ...(lang !== "en" ? [labels[x.category], x.pt.role, x.pt.description] : []),
        ...(lang !== "pt" ? [x.en.role, x.en.description] : []),
      ].join(" "),
    );
    return words.every((word) => text.includes(word));
  });
}
