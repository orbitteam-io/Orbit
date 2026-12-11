import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useApi } from "../api/context";
import { keys } from "../api/keys";
import type {
  BrainCaptureInput,
  BrainImportInput,
  BrainNotePatch,
  BrainNoteScope,
  BrainNotesQuery,
  BrainPeriod,
  HandbookStartInput,
} from "./types";

/*
 * React Query hooks for the Second Brain (ADR 0310). Every write reads the brain again (`keys.brain`): a note changes
 * its list, its topics, the constellation and the brief at once. `brain.changed` events do the same (`readBrain`).
 * Errors are the caller's to say, translated by code.
 */

export const useBrainNotes = (orgId: string, query: Omit<BrainNotesQuery, "before"> = {}, enabled = true) => {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: keys.brainNotes(orgId, query),
    queryFn: ({ pageParam }) => api.brain.notes(orgId, { ...query, before: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.more ? last.notes[last.notes.length - 1]?.createdAt : undefined),
    enabled,
  });
};

export const useBrainNote = (orgId: string, noteId: string | null) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.brainNote(orgId, noteId ?? ""),
    queryFn: () => api.brain.note(orgId, noteId ?? ""),
    enabled: !!noteId,
  });
};

export const useBrainTopics = (orgId: string) => {
  const api = useApi();
  return useQuery({ queryKey: keys.brainTopics(orgId), queryFn: () => api.brain.topics(orgId) });
};

export const useBrainTopic = (orgId: string, topicId: string | null) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.brainTopic(orgId, topicId ?? ""),
    queryFn: () => api.brain.topic(orgId, topicId ?? ""),
    enabled: !!topicId,
  });
};

export const useBrainGraph = (orgId: string, enabled = true) => {
  const api = useApi();
  return useQuery({ queryKey: keys.brainGraph(orgId), queryFn: () => api.brain.graph(orgId), enabled });
};

/** The day's or week's brief, written on first read (in `language`). */
export const useBrainBrief = (orgId: string, period: BrainPeriod, language?: string, enabled = true) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.brainBrief(orgId, period),
    queryFn: () => api.brain.brief(orgId, period, language),
    enabled,
    staleTime: 5 * 60_000,
  });
};

export const useRewriteBrainBrief = (orgId: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ period, language }: { period: BrainPeriod; language?: string }) =>
      api.brain.rewriteBrief(orgId, period, language),
    onSuccess: (brief) => qc.setQueryData(keys.brainBrief(orgId, brief.period), brief),
    meta: { silent: true },
  });
};

export const useBrainImports = (orgId: string) => {
  const api = useApi();
  return useQuery({ queryKey: keys.brainImports(orgId), queryFn: () => api.brain.imports(orgId) });
};

/** Every brain read again: lists, topics, the constellation, briefs. */
const useReadBrain = (orgId: string) => {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: keys.brain(orgId) });
};

export const useCaptureNote = (orgId: string) => {
  const api = useApi();
  const readBrain = useReadBrain(orgId);
  return useMutation({
    mutationFn: (input: BrainCaptureInput) => api.brain.capture(orgId, input),
    onSuccess: readBrain,
    meta: { silent: true },
  });
};

export const useUpdateNote = (orgId: string) => {
  const api = useApi();
  const qc = useQueryClient();
  const readBrain = useReadBrain(orgId);
  return useMutation({
    mutationFn: ({ id, ...patch }: BrainNotePatch & { id: string }) => api.brain.update(orgId, id, patch),
    onSuccess: (note) => {
      qc.setQueryData(keys.brainNote(orgId, note.id), note);
      readBrain();
    },
    meta: { silent: true },
  });
};

export const useDeleteNote = (orgId: string) => {
  const api = useApi();
  const readBrain = useReadBrain(orgId);
  return useMutation({
    mutationFn: (noteId: string) => api.brain.remove(orgId, noteId),
    onSuccess: readBrain,
    meta: { silent: true },
  });
};

/** "Make it a page": the note becomes a Handbook page; the Handbook's lists read it again. */
export const useMakePage = (orgId: string) => {
  const api = useApi();
  const qc = useQueryClient();
  const readBrain = useReadBrain(orgId);
  return useMutation({
    mutationFn: ({ noteId, folder }: { noteId: string; folder?: string }) => api.brain.makePage(orgId, noteId, folder),
    onSuccess: async () => {
      await readBrain();
      await qc.invalidateQueries({ queryKey: keys.wiki(orgId) });
    },
    meta: { silent: true },
  });
};

/** "Build with Kepler": starts Kepler on the first Handbook pages; the apps open its DM. */
export const useStartHandbook = (orgId: string) => {
  const api = useApi();
  return useMutation({
    mutationFn: (input: HandbookStartInput) => api.brain.startHandbook(orgId, input),
  });
};

export const useAskBrain = (orgId: string) => {
  const api = useApi();
  return useMutation({
    mutationFn: ({ question, scope }: { question: string; scope?: BrainNoteScope }) =>
      api.brain.ask(orgId, question, scope),
    meta: { silent: true },
  });
};

export const useImportNotes = (orgId: string) => {
  const api = useApi();
  const qc = useQueryClient();
  const readBrain = useReadBrain(orgId);
  return useMutation({
    mutationFn: (input: BrainImportInput) => api.brain.importNotes(orgId, input),
    // A team import is Handbook pages.
    onSuccess: async () => {
      await readBrain();
      await qc.invalidateQueries({ queryKey: keys.wiki(orgId) });
    },
    meta: { silent: true },
  });
};

export const useDeleteImport = (orgId: string) => {
  const api = useApi();
  const qc = useQueryClient();
  const readBrain = useReadBrain(orgId);
  return useMutation({
    mutationFn: (importId: string) => api.brain.removeImport(orgId, importId),
    // A team import is Handbook pages.
    onSuccess: async () => {
      await readBrain();
      await qc.invalidateQueries({ queryKey: keys.wiki(orgId) });
    },
    meta: { silent: true },
  });
};
