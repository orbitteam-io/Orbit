import { sql } from "@cyryx-orbit/db";

/** Ids as one Postgres array parameter of `uuid`. */
export const uuidArray = (ids: string[]) => sql`${`{${ids.join(",")}}`}::uuid[]`;

/** Strings as one Postgres array parameter of `text`. */
export const textArray = (values: string[]) => sql`${`{${values.join(",")}}`}::text[]`;
