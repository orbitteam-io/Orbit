/**
 * Outside HTML and text made safe to read (ADR 0117). The pieces live in `outside-text/`: invisible
 * characters, disguised markers, character references, hidden elements and the HTML-to-text converter.
 */

export { replaceDisguised } from "./outside-text/disguise";
export { decodeEntities } from "./outside-text/entities";
export { dropHidden } from "./outside-text/hidden";
export { cleanOutside, hasInvisible } from "./outside-text/invisible";
export { htmlToText } from "./outside-text/to-text";
