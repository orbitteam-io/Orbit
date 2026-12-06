/**
 * Scripts that run inside a shared tab, in a world of the extension's own (the page's scripts never see them or the
 * refs they keep). Each function is sent as its source text, so it must not use anything outside its own body.
 * Shared by every driver (ADR 0277 §1): the debugger protocol runs them in an isolated world, a content script runs
 * them as they are.
 */

export interface PageSnapshot {
  snapshot: string;
  url: string;
  title: string;
  refs: Record<string, { role: string; name: string }>;
}

/**
 * The page as text, one node per line, two spaces of indent per level, an element the agent can act on carrying a
 * ref: `- button "Post" [ref=e4]`, the shape the screen layer reads (ADR 0054, `observeSnapshot`). The refs stay in
 * this world until the next look.
 */
export function pageSnapshot(maxLines: number): PageSnapshot {
  const KEY = Symbol.for("orbit.refs");
  const refs = new Map<string, Element>();
  (window as unknown as Record<symbol, unknown>)[KEY] = refs;
  const info: Record<string, { role: string; name: string }> = {};
  const lines: string[] = [];
  let count = 0;
  let full = false;

  const ACTS = new Set([
    "button",
    "link",
    "textbox",
    "searchbox",
    "checkbox",
    "radio",
    "combobox",
    "listbox",
    "option",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "tab",
    "switch",
    "slider",
    "spinbutton",
    "treeitem",
  ]);
  // Containers worth a line of their own: what an element sits in reads as its place ("the Delete in the dialog").
  const KEEP = new Set([
    "dialog",
    "alertdialog",
    "form",
    "navigation",
    "main",
    "list",
    "listitem",
    "table",
    "row",
    "cell",
    "columnheader",
    "rowheader",
    "heading",
    "article",
    "menu",
    "menubar",
    "tablist",
    "tabpanel",
    "toolbar",
    "img",
    "region",
    "group",
    "alert",
    "status",
  ]);
  // Their name comes from their own words: nothing inside them gets a line.
  const LEAF = new Set([
    "button",
    "link",
    "heading",
    "option",
    "menuitem",
    "tab",
    "img",
    "checkbox",
    "radio",
    "switch",
  ]);

  const squash = (s: string) => s.replace(/\s+/g, " ").trim();
  const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  const quote = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

  function implicitRole(el: Element): string {
    const tag = el.tagName.toLowerCase();
    switch (tag) {
      case "a":
        return el.hasAttribute("href") ? "link" : "";
      case "button":
      case "summary":
        return "button";
      case "select":
        return (el as HTMLSelectElement).multiple || (el as HTMLSelectElement).size > 1 ? "listbox" : "combobox";
      case "option":
        return "option";
      case "textarea":
        return "textbox";
      case "input": {
        const type = ((el as HTMLInputElement).type || "text").toLowerCase();
        if (type === "hidden") return "";
        if (type === "checkbox") return "checkbox";
        if (type === "radio") return "radio";
        if (type === "range") return "slider";
        if (type === "number") return "spinbutton";
        if (type === "search") return "searchbox";
        if (["button", "submit", "reset", "image"].includes(type)) return "button";
        return "textbox";
      }
      case "h1":
      case "h2":
      case "h3":
      case "h4":
      case "h5":
      case "h6":
        return "heading";
      case "nav":
        return "navigation";
      case "main":
        return "main";
      case "form":
        return "form";
      case "ul":
      case "ol":
        return "list";
      case "li":
        return "listitem";
      case "table":
        return "table";
      case "tr":
        return "row";
      case "td":
        return "cell";
      case "th":
        return "columnheader";
      case "dialog":
        return "dialog";
      case "article":
        return "article";
      case "img":
        return (el as HTMLImageElement).alt ? "img" : "";
      default:
        if ((el as HTMLElement).isContentEditable && !(el.parentElement as HTMLElement | null)?.isContentEditable) {
          return "textbox";
        }
        return "";
    }
  }

  function roleOf(el: Element): string {
    const explicit = (el.getAttribute("role") || "").trim().split(/\s+/)[0] || "";
    if (explicit && explicit !== "presentation" && explicit !== "none" && explicit !== "generic") return explicit;
    return implicitRole(el);
  }

  function hidden(el: Element): boolean {
    if ((el as HTMLElement).hidden || el.getAttribute("aria-hidden") === "true") return true;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return true;
    return false;
  }

  function textOf(el: Element): string {
    const t = (el as HTMLElement).innerText ?? el.textContent ?? "";
    return squash(t);
  }

  function labelOf(el: Element): string {
    const id = el.getAttribute("id");
    if (id) {
      const label = document.querySelector(`label[for="${CSS.escape(id)}"]`);
      if (label) return textOf(label);
    }
    const wrap = el.closest("label");
    return wrap ? textOf(wrap) : "";
  }

  function nameOf(el: Element, role: string): string {
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const words = by
        .split(/\s+/)
        .map((id) => document.getElementById(id))
        .filter((x): x is HTMLElement => !!x)
        .map(textOf)
        .join(" ");
      if (words.trim()) return squash(words);
    }
    const aria = el.getAttribute("aria-label");
    if (aria?.trim()) return squash(aria);
    const tag = el.tagName.toLowerCase();
    if (tag === "img") return squash((el as HTMLImageElement).alt || el.getAttribute("title") || "");
    if (tag === "input" || tag === "textarea" || tag === "select") {
      const type = (el as HTMLInputElement).type;
      if (tag === "input" && ["button", "submit", "reset"].includes(type))
        return squash((el as HTMLInputElement).value);
      return squash(
        labelOf(el) ||
          el.getAttribute("placeholder") ||
          el.getAttribute("aria-placeholder") ||
          el.getAttribute("title") ||
          el.getAttribute("name") ||
          "",
      );
    }
    if (role === "textbox") {
      return squash(
        el.getAttribute("aria-placeholder") || el.getAttribute("data-placeholder") || el.getAttribute("title") || "",
      );
    }
    if (LEAF.has(role) || ACTS.has(role)) {
      const words = textOf(el);
      if (words) return words;
      const img = el.querySelector("img[alt], svg[aria-label], [aria-label]");
      const alt = img?.getAttribute("alt") || img?.getAttribute("aria-label") || "";
      return squash(alt || el.getAttribute("title") || "");
    }
    return squash(el.getAttribute("title") || "");
  }

  function stateOf(el: Element, role: string): string {
    const marks: string[] = [];
    const input = el as HTMLInputElement;
    const checked =
      el.getAttribute("aria-checked") ??
      (role === "checkbox" || role === "radio" || role === "switch" ? String(!!input.checked) : null);
    if (checked === "true") marks.push("checked");
    if (checked === "mixed") marks.push("mixed");
    if (el.getAttribute("aria-disabled") === "true" || input.disabled) marks.push("disabled");
    const expanded = el.getAttribute("aria-expanded");
    if (expanded) marks.push(`expanded=${expanded}`);
    if (el.getAttribute("aria-selected") === "true" || (role === "option" && (el as HTMLOptionElement).selected)) {
      marks.push("selected");
    }
    if (role === "heading") {
      const level = el.getAttribute("aria-level") || el.tagName.match(/^H(\d)$/i)?.[1];
      if (level) marks.push(`level=${level}`);
    }
    return marks.map((m) => ` [${m}]`).join("");
  }

  function fieldValue(el: Element, role: string): string {
    if (
      role !== "textbox" &&
      role !== "searchbox" &&
      role !== "combobox" &&
      role !== "spinbutton" &&
      role !== "slider"
    ) {
      return "";
    }
    const input = el as HTMLInputElement;
    if (input.type === "password") return input.value ? ": ••••" : "";
    const tag = el.tagName.toLowerCase();
    const value =
      tag === "select"
        ? squash((el as HTMLSelectElement).selectedOptions[0]?.textContent || "")
        : tag === "input" || tag === "textarea"
          ? input.value
          : textOf(el);
    return value ? `: ${cut(squash(value), 300)}` : "";
  }

  function push(line: string, depth: number) {
    if (lines.length >= maxLines) {
      full = true;
      return;
    }
    lines.push(`${"  ".repeat(depth)}${line}`);
  }

  function walk(node: Node, depth: number) {
    if (full) return;
    if (node.nodeType === Node.TEXT_NODE) {
      const words = squash(node.textContent || "");
      if (words) push(`- text: ${cut(words, 500)}`, depth);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if (["script", "style", "noscript", "template", "svg", "iframe", "head", "meta", "link"].includes(tag)) {
      if (tag === "svg" && el.getAttribute("aria-label") && el.getAttribute("role") === "img") {
        push(`- img ${quote(cut(squash(el.getAttribute("aria-label") || ""), 200))}`, depth);
      }
      return;
    }
    if (hidden(el)) return;
    const role = roleOf(el);
    const acts = ACTS.has(role);
    const keep = acts || KEEP.has(role);
    let inner = depth;
    if (keep) {
      const name = nameOf(el, role);
      if ((role === "region" || role === "group") && !name) {
        // An unnamed region or group adds nothing a reader needs.
      } else {
        let ref = "";
        if (acts || role === "heading") {
          count += 1;
          const id = `e${count}`;
          refs.set(id, el);
          info[id] = { role, name: cut(name, 200) };
          ref = ` [ref=${id}]`;
        }
        push(
          `- ${role}${name ? ` ${quote(cut(name, 200))}` : ""}${stateOf(el, role)}${ref}${fieldValue(el, role)}`,
          depth,
        );
        inner = depth + 1;
        if (LEAF.has(role) || role === "textbox" || role === "searchbox" || role === "combobox") return;
      }
    }
    const root = (el as HTMLElement).shadowRoot;
    const kids = root ? root.childNodes : el.childNodes;
    for (const kid of Array.from(kids)) walk(kid, inner);
  }

  walk(document.body ?? document.documentElement, 0);
  if (full) lines.push("- text: (the page goes on: scroll to read more)");
  return { snapshot: lines.join("\n"), url: location.href, title: document.title, refs: info };
}

