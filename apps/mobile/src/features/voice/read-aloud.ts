import { useAuthConfig } from "@cyryx-orbit/client";
import { readAloudLanguage, readAloudUrl } from "@cyryx-orbit/client/lib/read-aloud";
import { useTranslation } from "react-i18next";
import { appHeaders, lastCookie } from "@/lib/auth";
import { serverUrl } from "@/lib/server";
import { playingId, startingId, startPlayback, stopPlayback } from "./playback";

/**
 * Listen on an agent's reply (ADR 0273), on the app's one player (`playback.ts`): what is read goes on with the
 * system's controls, as a voice message does, and another sound stops it.
 */

const idOf = (messageId: string) => `listen:${messageId}`;

/** The language Listen asks the server for, or null where it has no voice for the app's (no Listen then). */
export function useListenLanguage(): string | null {
  const { i18n } = useTranslation();
  return readAloudLanguage(i18n.language, useAuthConfig().data?.readAloud);
}

/** This message is being read (or about to be). */
export const isListening = (messageId: string) => playingId() === idOf(messageId) || startingId() === idOf(messageId);

/** Reads an agent's message aloud, or stops it when it is the one being read. */
export function toggleListen(
  orgId: string,
  messageId: string,
  language: string,
  says: { title: string; artist?: string },
  onError: () => void,
) {
  if (isListening(messageId)) {
    stopPlayback();
    return;
  }
  void startPlayback({
    id: idOf(messageId),
    source: { uri: readAloudUrl(orgId, messageId, language, serverUrl()), headers: appHeaders(lastCookie()) },
    durationMs: 0,
    from: 0,
    speed: 1,
    onError,
    nowPlaying: says,
  });
}
