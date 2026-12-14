import { isSymbolKey, normalizeShortcut, type Registry } from "./registry";
import type { CommandId } from "./types";

/** The part of a `KeyboardEvent` the keymap reads; `target` is duck-typed (no DOM in tests). */
export interface KeyEventLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
  /** `KeyboardEvent.repeat`: a held key's auto-repeat; only a repeatable command (`Command.repeat`) answers it. */
  repeat?: boolean;
  /** `KeyboardEvent.code` (a missing one reads as `""`). */
  code?: string;
  /** `Event.timeStamp` in ms (missing: `performance.now()`); the sequence timeout reads it. */
  timeStamp?: number;
  target: unknown;
}

/**
 * What a key event means: a command (`{id}`; with `binding`, the index of the command's key
 * binding that matched, ADR 0015; `also`: the other commands' bindings of the same key, in registry
 * order, present only for a shared key, ADR 0039), the first key of a sequence (`"pending"`: nothing runs, the
 * default is prevented), the `Escape` that ended a pending prefix (`"consumed"`) or nothing
 * (`undefined`).
 */
export type KeyMatch =
  | { id: CommandId; binding?: number; also?: readonly { id: CommandId; binding: number }[] }
  | "pending"
  | "consumed"
  | undefined;

/** A pending sequence prefix lives this long (ms, by `timeStamp`). */
const SEQUENCE_MS = 1000;
const MODIFIER_KEYS = new Set(["Shift", "Meta", "Control", "Alt"]);

interface ElementLike {
  tagName?: unknown;
  type?: unknown;
  isContentEditable?: unknown;
  value?: unknown;
  hasAttribute?: (name: string) => boolean;
  closest?: (selector: string) => unknown;
  matches?: (selector: string) => boolean;
}

type NavigatorLike = { platform?: string; userAgentData?: { platform?: string } };

/** `mod` is `metaKey` on Mac, iPhone and iPad (spec §2.5); `userAgentData` is preferred. */
export function isApplePlatform(
  nav: NavigatorLike | undefined = globalThis.navigator as NavigatorLike | undefined,
): boolean {
  const platform = nav?.userAgentData?.platform || nav?.platform || "";
  return /^(mac|iphone|ipad)/i.test(platform);
}

/** A click's modifiers, as the selection reads them. */
type ClickModifiers = { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean };

/**
 * The selection's toggle modifier (ADR 0023's platform rule): ⌘ on Apple (Ctrl+click is the context menu
 * there), Ctrl elsewhere (the Windows key is no modifier for a click: Win+click is a plain click).
 */
export const toggleKey = (e: ClickModifiers, apple: boolean = isApplePlatform()): boolean => (apple ? e.metaKey : e.ctrlKey);

/**
 * A click the selection takes, so it opens no editor and starts no gesture: the toggle modifier (toggles),
 * Shift (ranges in the sidebar, toggles in the calendar), or Ctrl on Apple (the context menu's click).
 */
export const selecting = (e: ClickModifiers, apple: boolean = isApplePlatform()): boolean => toggleKey(e, apple) || e.shiftKey || (apple && e.ctrlKey);

// An `<input>` is a text field unless it is one of the click-only types: every type that takes keys
// (text-like, number, date and time, range, color, an unknown or missing type) keeps its letters and
// digits. A checkbox, radio or button keeps its focus after a click and must not swallow shortcuts.
const KEYLESS_INPUT_TYPES = new Set(["checkbox", "radio", "button", "submit", "reset", "file", "image", "hidden"]);
const NATIVE_UNDO = new Set(["mod+z", "shift+mod+z"]);
// Text editing keys with mod that a text field keeps: delete to the line's start / end (⌘⌫, ⌘⌦).
const NATIVE_TEXT_EDIT = new Set(["mod+Backspace", "mod+Delete"]);

function asElement(t: unknown): ElementLike | undefined {
  return typeof t === "object" && t !== null ? (t as ElementLike) : undefined;
}