/** Where to press an element: scrolled into view, the middle of its box (CSS pixels of the viewport). */
export function pagePointOf(ref: string): { x: number; y: number } | { error: string } {
  const refs = (window as unknown as Record<symbol, Map<string, Element> | undefined>)[Symbol.for("orbit.refs")];
  const el = refs?.get(ref.replace(/^@/, ""));
  if (!el?.isConnected) return { error: `${ref} is no longer on the page: take a new look` };
  el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" as ScrollBehavior });
  const box = el.getBoundingClientRect();
  if (box.width === 0 && box.height === 0) return { error: `${ref} has no size on the page` };
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

/** Focuses a field and selects what it holds, so typing replaces it. */
export function pageFocusField(ref: string): { ok: true; empty: boolean } | { error: string } {
  const refs = (window as unknown as Record<symbol, Map<string, Element> | undefined>)[Symbol.for("orbit.refs")];
  const el = refs?.get(ref.replace(/^@/, "")) as HTMLElement | undefined;
  if (!el?.isConnected) return { error: `${ref} is no longer on the page: take a new look` };
  el.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior });
  el.focus();
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    el.select();
    return { ok: true, empty: el.value === "" };
  }
  if (el.isContentEditable) {
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    return { ok: true, empty: (el.textContent || "") === "" };
  }
  return { error: `${ref} isn't a field you can type in` };
}

