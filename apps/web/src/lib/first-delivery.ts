import type { Agent, Message } from "@cyryx-orbit/client";
import { useDms, useFirstDeliveryRow, useMessages } from "@cyryx-orbit/client";
import { createElement, useEffect, useState } from "react";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { useNow } from "@/hooks/useNow";
import { useStreams } from "@/realtime/context";
import { markFirstReply, startedFirstRun } from "./first-reply-time";

/** How long after it fired a delivery with no run seen yet still reads as being made (its run is about to start). */
const STARTING_MS = 60_000;

/**
 * The first agent's first delivery (ADR 0264, addendum of 2026-11-27), the onboarding's last promise: kept by the
 * server when the agent was made, it fires once the workspace has a plan and the agent an AI, as a run in the person's
 * DM with the agent. `working` while that run is live there (or just fired); `done` once its reply landed, marked by the
 * server as the first delivery (`meta.firstDelivery`, with its one-line summary). Null while it waits for a plan or
 * an AI: nothing is on its way yet.
 */
export interface FirstDelivery {
  agent: Agent;
  channelId: string;
  state: "working" | "done" | "check";
  summary: string | null;
}

/** The newest reply of the agent marked as its first delivery, if one landed. */
export function deliveryMessage(
  messages: readonly Message[] | undefined,
  agentId: string,
  runId?: string | null,
): Message | null {
  const marked = (messages ?? []).filter(
    (m) =>
      m.author.type === "agent" &&
      m.author.id === agentId &&
      m.meta?.firstDelivery &&
      (!runId || !m.agentRunId || runId === m.agentRunId),
  );
  return marked[marked.length - 1] ?? null;
}

export function useFirstDelivery(passive = false): FirstDelivery | null {
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const query = useFirstDeliveryRow(org.id);
  const row = query.data ?? null;
  const agent = row ? dir.agents.find((a) => a.id === row.agentId) : undefined;
  const dms = useDms(org.id);
  const channelId =
    (agent && dms.data?.find((d) => d.with.type === "agent" && d.with.id === agent.id)?.channelId) ?? "";
  const messages = useMessages(org.id, channelId, channelId !== "");
  const live = useStreams(
    (s) =>
      agent !== undefined &&
      channelId !== "" &&
      Object.values(s.runs).some(
        (r) =>
          r.agentId === agent.id &&
          r.channelId === channelId &&
          !r.provisional &&
          (!row?.runId || row.runId === r.runId),
      ),
  );
  const landed = agent && row?.firedAt ? deliveryMessage(messages.data, agent.id, row.runId) : null;
  // A missed event must not leave the wizard spinning. Read only, never submit the task again.
  const { refetch: readRow } = query;
  const { refetch: readMessages } = messages;
  const { refetch: readDms } = dms;
  const watch = !passive && !!row?.armedAt && !landed && !live;
  useEffect(() => {
    if (!watch) return;
    const timers = [5000, 15000, 45000, 65000].map((delay) =>
      setTimeout(() => {
        if (document.hidden) return;
        if (!row?.firedAt) void readRow({ cancelRefetch: false });
        else if (!channelId) void readDms({ cancelRefetch: false });
        else void readMessages({ cancelRefetch: false });
      }, delay),
    );
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [watch, channelId, row?.firedAt, readRow, readDms, readMessages]);
  const now = useNow(watch && row?.firedAt ? 5000 : false);
  if (!row || !agent || !row.firedAt) return null;
  if (landed && !live) {
    const said = landed.meta?.firstDelivery as { summary?: unknown } | undefined;
    return { agent, channelId, state: "done", summary: typeof said?.summary === "string" ? said.summary : null };
  }
  const age = now - Date.parse(row.firedAt);
  const recent = age >= -5000 && age < STARTING_MS;
  return {
    agent,
    channelId,
    state: live || (recent && !messages.isError && !dms.isError) ? "working" : "check",
    summary: null,
  };
}

// Continue measuring after someone closes the tour. Subscribe only for a fresh onboarding in this tab.
export function FirstReplyObserver() {
  const { org, me } = useOrg();
  const user = me.user.id;
  const start = startedFirstRun(user, org.id);
  const [expired, setExpired] = useState<number | null>(null);
  useEffect(() => {
    if (!start) return;
    const timer = setTimeout(() => setExpired(start), Math.max(0, start + 3600000 - Date.now()));
    return () => clearTimeout(timer);
  }, [start]);
  return start && start !== expired ? createElement(FirstReplyWatch, { start, stop: setExpired }) : null;
}
function FirstReplyWatch({ start, stop }: { start: number; stop: (start: number) => void }) {
  const { org, me } = useOrg();
  const delivery = useFirstDelivery(true);
  useEffect(() => {
    if (delivery?.state !== "done") return;
    markFirstReply(me.user.id, org.id);
    stop(start);
  }, [delivery?.state, me.user.id, org.id, start, stop]);
  return null;
}
