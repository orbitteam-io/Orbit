import { z } from "zod";
import { isOrigin, optionalUrl, optionalWholeNumber, splitList, wholeNumber, wholeNumberUpTo } from "./kinds";

/* The server process: where it listens, what it serves, how it holds up under load. */

export const serverVars = {
  NODE_ENV: {
    schema: z.enum(["development", "test", "production"]).default("development"),
    description: "Which mode the server runs in. Every real deployment uses `production`.",
    section: "Server",
    example: "production",
  },
  HOST: {
    schema: z.string().default("0.0.0.0"),
    description: "The network interface the HTTP server listens on.",
    section: "Server",
  },
  PORT: {
    schema: wholeNumberUpTo(1, 65535, 3000),
    description: "The port for HTTP and WebSocket traffic.",
    section: "Server",
  },
  PUBLIC_URL: {
    schema: z.url().default("http://localhost:3000"),
    description:
      "The address people open this server at, with no trailing slash. Sign-in callbacks and invitation links are built from it, and it is the browser origin the server trusts.",
    section: "Server",
    example: "https://chat.example.com",
  },
  EXTRA_TRUSTED_ORIGINS: {
    schema: splitList((entry) => entry.trim().replace(/\/+$/, "")).pipe(
      z
        .array(
          z.string().refine(isOrigin, "must be an http or https origin such as https://chat.example.com, with no path"),
        )
        .optional(),
    ),
    description:
      "More addresses this server is opened at, separated by commas (`http://192.168.0.10:3000`, `https://orbit.tail1234.ts.net`). Besides `PUBLIC_URL`, which is always trusted, these may sign in, save and open the app's WebSockets. Each is an http or https origin (host and port, no path); a trailing slash is ignored. Unset (default): only `PUBLIC_URL`.",
    section: "Server",
    example: "http://192.168.0.10:3000,https://orbit.tail1234.ts.net",
  },
  LANDING_URL: {
    schema: optionalUrl(),
    description:
      "The address of Orbit's own website (its landing page), with no trailing slash. Setting it opens the waiting lists for the product and for the partner program: that origin and its `www.` twin, on the same scheme, may call `/api/waitlist` and `/api/partners/waitlist` (never from the http page of an https site), and the confirmation email links back there. With the bot check on, a token made by that site counts for these lists alone. Unset: no waiting lists.",
    section: "Server",
    example: "https://orbitteam.io",
  },
  APP_VERSION: {
    schema: z
      .string()
      .regex(/^[\w.+-]{1,64}$/, "must be a version such as 2026.10.31.4")
      .optional(),
    description:
      "The version of this deployment: error reports are filed under it, and `GET /api/instance` and `/api/health` give it as `version`. `deploy/deploy.sh` writes it into the image from its second argument. Unset (default): the server's built-in version.",
    section: "Server",
    example: "2026.10.31.4",
  },
  // The apps keep the same default as PUBLIC_SOURCE_URL in packages/client/src/lib/about.ts.
  SOURCE_URL: {
    schema: z.url().default("https://github.com/CyryxLabs/Orbit"),
    description:
      "Where the server's source code lives, passed on to older apps that still ask for it. Since ADR 0274 no app displays it.",
    section: "Server",
    example: "https://github.com/your-org/your-fork",
  },
  WEB_DIR: {
    schema: z.string().default("./public"),
    description:
      "The folder holding the built web app. When it exists the server serves it; when it doesn't, only the API runs.",
    section: "Server",
  },
  FONTS_DIR: {
    schema: z.string().optional(),
    description:
      "The folder of fonts used by live files (ADR 0220), as built by `scripts/fonts/build.py` (the image sets it). It is served at `/api/fonts/*` and used to measure text, draw pictures and embed fonts in PDFs. Unset: the font catalog is still offered, and the apps and exports use system fonts.",
    section: "Server",
  },
  SHUTDOWN_DELAY_MS: {
    schema: wholeNumberUpTo(0, 5_000, 0),
    description:
      "After SIGTERM, how long the server keeps answering while `/api/health` reports 503, before it stops accepting requests. Behind a reverse proxy that health-checks and retries, set it longer than the check's interval (2000 for a check every second): the proxy then stops sending traffic here and hands it to the next instance instead of failing it. 0 (default): stop accepting requests right away.",
    section: "Server",
  },
  LOAD_SHED_EVENT_LOOP_MS: {
    schema: wholeNumber(0, 500),
    description:
      "Load shedding by event loop delay. While the p99 delay of the last 5 seconds is above this many milliseconds, the process counts as overloaded: new WebSocket connections and the apps' reads (`GET /api/app/*`, not pages a person opens) get a 503 with a `Retry-After` of 5 to 15 seconds rather than a long queue. `/api/health` then says `overloaded` while still answering 200, and `/api/health?load=1` answers 503, for a proxy that health-checks several app processes (never with a single process, which it would take down). Writes, sign-in and sockets already open keep working. 0: off.",
    section: "Server",
  },
  LOAD_SHED_DB_WAIT_MS: {
    schema: wholeNumber(0, 2_000),
    description:
      "Load shedding by database wait. While a `select 1` takes longer than this many milliseconds, counting the wait for one of the `DATABASE_POOL_MAX` connections, the process counts as overloaded (see `LOAD_SHED_EVENT_LOOP_MS`). 0: off.",
    section: "Server",
  },
  LOAD_SHED_MAX_SOCKETS: {
    schema: wholeNumber(0, 4_000),
    description:
      "Load shedding by open sockets. With this many of the apps' sockets open in one process it counts as overloaded (see `LOAD_SHED_EVENT_LOOP_MS`): new ones are refused until some close and, behind a proxy, land on another process. One person holds at most 50 per process. 0: no limit.",
    section: "Server",
  },
  OUTBOX_MAX_IN_FLIGHT: {
    schema: wholeNumber(1, 48),
    description:
      "How many background jobs one process runs at a time next to its requests: agent runs, routines, routing a message, notifications, emails. Agent runs mostly wait on their model or computer, so this can sit well above the CPU count. A job uses a database connection only while it reads or writes (`DATABASE_POOL_MAX`). In native mode (`orbit-server` with its built-in database: one process, one connection) the default is 16, 4 of them quick (`OUTBOX_QUICK_SLOTS`).",
    section: "Server",
  },
  OUTBOX_QUICK_SLOTS: {
    schema: wholeNumber(0, 12),
    description:
      "How many of `OUTBOX_MAX_IN_FLIGHT` are kept for quick jobs alone (routing a message, notifications, pushes, emails, search indexing), so these never queue behind agent runs and routines, which may take the rest at most. Must be lower than `OUTBOX_MAX_IN_FLIGHT`. 0: no reserved slots.",
    section: "Server",
  },
  OUTBOX_MAX_IN_FLIGHT_CEILING: {
    schema: optionalWholeNumber(1),
    description:
      "The most jobs one process ever runs at a time. While jobs wait for a slot (a burst of routines, a busy hour), the slots double every 30 seconds starting from `OUTBOX_MAX_IN_FLIGHT`: agent runs up to what half the process's memory holds (about 4 MB each while waiting), quick jobs up to 4 per database connection (`DATABASE_POOL_MAX`). They shrink again once nothing waits. After a restart, agent runs already waiting start gradually over the first minute. Unset (default): 8 jobs per database connection (160 with 20). Set it equal to `OUTBOX_MAX_IN_FLIGHT` for fixed slots. With the built-in database the slots never grow.",
    section: "Server",
  },
  SERVER_ROLE: {
    schema: z.enum(["all", "worker"]).default("all"),
    description:
      "This process's job. `all` (default): serve the app and its API, and run background jobs. `worker`: run jobs only (agent runs, routines, notifications, emails; pushes stay with the app, which knows who has it open) and answer nothing over HTTP but `/api/health` on `PORT`. When the log keeps saying jobs wait for a slot, add a process with `SERVER_ROLE=worker` and the same settings: every process on the database shares the jobs, workspaces taking turns. Processes that start together take turns migrating; a worker can leave that to the app (`RUN_MIGRATIONS_ON_BOOT=false`). Needs PostgreSQL, not the built-in database.",
    section: "Server",
  },
} as const;

