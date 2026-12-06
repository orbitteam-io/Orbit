import { z } from "zod";
import { sentryDsn } from "./kinds";
import { absolutePath } from "./storage";

/* What leaves the server about itself: the usage report, problem reports, logs, error reports, heap snapshots. */

export const usageReportVars = {
  TELEMETRY: {
    schema: z
      .stringbool()
      .transform((on) => (on ? "on" : "off") as "on" | "off")
      .default("off"),
    description:
      "Off by default. `on` sends Orbit anonymous usage statistics once a day: counts such as people, agents, machine sizes, AI tokens used, how much data agents' browsers send and receive, and how fast the apps open and run. Never messages, files, names or sites. `off` stops it whatever the switch in Settings → General says (where the installation's owner can also turn it off). `docker compose run --rm orbit telemetry` shows exactly what would be sent (https://orbitteam.io/docs/install-on-a-server#data).",
    section: "Usage report",
  },
  TELEMETRY_URL: {
    schema: z.url().default("https://telemetry.orbitteam.io/v1/report"),
    description: "Where the usage report is posted, as JSON.",
    section: "Usage report",
  },
  PROBLEM_REPORT_URL: {
    schema: z.union([z.literal("off"), z.url()]).default("off"),
    description:
      "Where Send a report delivers a report that someone chose to send after reading it in full (versions, which settings are set, what failed, recent log lines; never messages, pages, names or keys). It goes even with `TELEMETRY=off`, since a person pressed Send. `off` (default): the button only copies the report.",
    section: "Usage report",
  },
  INSTALL_MODE: {
    schema: z.enum(["docker", "native", "desktop"]).optional(),
    description:
      "How this server was installed, as the usage report gives it: `docker`, `native` or `desktop`. The desktop app sets it, and `orbit-server` (no Docker) does when it is unset. Unset: `docker` inside a container, otherwise `native`.",
    section: "Usage report",
  },
} as const;

export const observabilityVars = {
  LOG_LEVEL: {
    schema: z.enum(["debug", "info", "warn", "error"]).default("info"),
    description: "The lowest level of log line written to stdout.",
    section: "Observability",
  },
  LOG_FORMAT: {
    schema: z.enum(["json", "gcp"]).default("json"),
    description:
      "The shape of each log line. json: time, level and msg. gcp: time, severity and message, which is what Google Cloud Logging reads.",
    section: "Observability",
  },
  SENTRY_DSN: {
    schema: sentryDsn().optional(),
    description:
      "Send this server's errors to a Sentry-compatible server: the DSN of a project there. A report holds the error, its stack, the release and internal ids, never message content, emails, IP addresses, cookies or tokens (https://orbitteam.io/docs/install-on-a-server#data). Unset (default): no reports, and the reporting code isn't even loaded.",
    section: "Observability",
    example: "https://<key>@errors.example.com/1",
    secret: true,
  },
  SENTRY_WEB_DSN: {
    schema: sentryDsn().optional(),
    description:
      "The same for the web and desktop apps: each browser that opens this server receives this DSN (a browser DSN is public by design) and reports its own errors to it. Unset (default): browsers report nothing and load no reporting code.",
    section: "Observability",
    example: "https://<key>@errors.example.com/2",
  },
  SENTRY_MOBILE_DSN: {
    schema: sentryDsn().optional(),
    description:
      "The same for the phone app, so its reports go to a project of their own. Unset (default): the phone app reports to `SENTRY_WEB_DSN`, or nowhere without it.",
    section: "Observability",
    example: "https://<key>@errors.example.com/3",
  },
  SENTRY_ENVIRONMENT: {
    schema: z.string().min(1).max(64).default("production"),
    description: "The environment error reports are filed under, such as `production` or `staging`.",
    section: "Observability",
  },
  HEAP_SNAPSHOT_MB: {
    schema: z.coerce.number().int().min(64).optional(),
    description:
      "When a process's JavaScript heap grows past this many MiB, it writes one heap snapshot to `HEAP_SNAPSHOT_DIR` (once per process start) so you can see what holds the memory. Writing pauses the process for seconds to minutes and needs about as much memory again as the heap, so keep it well below the process's memory limit. The file holds the whole process memory in clear (decrypted keys, sessions, messages) and only the server's user can read it: delete it once you've looked. No process writes one while the folder already holds 3. Unset (default): never.",
    section: "Observability",
    example: "3072",
  },
  HEAP_SNAPSHOT_DIR: {
    schema: absolutePath(),
    description:
      "The absolute path of the folder `HEAP_SNAPSHOT_MB` writes to; in a container, use a mounted volume, or the snapshot disappears with the container. Unset: the system's temporary folder.",
    section: "Observability",
    example: "/data/heap",
  },
} as const;
