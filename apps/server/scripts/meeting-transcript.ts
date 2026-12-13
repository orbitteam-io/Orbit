/**
 * Operator-only, read-only Graph importer. Never mounted as a server route.
 * Accept only a delegated token via an ephemeral pipe from an authorized credential broker.
 * The signed-in person's /me boundary is independent of an installed chat agent.
 * https://learn.microsoft.com/graph/api/onlinemeeting-list-transcripts
 * https://learn.microsoft.com/graph/api/calltranscript-get
 */
import { writeFile } from "node:fs/promises";
import { sha256 } from "@cyryx-orbit/engine";
import { z } from "zod";

const identifier = z
  .string()
  .max(1800)
  .regex(/^[\w+=-][\w+=.-]*$/);
const selection = z
  .object({ meetingId: identifier, callId: identifier, transcriptId: identifier, authorized: z.literal(true) })
  .strict();
const index = z.object({
  value: z
    .array(
      z.object({
        id: identifier,
        meetingId: identifier,
        callId: identifier,
        createdDateTime: z.iso.datetime({ offset: true }),
      }),
    )
    .max(1500),
  "@odata.nextLink": z.string().optional(),
});
type GraphRead = (url: string, init: RequestInit) => Promise<Response>;
type Failure =
  | "unauthorized"
  | "forbidden"
  | "missing"
  | "processing"
  | "ambiguous"
  | "incomplete"
  | "unavailable"
  | "invalid"
  | "oversize";
type Result = { state: Failure } | { state: "ready"; text: string; version: string; recordedAt: string };
const max = 1024 * 1024;
async function bounded(response: Response) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0;
  let result = "";
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      length += next.value.byteLength;
      if (length > max) return null;
      result += decoder.decode(next.value, { stream: true });
    }
    return result + decoder.decode();
  } finally {
    await reader.cancel();
  }
}
function refused(r: Response, listed = false): Failure | null {
  if (r.status === 401) return "unauthorized";
  if (r.status === 403) return "forbidden";
  if (r.status === 202 || r.status === 204 || r.status === 429 || r.status === 503) return "processing";
  if (r.status === 404) return listed ? "processing" : "missing";
  if (r.status !== 200) return "unavailable";
  return null;
}
export async function readTeamsTranscript(input: unknown, token: string, http: GraphRead = fetch): Promise<Result> {
  const chosen = selection.safeParse(input);
  if (!chosen.success || !/^[A-Za-z0-9._~-]{20,16000}$/.test(token)) return { state: "invalid" };
  const { meetingId, callId, transcriptId } = chosen.data;
  const path = `https://graph.microsoft.com/v1.0/me/onlineMeetings/${encodeURIComponent(meetingId)}/transcripts`;
  const read = (url: string, accept: string) =>
    http(url, {
      method: "GET",
      redirect: "error",
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.timeout(12000),
      headers: { Accept: accept, Authorization: `Bearer ${token}` },
    });
  try {
    const response = await read(path, "application/json");
    const blocked = refused(response);
    if (blocked) return { state: blocked };
    const raw = await bounded(response);
    if (raw === null) return { state: "oversize" };
    const rows = index.safeParse(JSON.parse(raw));
    if (!rows.success) return { state: "invalid" };
    const matching = rows.data.value.filter((row) => row.id === transcriptId);
    if (matching.length > 1) return { state: "ambiguous" };
    const row = matching[0];
    if (!row) return { state: rows.data["@odata.nextLink"] ? "incomplete" : "missing" };
    if (row.meetingId !== meetingId || row.callId !== callId) return { state: "invalid" };
    const content = await read(`${path}/${encodeURIComponent(transcriptId)}/content`, "text/vtt");
    const denied = refused(content, true);
    if (denied) return { state: denied };
    const text = await bounded(content);
    if (text === null) return { state: "oversize" };
    if (!text.trim()) return { state: "processing" };
    if (!/^WEBVTT(?:\s|$)/.test(text) || !text.includes("-->")) return { state: "invalid" };
    return { state: "ready", text, version: sha256(text), recordedAt: row.createdDateTime };
  } catch {
    return { state: "unavailable" };
  }
}

if (import.meta.main) {
  const [mode, file, ...extra] = Bun.argv.slice(2);
  if (mode !== "--authorized-export" || !file?.toLowerCase().endsWith(".vtt") || extra.length || process.stdin.isTTY) {
    console.error("Use a credential broker pipe and --authorized-export with a new .vtt destination.");
    process.exitCode = 2;
  } else {
    try {
      const payload = z
        .object({ request: selection, token: z.string() })
        .strict()
        .parse(JSON.parse(await Bun.stdin.text()));
      const result = await readTeamsTranscript(payload.request, payload.token);
      if (result.state === "ready") {
        await writeFile(file, result.text, { flag: "wx", mode: 0o600 });
        console.log(JSON.stringify({ state: result.state, version: result.version, recordedAt: result.recordedAt }));
      } else {
        console.error(result.state);
        process.exitCode = 1;
      }
    } catch {
      console.error("No export completed. Check authorization, input and the new output path.");
      process.exitCode = 1;
    }
  }
}
