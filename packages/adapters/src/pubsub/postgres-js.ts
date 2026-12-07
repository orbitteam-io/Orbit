import type { PgNotifier } from "./kinds";

type PostgresJsClient = {
  listen(channel: string, fn: (payload: string) => void, onlisten?: () => void): Promise<{ unlisten(): Promise<void> }>;
  notify(channel: string, payload: string): Promise<unknown>;
  unsafe?(query: string, params: string[]): Promise<unknown>;
};

type ListenClient = PostgresJsClient & { end(options?: { timeout?: number }): Promise<void> };

/**
 * Adapts a postgres.js client (`createDatabase().client`). With `listenClient` (`createDatabase().listenClient`) the
 * LISTEN runs on a client of its own, which `restart` ends at once, without waiting for an UNLISTEN a dead connection
 * would never answer, so the next LISTEN opens a new connection.
 */
export function postgresJsNotifier(client: PostgresJsClient, listenClient?: (() => ListenClient) | null): PgNotifier {
  let listening: ListenClient | null = null;
  /** Ends the LISTEN's own client without waiting: the next listen makes another. */
  const endListening = async () => {
    const ending = listening;
    listening = null;
    await ending?.end({ timeout: 0 });
  };
  const notifier: PgNotifier = {
    async listen(channel, onPayload, onListen) {
      if (listenClient && listening === null) listening = listenClient();
      const subscription = await (listening ?? client).listen(channel, onPayload, onListen);
      return () => subscription.unlisten();
    },
    async notify(channel, payload) {
      await client.notify(channel, payload);
    },
    async notifyMany(channel, payloads) {
      if (!client.unsafe) {
        for (const payload of payloads) await client.notify(channel, payload);
        return;
      }
      // One statement for the whole batch: `select pg_notify($1, $2), pg_notify($1, $3), …`.
      const calls = payloads.map((_, index) => `pg_notify($1, $${index + 2})`);
      await client.unsafe(`select ${calls.join(", ")}`, [channel, ...payloads]);
    },
  };
  if (listenClient) {
    notifier.restart = endListening;
    notifier.close = endListening;
  }
  return notifier;
}