export const databaseVars = {
  DATABASE_URL: {
    schema: z
      .string()
      .regex(
        /^(postgres(ql)?:\/\/|pglite:\/\/\/)/,
        "must be a postgres:// or postgresql:// URL, or pglite:/// and an absolute folder",
      ),
    description:
      "How to reach PostgreSQL (version 15 or newer, with the `vector` extension available). Managed databases that require TLS need `?sslmode=require`. Native mode (`orbit-server`, no Docker) sets `pglite:///<folder>`: the built-in database, kept in that folder, for a single process.",
    section: "Database",
    example: "postgres://orbit:password@db.example.com:5432/orbit?sslmode=require",
    secret: true,
  },
  DATABASE_POOL_MAX: {
    schema: wholeNumber(1, 20),
    description:
      "The most database connections one process opens, shared by its requests and its jobs (`OUTBOX_MAX_IN_FLIGHT`). Allow one or more for every 4 job slots (12 for the default 48), or the server warns at start. Times the number of processes, keep it under the database's `max_connections`.",
    section: "Database",
  },
  RUN_MIGRATIONS_ON_BOOT: {
    schema: z.stringbool().default(true),
    description:
      "Apply pending database migrations when the server starts. Turn it off only when migrations run as a separate deployment step.",
    section: "Database",
  },
} as const;

export const secretVars = {
  ORBIT_SECRET: {
    schema: z.string().min(32, "must be at least 32 characters. Generate one with `openssl rand -base64 48`"),
    description:
      "The master secret. Sessions are signed with keys derived from it, and so is the key that encrypts stored provider credentials (model providers' API keys). Make one with `openssl rand -base64 48`. **Change it and stored credentials can no longer be read.** Keep a backup.",
    section: "Security",
    example: "<output of openssl rand -base64 48>",
    secret: true,
  },
} as const;
