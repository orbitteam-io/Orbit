import { cutText } from "../../format";
import type { RoutingLine } from "../types";
import { ROUTER_SLICE } from "./rules";

/** One line cut to its share of the slice, an ellipsis marking the cut. */
function capped(line: RoutingLine): RoutingLine {
  const max = ROUTER_SLICE.charsPerMessage;
  return line.body.length > max ? { ...line, body: `${cutText(line.body, max - 1)}…` } : line;
}

/**
 * `lines`, oldest first, cut to `ROUTER_SLICE`: each to its share, then the newest kept while they fit in `chars`
 * (the first that doesn't fit ends it). `first`, the message a reply sits under, always leads.
 */
export function sliced(first: RoutingLine | null, lines: RoutingLine[], chars = ROUTER_SLICE.chars): RoutingLine[] {
  const kept: RoutingLine[] = [];
  let room = chars;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = capped(lines[i] as RoutingLine);
    room -= line.body.length;
    if (room < 0) break;
    kept.push(line);
  }
  kept.reverse();
  return first ? [capped(first), ...kept] : kept;
}

/** A quote reply's `meta.replyTo`, read from the database as text. */
export function replyOf(text: string | null): unknown {
  return text ? JSON.parse(text) : undefined;
}