function isTextField(el: ElementLike): boolean {
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (tag === "INPUT") {
    return !KEYLESS_INPUT_TYPES.has(typeof el.type === "string" ? el.type.toLowerCase() : "");
  }
  return tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true;
}

/** Whether a key event's target takes text (a text-like input, a textarea, a select, a contenteditable): its keys are typing. */
export function inTextField(target: unknown): boolean {
  const el = asElement(target);
  return el !== undefined && isTextField(el);
}

function inOverlay(el: ElementLike): boolean {
  return typeof el.closest === "function" && el.closest("[role=dialog],[role=menu]") != null;
}

/** The keys a focused control already acts on (M4c spec §5.2, A8). */
const ACTIVATION_KEYS = new Set(["Enter", "Space"]);
const CONTROL =
  "button,a[href],summary,input,select,textarea,[role=button],[role=checkbox],[role=radio],[role=switch],[role=tab]," +
  "[role=option],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],[role=gridcell],[role=treeitem]";

/**
 * `Enter` / `Space` belong to a focused control (`Enter` on "Today" clicks "Today"), unless it is a
 * task item's open control (`data-task-open`, ADR 0015). The target itself is checked: focus is on it.
 */
function ownsActivation(el: ElementLike | undefined): boolean {
  if (!el || typeof el.matches !== "function") return false;
  return el.matches(CONTROL) && !el.matches("[data-task-open]");
}

/**
 * The key of an event (spec M4a §3.1): an ASCII `e.key` as is (a Latin layout keeps its own
 * letters), a single non-ASCII character (any non-Latin layout) by its `e.code` (`KeyA`…`KeyZ`,
 * `Digit0`…`Digit9`, `BracketRight` as `]`, any other code gives no key), a named key (`ArrowLeft`) as is, the space bar
 * as `Space`.
 */
function keyOf(e: KeyEventLike): string | undefined {
  // The space bar is the named key `Space` (a space inside a shortcut separates a sequence).
  if (e.key === " ") return "Space";
  if (e.key.length !== 1) return e.key;
  if (e.key.charCodeAt(0) < 128) return e.key.toLowerCase();
  // `]` (the sidebar's key) sits where a Russian layout has `ъ`: that one symbol key is read by its code too.
  if (e.code === "BracketRight") return "]";
  const m = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(e.code ?? "");
  return m ? (m[1] ?? m[2]!).toLowerCase() : undefined;
}

function canonical(e: KeyEventLike, apple: boolean): string | undefined {
  // The other primary modifier (Ctrl on Apple, Meta elsewhere) is never part of a shortcut.
  if (apple ? e.ctrlKey : e.metaKey) return undefined;
  const mod = apple ? e.metaKey : e.ctrlKey;
  const key = keyOf(e);
  if (key === undefined) return undefined;
  // A symbol key is the character it produced: Shift is already in it (`?` is ⇧/ or ⇧7).
  const shift = e.shiftKey && !isSymbolKey(key);
  return `${shift ? "shift+" : ""}${e.altKey ? "alt+" : ""}${mod ? "mod+" : ""}${key}`;
}

/**
 * Whether a key event is `shortcut` (a single key of the grammar, `mod+d`) by the keymap's own rules: the
 * platform's `mod`, a non-Latin letter by its code, the other primary modifier never part of it. A widget
 * that must act before a command's key runs (the task editor saves first, duplicate tasks R7) checks with it.
 */
export function matchesShortcut(e: KeyEventLike, shortcut: string, apple: boolean = isApplePlatform()): boolean {
  return canonical(e, apple) === normalizeShortcut(shortcut);
}

/**
 * Built once from the registry; `match` maps a key event to a command, the first key of a
 * sequence or nothing. The keymap holds the one piece of state: a pending sequence prefix.
 */
