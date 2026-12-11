/** The Second Brain (ADR 0310), as `/api/app/organizations/{orgId}/brain/*` answers. */

export type BrainNoteScope = "personal" | "team";
export type BrainNoteKind = "note" | "link" | "message" | "file" | "voice" | "email" | "import";
export type BrainVia = "app" | "chat" | "agent" | "extension" | "phone" | "import";
export type BrainTopicKind = "topic" | "person" | "project";
export type BrainPeriod = "day" | "week";
export type BrainImportSource = "notion" | "obsidian" | "google_docs" | "files";

export interface BrainTopicRef {
  id: string;
  kind: BrainTopicKind;
  name: string;
}

export interface BrainNote {
  id: string;
  scope: BrainNoteScope;
  kind: BrainNoteKind;
  via: BrainVia;
  title: string;
  /** The first 400 characters in a list; whole when read alone. */
  body: string;
  url: string | null;
  summary: string;
  topics: BrainTopicRef[];
  organized: boolean;
  mine: boolean;
  canEdit: boolean;
  source: { messageId?: string; channelId?: string; artifactId?: string; agentId?: string; path?: string };
  importId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BrainNotePage {
  notes: BrainNote[];
  more: boolean;
}

export interface BrainNotesQuery {
  scope?: BrainNoteScope;
  topicId?: string;
  importId?: string;
  q?: string;
  before?: string;
  limit?: number;
}

export interface BrainCaptureInput {
  scope?: BrainNoteScope;
  title?: string;
  body?: string;
  url?: string | null;
  via?: "app" | "phone";
  message?: { channelId: string; messageId: string };
}

export interface BrainNotePatch {
  title?: string;
  body?: string;
  url?: string | null;
  scope?: BrainNoteScope;
}

export interface BrainTopic extends BrainTopicRef {
  scope: BrainNoteScope;
  notes: number;
}

export interface BrainTopicDetail extends BrainTopic {
  related: (BrainTopicRef & { notes: number })[];
}

export interface BrainGraph {
  topics: BrainTopic[];
  links: { from: string; to: string; notes: number }[];
  notes: number;
}

/** A Handbook page an answer read. */
export interface BrainPageSource {
  slug: string;
  title: string;
  folder: string;
  excerpt: string;
  updatedAt: string;
}

/** The Handbook pages first, numbered [1]…, then the notes, numbered after them. */
export interface BrainAnswer {
  answer: string | null;
  pages: BrainPageSource[];
  sources: BrainNote[];
  used: number[];
  reason: "no_ai" | "busy" | "nothing" | null;
}

export interface BrainBriefLine {
  text: string;
  kind: "new" | "back" | "next";
  notes: { id: string; title: string }[];
  /** Handbook pages the line speaks of. */
  pages: { slug: string; title: string }[];
}

export interface BrainBrief {
  period: BrainPeriod;
  day: string;
  lines: BrainBriefLine[];
  via: "ai" | "plain";
  createdAt: string;
}

export interface BrainImport {
  id: string;
  source: BrainImportSource;
  name: string;
  scope: BrainNoteScope;
  notes: number;
  skipped: number;
  createdAt: string;
}

export interface BrainImportInput {
  source: BrainImportSource;
  scope: BrainNoteScope;
  name: string;
  files: (Blob & { name: string })[];
}

/** The questions "Build with Kepler" asks, in order (`HANDBOOK_QUESTIONS` on the server). Each answer is optional. */
export const HANDBOOK_QUESTIONS = ["what", "customers", "work", "tools", "first"] as const;
export type HandbookQuestion = (typeof HANDBOOK_QUESTIONS)[number];

export interface HandbookStartInput {
  answers: Partial<Record<HandbookQuestion, string>>;
  website?: string | null;
}

/** Kepler's DM, where it drafts the first pages. */
export interface HandbookStart {
  channelId: string;
  agentId: string;
}
