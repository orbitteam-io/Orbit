import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import type { Database } from "../src/client";
import * as schema from "../src/schema";
import { tracingLogger, trackTransactions } from "../src/trace";

/** Reopen the test DB with its outbox intact. Never connect to a database server. */
export async function snapshotQueue(db: Database): Promise<Blob> {
  const client = (db as unknown as { $client: PGlite }).$client;
  if (!(client instanceof PGlite)) throw new Error("Expected in-memory PGlite");
  return client.dumpDataDir("none");
}

export function restoreQueue(image: Blob) {
  const client = new PGlite({ extensions: { vector }, loadDataDir: image });
  const db = trackTransactions(drizzle(client, { schema, casing: "snake_case", logger: tracingLogger }));
  return { db: db as unknown as Database, close: () => client.close() };
}