export function createKeymap(
  reg: Registry,
  apple: boolean,
): { match(e: KeyEventLike): KeyMatch; reset(): void } {
  // A key's owners: one plain shortcut (no `binding`) or the commands' key bindings sharing it, in registry order.
  const byShortcut = new Map<string, { id: CommandId; binding?: number }[]>();
  const sequences = new Map<string, CommandId>();
  const prefixes = new Set<string>();
  const repeatable = new Set<CommandId>();
  for (const c of reg.all()) {
    if (c.repeat) repeatable.add(c.id);
    // Key bindings are single keys (the registry refuses a sequence there).
    c.keys?.forEach((k, binding) => {
      const s = normalizeShortcut(k.shortcut);
      byShortcut.set(s, [...(byShortcut.get(s) ?? []), { id: c.id, binding }]);
    });
    if (c.shortcut === undefined) continue;
    const s = normalizeShortcut(c.shortcut);
    if (s.includes(" ")) {
      sequences.set(s, c.id);
      prefixes.add(s.split(" ")[0]!);
    } else byShortcut.set(s, [{ id: c.id }]);
  }

  /** The single-key rules for a known combo: its command unless the target keeps the key. */
  function single(combo: string, el: ElementLike | undefined, guarded: boolean, field: boolean): KeyMatch {
    const owners = byShortcut.get(combo);
    if (owners === undefined) return undefined;
    const [first, ...rest] = owners;
    const hit: KeyMatch = rest.length === 0 ? first! : { ...first!, also: rest as { id: CommandId; binding: number }[] };
    if (!el || !guarded) return hit;
    // In a text field or an open dialog/menu: undo/redo stay native text undo, except
    // (`data-app-undo` has two meanings) in an empty field that carries it itself (the sidebar's
    // task draft after Enter) and on a non-text control inside an element that carries it (the task
    // editor: a chip, checkbox or button there undoes the app's last command).
    if (NATIVE_UNDO.has(combo)) {
      if (!field) {
        return typeof el.closest === "function" && el.closest("[data-app-undo]") != null
          ? hit
          : undefined;
      }
      const appUndo = typeof el.hasAttribute === "function" && el.hasAttribute("data-app-undo");
      return appUndo && el.value === "" ? hit : undefined;
    }
    // Keys without `mod` type text there, and a text field keeps its own editing keys with `mod`.
    if (field && NATIVE_TEXT_EDIT.has(combo)) return undefined;
    return combo.includes("mod+") ? hit : undefined;
  }

  let pending: { key: string; at: number } | undefined;
  return {
    reset() {
      pending = undefined;
    },
    match(e) {
      if (e.isComposing) return undefined;
      // A lone modifier neither completes nor drops a prefix (it is the start of ⇧/ for `?`).
      if (MODIFIER_KEYS.has(e.key)) return undefined;
      const combo = canonical(e, apple);
      const el = asElement(e.target);
      // A focused control keeps its own `Enter` / `Space` (A8); a pending prefix is dropped.
      const owned = combo !== undefined && ACTIVATION_KEYS.has(combo) && ownsActivation(el);
      const field = el ? isTextField(el) : false;
      const guarded = el ? field || inOverlay(el) : false;
      // A held key (auto-repeat) runs only a repeatable command (navigation, coalesced steps), by
      // the single-key rules; it neither starts, completes nor drops a sequence.
      if (e.repeat) {
        if (combo === undefined || owned) return undefined;
        const m = single(combo, el, guarded, field);
        return typeof m === "object" && repeatable.has(m.id) ? m : undefined;
      }
      const now = e.timeStamp ?? performance.now();
      const prev = pending;
      pending = undefined;
      if (owned) return undefined;
      // Focus moved into a field or an overlay: the prefix is dropped (it neither completes nor
      // consumes `Escape`) and the key is matched on its own by the single-key rules below.
      if (prev && !guarded) {
        if (now - prev.at <= SEQUENCE_MS) {
          if (combo === "Escape") return "consumed";
          const id = combo === undefined ? undefined : sequences.get(`${prev.key} ${combo}`);
          if (id !== undefined) return { id };
        }
        // Anything else drops the prefix and the key is matched on its own.
      }
      if (combo === undefined) return undefined;
      if (prefixes.has(combo)) {
        if (guarded) return undefined;
        pending = { key: combo, at: now };
        return "pending";
      }
      return single(combo, el, guarded, field);
    },
  };
}
