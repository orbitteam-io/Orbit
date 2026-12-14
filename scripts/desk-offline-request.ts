import type { Feed } from "../apps/web/src/features/master/Desk";
import { pilotRequest as dining } from "./dining-offline-request";

const agents = [
  { id: "luna", name: "Luna", role: "Briefing" },
  { id: "atlas", name: "Atlas", role: "Plano de ação" },
  { id: "nova", name: "Nova", role: "Pauta" },
];
type OfflineRound = {
  id: string;
  at: string;
  tasks: { agentId: string; status: string; text: string; body: string; steps: NonNullable<Feed["run"]>["steps"] }[];
};
const rounds = new Map<string, OfflineRound>();
const cache = new Map<string, Feed>();
const seen = new Map<string, string>();

/** Only classify the user's text. No model, remote tools, inferred deadlines or fabricated decisions. */
export function organize(text: string, id: string) {
  const lines = text
    .trim()
    .split(/(?:\r?\n|;)+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const groups = new Map<string, string[]>();
  for (const line of lines) {
    const key = /^(?:ação|acao|fazer|tarefa|próximo passo|action|todo|responsável)\s*[:–-]/i.test(line)
      ? "Ações"
      : /^(?:decisão|decisao|decision|aprovado|acordo)\s*[:–-]/i.test(line)
        ? "Decisões"
        : /^(?:pendente|pendência|risco|dúvida|questão|aberto)\s*[:–-]/i.test(line) || line.endsWith("?")
          ? "Pendências"
          : "Contexto";
    const points = groups.get(key) ?? [];
    points.push(key === "Contexto" ? line : line.replace(/^[^:–-]{1,18}[:–-]\s*/, "") || line);
    groups.set(key, points);
  }
  const order =
    id === "atlas"
      ? ["Ações", "Pendências", "Decisões", "Contexto"]
      : id === "nova"
        ? ["Pendências", "Contexto", "Ações", "Decisões"]
        : ["Contexto", "Decisões", "Ações", "Pendências"];
  const title = id === "atlas" ? "Plano de ação" : id === "nova" ? "Pauta de reunião" : "Briefing";
  return (
    title +
    "\n\n" +
    order
      .filter((k) => groups.has(k))
      .map(
        (k) =>
          k +
          "\n" +
          groups
            .get(k)
            ?.map((v, i) => (id === "atlas" && k === "Ações" ? "☐ " + v : id === "nova" ? i + 1 + ". " + v : "• " + v))
            .join("\n"),
      )
      .join("\n\n")
  );
}
export async function pilotRequest<T>(orgId: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  if (path === "team") return { agents } as T;
  if (path === "rounds" && !body)
    return { history: [...rounds.values()].reverse().map(({ id, at }) => ({ id, at })) } as T;
  if (path.startsWith("rounds?id=")) {
    const value = rounds.get(path.slice(10));
    if (!value) throw new Error("Pedido indisponível");
    return structuredClone(value) as T;
  }
  if (path === "rounds" && body) {
    const { id, tasks } = body as { id: string; tasks: { agentId: string; text: string }[] };
    if (!rounds.has(id)) {
      const at = new Date().toISOString();
      const replies = await Promise.all(
        tasks.map(async (task) => {
          await pilotRequest(
            orgId,
            "team/" + task.agentId + "/desk",
            { requestId: id + "-" + task.agentId, body: task.text },
            signal,
          );
          const dm = cache.get(task.agentId);
          return { ...task, status: "done", body: dm?.messages.at(-1)?.body ?? "", steps: dm?.run?.steps ?? [] };
        }),
      );
      rounds.set(id, { id, at, tasks: replies });
    }
    return { id, complete: true } as T;
  }
  if (path.startsWith("dining/")) return dining<T>(orgId, path, body, signal);
  const agent = agents.find((a) => path === "team/" + a.id + "/desk");
  if (!agent) throw new Error("Somente simulação.");
  const feed: Feed = cache.get(agent.id) ?? { messages: [], run: null };
  if (!body) return structuredClone(feed) as T;
  const { requestId, body: text } = body as { requestId: string; body: string };
  if (seen.has(requestId)) return { id: seen.get(requestId) } as T;
  const at = new Date().toISOString();
  const reply = organize(text, agent.id);
  const messageId = requestId + "-answer";
  feed.messages.push(
    { mine: true, body: text, at, id: requestId, files: [], runId: null },
    { mine: false, body: reply, at, id: messageId, files: [], runId: requestId },
  );
  feed.messages = feed.messages.slice(-30);
  feed.run = {
    id: requestId,
    trigger: requestId,
    status: "done",
    reply: messageId,
    steps: [
      { seq: 1, kind: "organize", at },
      { seq: 2, kind: "message", at },
    ],
  };
  cache.set(agent.id, feed);
  seen.set(requestId, requestId);
  return { id: requestId, notice: false } as T;
}
