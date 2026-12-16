import { newClientId } from "@cyryx-orbit/client";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useRef, useState } from "react";
import type { Caller } from "./orbi-call";

export type CallRecord = {
  id: string;
  participants: { agentId: string; name: string }[];
  startedAt: string;
  endedAt: string;
  turnCount: number;
};
export type CallTurn = {
  turnId: string;
  agentId: string;
  question: string;
  answer: string | null;
  status: "pending" | "answered" | "interrupted";
  createdAt: string;
};
export type CallScope = { orgId: string; channelId: string; userId: string };
type Page = { calls: CallRecord[]; next?: string | null };
type Request =
  | { op: "list"; before?: string }
  | { op: "start"; id: string; targets: string[]; allowApi: boolean }
  | { op: "read" | "end" | "pulse" | "delete"; id: string };
export const recordKey = ({ orgId, userId, channelId }: CallScope) =>
  ["private-orbi-calls", orgId, userId, channelId] as const;

export async function callRecord<T>(scope: CallScope, body: Request, signal?: AbortSignal): Promise<T> {
  const res = await fetch("/api/app/organizations/" + encodeURIComponent(scope.orgId) + "/lens/calls", {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, channelId: scope.channelId }),
    signal,
    keepalive: body.op === "end" || body.op === "delete",
  });
  if (!res.ok) throw new Error("Call record unavailable");
  return res.json();
}

export function useCallRecords(scope: CallScope, enabled: boolean) {
  const list = useInfiniteQuery({
    queryKey: recordKey(scope),
    enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => callRecord<Page>(scope, { op: "list", before: pageParam }, signal),
    getNextPageParam: (last) => last.next ?? undefined,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
  const calls = enabled && !list.isError ? (list.data?.pages.flatMap((page) => page.calls).reverse() ?? []) : [];
  return { calls, more: list.hasNextPage, loading: list.isFetchingNextPage, older: () => void list.fetchNextPage() };
}

// Start explicitly, outside effects. Each mounted room owns at most one accepted call.
export function useCallSession(scope: CallScope, lost: () => void) {
  const client = useQueryClient();
  const [connecting, setConnecting] = useState(false);
  const [failed, setFailed] = useState(false);
  const active = useRef<string | null>(null);
  const pending = useRef<string | null>(null);
  const stopPulse = useRef<() => void>(() => {});
  const onLost = useRef(lost);
  const closing = useRef<string | null>(null);
  const mounted = useRef(false);
  const end = async (id: string) => {
    closing.current = id;
    try {
      await callRecord(scope, { op: "end", id });
      await client.invalidateQueries({ queryKey: recordKey(scope) });
      closing.current = null;
      if (mounted.current) setFailed(false);
    } catch {
      if (mounted.current) setFailed(true);
    }
  };
  function finish() {
    stopPulse.current();
    const id = active.current;
    active.current = null;
    if (id) void end(id);
  }
  const dispose = useRef(finish);
  useLayoutEffect(() => {
    dispose.current = finish;
    onLost.current = lost;
  });
  useLayoutEffect(() => {
    mounted.current = true;
    const leave = () => {
      pending.current = null;
      const live = !!active.current;
      dispose.current();
      if (live && mounted.current) onLost.current();
    };
    window.addEventListener("pagehide", leave);
    return () => {
      mounted.current = false;
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, []);
  async function connect(members: Caller[], allowApi: boolean, ready: () => void, fail: () => void) {
    if (pending.current || active.current) return;
    const id = newClientId();
    pending.current = id;
    setConnecting(true);
    try {
      await callRecord(scope, { op: "start", id, targets: members.map((m) => m.target), allowApi });
      if (pending.current !== id || !mounted.current || document.visibilityState === "hidden") {
        // The user closed the room before admission. Never publish a completed record.
        void callRecord(scope, { op: "delete", id }).catch(() => {});
        if (mounted.current) fail();
        return;
      }
      active.current = id;
      const heartbeat = () => {
        void callRecord(scope, { op: "pulse", id }).catch(() => {
          if (active.current === id) {
            finish();
            onLost.current();
          }
        });
      };
      heartbeat();
      const pulse = window.setInterval(heartbeat, 30000);
      stopPulse.current = () => window.clearInterval(pulse);
      ready();
    } catch {
      if (mounted.current) fail();
    } finally {
      if (pending.current === id) pending.current = null;
      if (mounted.current) setConnecting(false);
    }
  }
  return {
    active,
    connecting,
    connect,
    finish,
    failed,
    retry: () => {
      if (closing.current) void end(closing.current);
    },
  };
}
