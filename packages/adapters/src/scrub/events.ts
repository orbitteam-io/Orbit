/**
 * What an error report may carry, from the server and the web app alike (GDPR, LGPD): the error and its stack, the
 * release, the route as a pattern and pseudonymous internal ids. Never emails, names, IP addresses, cookies, auth
 * headers, request or response bodies, message or mail content, tool inputs or outputs, prompts, model output, file
 * contents or tokens.
 */

import type { Breadcrumb, Event, Exception } from "@sentry/core";
import { pathPattern, urlPattern } from "./paths";
import { scrubText } from "./text";

/** Breadcrumb data a report keeps: where a request or navigation went and how it ended, never what it carried. */
const KEPT_CRUMB_DATA = ["method", "status_code", "url", "from", "to"] as const;

/** Console lines may hold anything and never go; a click keeps its element, not its labels. */
export function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb | null {
  if (crumb.category === "console") return null;
  const data: Record<string, unknown> = {};
  for (const key of KEPT_CRUMB_DATA) {
    const value = crumb.data?.[key];
    if (value !== undefined) data[key] = key !== "method" && typeof value === "string" ? urlPattern(value) : value;
  }
  let message = crumb.message === undefined ? undefined : scrubText(crumb.message);
  if (message && crumb.category?.startsWith("ui.")) message = message.replace(/\[[^\]]*\]/g, "");
  return { ...crumb, message, data };
}

/** Request headers a report keeps: which browser sent it. */
const KEPT_HEADERS = new Set(["user-agent"]);

/** Tags holding our own ids, kept as they are: a person's is 32 random characters, which reads as a token. */
const ID_TAGS = new Set(["org_id", "user_id", "agent_id", "run_id", "machine_id", "job_id", "request_id", "error_id"]);

/** An exception with its message scrubbed and its frames' local variables dropped. */
function scrubException(value: Exception): Exception {
  const copy: Exception = { ...value };
  if (value.value) copy.value = scrubText(value.value);
  const frames = value.stacktrace?.frames;
  if (frames) copy.stacktrace = { ...value.stacktrace, frames: frames.map(({ vars: _vars, ...frame }) => frame) };
  return copy;
}

/**
 * A scrubbed copy of a report. The event given stays as it came, and every exception and frame is the copy's own:
 * the SDK keeps the last event it let through, the one `beforeSend` got, to recognize a repeat; scrubbed in place, a
 * repeat would no longer match it and would be sent again.
 */
export function scrubEvent<T extends Event>(event: T): T {
  const { request, user, contexts, tags, exception } = event;
  const clean = { ...event };
  if (request) {
    const headers = Object.entries(request.headers ?? {}).filter(([name]) => KEPT_HEADERS.has(name.toLowerCase()));
    clean.request = {
      method: request.method,
      url: request.url === undefined ? undefined : urlPattern(request.url),
      ...(headers.length > 0 ? { headers: Object.fromEntries(headers) } : {}),
    };
  }
  clean.user = user?.id === undefined ? undefined : { id: user.id };
  for (const dropped of ["server_name", "extra", "sdkProcessingMetadata"] as const) delete clean[dropped];
  if (clean.message) clean.message = scrubText(clean.message);
  if (clean.logentry) clean.logentry = { message: clean.logentry.message && scrubText(clean.logentry.message) };
  if (clean.transaction) clean.transaction = pathPattern(clean.transaction);
  if (exception?.values) clean.exception = { ...exception, values: exception.values.map(scrubException) };
  if (clean.breadcrumbs) clean.breadcrumbs = clean.breadcrumbs.flatMap((crumb) => scrubBreadcrumb(crumb) ?? []);
  if (contexts) {
    const { response: _response, ...kept } = contexts;
    if (kept.device) {
      const { name: _name, ...device } = kept.device;
      kept.device = device;
    }
    clean.contexts = kept;
  }
  if (tags) {
    clean.tags = Object.fromEntries(
      Object.entries(tags).map(([key, value]) => [
        key,
        typeof value === "string" && !ID_TAGS.has(key) ? scrubText(value) : value,
      ]),
    );
  }
  return clean;
}

/** What every reporting SDK starts with: nothing personal, no traces, every event and breadcrumb scrubbed. */
export const REPORT_OPTIONS = {
  sendDefaultPii: false,
  tracesSampleRate: 0,
  beforeSend: scrubEvent,
  beforeBreadcrumb: scrubBreadcrumb,
};
