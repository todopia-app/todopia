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
// title says nothing about how the editor was opened); `Tab` always is. Until the first event the mode is
// "pointer".
//
// With Tab navigation off (a synced preference, spec 2026-12-23) `Tab` moves nothing (`tab-hold.ts`) and no key alone is
// "keyboard" (owner, 2026-12-23: a settings dialog opened with `g s` still had a ring). The mode follows the focus
// instead: "keyboard" when a key that walks brought it there (an arrow, `j` / `k`, a delete that hands the focus to the
// next task), "pointer" when anything else did. `j` / `k` on a task say "keyboard" by themselves: on the last one there is
// no next to take the focus, and the selection's ring shows all the same.

export type InputMode = "pointer" | "keyboard";

const ATTRIBUTE = "data-input";
const MODIFIERS: ReadonlySet<string> = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock"]);

function typesText(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && !["checkbox", "radio", "button"].includes(target.type));
}

let held = false;

/** Whether `Tab` moves nothing now: Tab navigation is off. */
export function tabHeld(): boolean {
  return held;
}

/** Tab navigation on (the default) or off, for the whole app; turned off, it takes the ring in view away. */
export function setTabNavigation(on: boolean, root: HTMLElement = document.documentElement): void {
  held = !on;
  if (held && inputMode(root) === "keyboard") root.setAttribute(ATTRIBUTE, "pointer");
}

/** Pure: the mode a key press leads to, `undefined` for a key that changes nothing. */
export function modeForKey(key: string, target: EventTarget | null, shortcut = false): InputMode | undefined {
  if (key === "Tab") return "keyboard";
  if (key === "Escape") return "pointer";
  if (shortcut || MODIFIERS.has(key) || typesText(target)) return undefined;
  return "keyboard";
}

const WALKS: ReadonlySet<string> = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]);

/** `j` / `k`, by their place too (any layout), outside a text field. */
function steps(e: KeyboardEvent): boolean {
  return !typesText(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey && (e.code === "KeyJ" || e.code === "KeyK" || /^[jk]$/i.test(e.key));
}

const onTask = (target: EventTarget | null): boolean => target instanceof Element && target.closest("[data-task-id], [data-task-item]") !== null;

/** Whether the key walks the focus or the selection from item to item. */
function walks(e: KeyboardEvent): boolean {
  if (WALKS.has(e.key)) return true;
  if (typesText(e.target)) return false;
  return e.key === "Delete" || e.key === "Backspace" || steps(e);
}

/**
 * The mode now (`"pointer"` before tracking starts). Read in a `window` capture listener it is still the mode
 * before that event: `trackInputMode` listens on the document, which a capture-phase event reaches later.
 */
export function inputMode(root: HTMLElement = document.documentElement): InputMode {
  return root.getAttribute(ATTRIBUTE) === "keyboard" ? "keyboard" : "pointer";
}

/** Starts tracking on `root` (<html>); returns the stop function. */
export function trackInputMode(root: HTMLElement = document.documentElement, doc: Document = document): () => void {
  const set = (mode: InputMode): void => {
    if (root.getAttribute(ATTRIBUTE) !== mode) root.setAttribute(ATTRIBUTE, mode);
  };
  set("pointer");
  /** The last key walked, and nothing was pressed since. */
  let walked = false;
  const onPointer = (): void => {
    walked = false;
    set("pointer");
  };
  const onKey = (e: KeyboardEvent): void => {
    if (!MODIFIERS.has(e.key)) walked = walks(e);
    const mode = modeForKey(e.key, e.target, e.metaKey || e.ctrlKey);
    if (mode && (mode === "pointer" || !tabHeld() || (steps(e) && onTask(e.target)))) set(mode);
  };
  const onFocus = (): void => {
    if (tabHeld()) set(walked ? "keyboard" : "pointer");
  };
  doc.addEventListener("pointerdown", onPointer, true);
  doc.addEventListener("keydown", onKey, true);
  doc.addEventListener("focusin", onFocus, true);
  return () => {
    doc.removeEventListener("pointerdown", onPointer, true);
    doc.removeEventListener("keydown", onKey, true);
    doc.removeEventListener("focusin", onFocus, true);
    root.removeAttribute(ATTRIBUTE);
  };
}
