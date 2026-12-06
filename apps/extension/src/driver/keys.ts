/** Key names as plans write them ("Enter", "Control+a") into the debugger protocol's key events. */

export interface KeyDef {
  key: string;
  code: string;
  keyCode: number;
  text: string;
}

const NAMED: Record<string, KeyDef> = {
  enter: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  tab: { key: "Tab", code: "Tab", keyCode: 9, text: "" },
  escape: { key: "Escape", code: "Escape", keyCode: 27, text: "" },
  esc: { key: "Escape", code: "Escape", keyCode: 27, text: "" },
  backspace: { key: "Backspace", code: "Backspace", keyCode: 8, text: "" },
  delete: { key: "Delete", code: "Delete", keyCode: 46, text: "" },
  space: { key: " ", code: "Space", keyCode: 32, text: " " },
  arrowup: { key: "ArrowUp", code: "ArrowUp", keyCode: 38, text: "" },
  arrowdown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40, text: "" },
  arrowleft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37, text: "" },
  arrowright: { key: "ArrowRight", code: "ArrowRight", keyCode: 39, text: "" },
  up: { key: "ArrowUp", code: "ArrowUp", keyCode: 38, text: "" },
  down: { key: "ArrowDown", code: "ArrowDown", keyCode: 40, text: "" },
  left: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37, text: "" },
  right: { key: "ArrowRight", code: "ArrowRight", keyCode: 39, text: "" },
  home: { key: "Home", code: "Home", keyCode: 36, text: "" },
  end: { key: "End", code: "End", keyCode: 35, text: "" },
  pageup: { key: "PageUp", code: "PageUp", keyCode: 33, text: "" },
  pagedown: { key: "PageDown", code: "PageDown", keyCode: 34, text: "" },
};

export function keyOf(name: string): KeyDef {
  const named = NAMED[name.toLowerCase()];
  if (named) return named;
  if (name.length === 1) {
    const upper = name.toUpperCase();
    const letter = /[A-Z]/.test(upper);
    const digit = /[0-9]/.test(name);
    return {
      key: name,
      code: letter ? `Key${upper}` : digit ? `Digit${name}` : "",
      keyCode: letter || digit ? upper.charCodeAt(0) : 0,
      text: name,
    };
  }
  return { key: name, code: name, keyCode: 0, text: "" };
}

/** The protocol's modifier bits: Alt 1, Control 2, Meta 4, Shift 8. */
export function modifiersOf(names: string[]): number {
  let bits = 0;
  for (const n of names.map((x) => x.toLowerCase())) {
    if (n === "alt" || n === "option") bits |= 1;
    else if (n === "control" || n === "ctrl") bits |= 2;
    else if (n === "meta" || n === "cmd" || n === "command") bits |= 4;
    else if (n === "shift") bits |= 8;
  }
  return bits;
}
