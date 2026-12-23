// How the person is driving the app right now: `data-input="pointer"` or `"keyboard"` on <html>.
// Focus rings, selection outlines and every other focus look (a row's tint, actions shown while focused)
// are for the keyboard; a pointer user gets none of them left behind (owner, 2026-11-18). The browser's own
// `:focus-visible` cannot tell: a focus a script restores after `Esc` (the editor closing onto its card or
// row) counts as keyboard because `Esc` was typed, though the editor was opened by a click.
//
// Rules: a press or a touch is "pointer", and so is `Escape`: it takes every ring away, whatever else it
// closes, and focus stays where it is, so the next key that moves (`Tab`, an arrow, `j`) shows the ring
// again from there (owner, 2026-11-22: a ring that stayed after `Esc`). Any other key is "keyboard" unless
// it is a modifier, a ⌘ / Ctrl shortcut (`⌘Z`, `⌘D`: a command, not a way of moving around; the undo that
// gives focus back to a row left a ring after a click, owner 2026-11-21) or typed in a text field (typing a
// title says nothing about how the editor was opened); `Tab` always is, unless it is held (Tab navigation off,
// `tab-hold.ts`: it moves nothing, so it says nothing). Until the first event the mode is
// "pointer".

export type InputMode = "pointer" | "keyboard";

const ATTRIBUTE = "data-input";
const MODIFIERS: ReadonlySet<string> = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock"]);

function typesText(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && !["checkbox", "radio", "button"].includes(target.type));
}

/** Pure: the mode a key press leads to, `undefined` for a key that changes nothing. */
export function modeForKey(key: string, target: EventTarget | null, shortcut = false): InputMode | undefined {
  if (key === "Tab") return "keyboard";
  if (key === "Escape") return "pointer";
  if (shortcut || MODIFIERS.has(key) || typesText(target)) return undefined;
  return "keyboard";
}

/**
 * The mode now (`"pointer"` before tracking starts). Read in a `window` capture listener it is still the mode
 * before that event: `trackInputMode` listens on the document, which a capture-phase event reaches later.
 */
export function inputMode(root: HTMLElement = document.documentElement): InputMode {
  return root.getAttribute(ATTRIBUTE) === "keyboard" ? "keyboard" : "pointer";
}

/** Starts tracking on `root` (<html>); returns the stop function. `held`: whether a `Tab` pressed now moves nothing. */
export function trackInputMode(root: HTMLElement = document.documentElement, doc: Document = document, held: () => boolean = () => false): () => void {
  const set = (mode: InputMode): void => {
    if (root.getAttribute(ATTRIBUTE) !== mode) root.setAttribute(ATTRIBUTE, mode);
  };
  set("pointer");
  const onPointer = (): void => set("pointer");
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Tab" && held()) return;
    const mode = modeForKey(e.key, e.target, e.metaKey || e.ctrlKey);
    if (mode) set(mode);
  };
  doc.addEventListener("pointerdown", onPointer, true);
  doc.addEventListener("keydown", onKey, true);
  return () => {
    doc.removeEventListener("pointerdown", onPointer, true);
    doc.removeEventListener("keydown", onKey, true);
    root.removeAttribute(ATTRIBUTE);
  };
}
