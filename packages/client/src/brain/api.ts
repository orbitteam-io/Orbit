import { enc, type Requester, type UploadOptions } from "../api/http";
import type {
  BrainAnswer,
  BrainBrief,
  BrainCaptureInput,
  BrainGraph,
  BrainImport,
  BrainImportInput,
  BrainNote,
  BrainNotePage,
  BrainNotePatch,
  BrainNoteScope,
  BrainNotesQuery,
  BrainPeriod,
  BrainTopic,
  BrainTopicDetail,
  HandbookStart,
  HandbookStartInput,
} from "./types";

/** The Second Brain (ADR 0310), `/api/app/organizations/{orgId}/brain/…`. */
export interface BrainApi {
  notes(orgId: string, query?: BrainNotesQuery): Promise<BrainNotePage>;
  note(orgId: string, noteId: string): Promise<BrainNote>;
  /** Keep a note, a link, or a message of a conversation. */
  capture(orgId: string, input: BrainCaptureInput): Promise<BrainNote>;
  update(orgId: string, noteId: string, patch: BrainNotePatch): Promise<BrainNote>;
  remove(orgId: string, noteId: string): Promise<void>;
  /** "Make it a page": the note becomes a Handbook page (in `folder`, else the Inbox). */
  makePage(orgId: string, noteId: string, folder?: string): Promise<{ slug: string; title: string }>;
  /** "Build with Kepler": the answers go to Kepler, who drafts the first Handbook pages in the person's DM. */
  startHandbook(orgId: string, input: HandbookStartInput): Promise<HandbookStart>;
  topics(orgId: string): Promise<{ topics: BrainTopic[] }>;
  topic(orgId: string, topicId: string): Promise<BrainTopicDetail>;
  graph(orgId: string): Promise<BrainGraph>;
  ask(orgId: string, question: string, scope?: BrainNoteScope): Promise<BrainAnswer>;
  brief(orgId: string, period: BrainPeriod, language?: string): Promise<BrainBrief>;
  /** Write the brief again, with what was kept since. */
  rewriteBrief(orgId: string, period: BrainPeriod, language?: string): Promise<BrainBrief>;
  imports(orgId: string): Promise<{ imports: BrainImport[] }>;
  importNotes(orgId: string, input: BrainImportInput, upload?: UploadOptions): Promise<BrainImport>;
  removeImport(orgId: string, importId: string): Promise<void>;
}

const queryOf = (q: Record<string, string | number | undefined>) => {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") params.set(k, String(v));
  const text = params.toString();
  return text ? `?${text}` : "";
};

export function createBrainApi(
  request: Requester,
  files: { upload<T>(path: string, form: FormData, upload?: UploadOptions): Promise<T> },
): BrainApi {
  const base = (orgId: string) => `/api/app/organizations/${enc(orgId)}/brain`;
  return {
    notes: (orgId, query = {}) => request<BrainNotePage>(`${base(orgId)}/notes${queryOf({ ...query })}`),
    note: (orgId, noteId) => request<BrainNote>(`${base(orgId)}/notes/${enc(noteId)}`),
    capture: (orgId, input) => request<BrainNote>(`${base(orgId)}/notes`, { json: input }),
    update: (orgId, noteId, patch) =>
      request<BrainNote>(`${base(orgId)}/notes/${enc(noteId)}`, { method: "PATCH", json: patch }),
    remove: (orgId, noteId) => request<void>(`${base(orgId)}/notes/${enc(noteId)}`, { method: "DELETE" }),
    makePage: (orgId, noteId, folder) =>
      request<{ slug: string; title: string }>(`${base(orgId)}/notes/${enc(noteId)}/page`, { json: { folder } }),
    startHandbook: (orgId, input) => request<HandbookStart>(`${base(orgId)}/handbook-start`, { json: input }),
    topics: (orgId) => request<{ topics: BrainTopic[] }>(`${base(orgId)}/topics`),
    topic: (orgId, topicId) => request<BrainTopicDetail>(`${base(orgId)}/topics/${enc(topicId)}`),
    graph: (orgId) => request<BrainGraph>(`${base(orgId)}/graph`),
    ask: (orgId, question, scope) => request<BrainAnswer>(`${base(orgId)}/ask`, { json: { question, scope } }),
    brief: (orgId, period, language) => request<BrainBrief>(`${base(orgId)}/brief${queryOf({ period, language })}`),
    rewriteBrief: (orgId, period, language) =>
      request<BrainBrief>(`${base(orgId)}/brief`, { json: { period, language } }),
    imports: (orgId) => request<{ imports: BrainImport[] }>(`${base(orgId)}/imports`),
    importNotes: (orgId, input, upload) => {
      const form = new FormData();
      form.append("source", input.source);
      form.append("scope", input.scope);
      form.append("name", input.name);
      for (const file of input.files) form.append("file", file, file.name);
      return files.upload<BrainImport>(`${base(orgId)}/imports`, form, upload);
    },
    removeImport: (orgId, importId) => request<void>(`${base(orgId)}/imports/${enc(importId)}`, { method: "DELETE" }),
  };
}
