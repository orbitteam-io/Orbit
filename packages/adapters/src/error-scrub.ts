/**
 * Error reports and problem-report log lines with personal data and credentials taken out. The parts live in
 * `scrub/`; the web app scrubs its reports with this same file.
 */

export { REPORT_OPTIONS, scrubBreadcrumb, scrubEvent } from "./scrub/events";
export { type KnownLabel, LOG_LINE_MAX, scrubLogLine } from "./scrub/log-line";
export { pathPattern, urlOrigin, urlPattern } from "./scrub/paths";
export { scrubText } from "./scrub/text";