/** Whether a box is ticked. */
export function pageChecked(ref: string): { checked: boolean } | { error: string } {
  const refs = (window as unknown as Record<symbol, Map<string, Element> | undefined>)[Symbol.for("orbit.refs")];
  const el = refs?.get(ref.replace(/^@/, ""));
  if (!el?.isConnected) return { error: `${ref} is no longer on the page: take a new look` };
  const aria = el.getAttribute("aria-checked");
  if (aria) return { checked: aria === "true" };
  return { checked: !!(el as HTMLInputElement).checked };
}

/** Picks an option of a list by its value or its words, as a person's choice would (input and change). */
export function pageSelect(ref: string, value: string): { ok: true } | { error: string } {
  const refs = (window as unknown as Record<symbol, Map<string, Element> | undefined>)[Symbol.for("orbit.refs")];
  const el = refs?.get(ref.replace(/^@/, ""));
  if (!el?.isConnected) return { error: `${ref} is no longer on the page: take a new look` };
  if (!(el instanceof HTMLSelectElement)) return { error: `${ref} isn't a list: click it and then the option` };
  const want = value.trim().toLowerCase();
  const option = Array.from(el.options).find(
    (o) => o.value === value || (o.textContent || "").replace(/\s+/g, " ").trim().toLowerCase() === want,
  );
  if (!option) return { error: `${ref} has no option "${value}"` };
  el.value = option.value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return { ok: true };
}

/** The viewport's size and pixel ratio, for a picture's points. */
export function pageViewport(): { width: number; height: number; ratio: number } {
  return { width: innerWidth, height: innerHeight, ratio: devicePixelRatio || 1 };
}

/** Whether the document is past loading. */
export function pageLoaded(): boolean {
  return document.readyState !== "loading";
}

/** A call of one of these functions with its arguments, as an expression to evaluate in the tab. */
export function callOf(fn: (...args: never[]) => unknown, ...args: unknown[]): string {
  return `(${fn.toString()})(${args.map((a) => JSON.stringify(a)).join(",")})`;
}
