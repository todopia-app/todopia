import { untrack } from "svelte";
import { isApplePlatform, toggleKey, type Selection, type SelectionItem, type SelectionSurface, type Subject } from "../lib/commands";
import { isOccurrence } from "../lib/model/repeat";
import type { SyncEngine } from "../lib/sync";

// The selection (M4c spec §4, ADR 0015; multi-selection spec §4, ADR 0023): the tasks the keyboard
// acts on, app UI state. Never persisted, synced, a mutation or an undo step. A set of items whose
// top-level fields name the primary. `Shell` owns it, implements `UiPorts.selection` /
// `stepSelection` / `follow` / `clearSelection` over it and passes the selection to the surfaces as props.
// It holds a task set or a list set (list multi-selection spec §4.2, ADR 0039), never both: building
// one clears the other.

export interface SelectionOptions {
  /**
   * The sidebar's task items from the row keyed `anchor` to the row keyed `to`, both included, in its
   * row order (`Shell`'s call into the sidebar: `app` owns no row order); `undefined` when either row
   * is not shown. Without it every Shift range acts as a toggle.
   */
  range?(anchor: string, to: string): readonly SelectionItem[] | undefined;
  /**
   * The shown custom list rows' ids from the list `anchor` to the list `to`, both included, in the sidebar's row
   * order (`Shell` asks the sidebar); `undefined` when either is not shown. Without it every Shift press on a list toggles.
   */
  listRange?(anchor: string, to: string): readonly string[] | undefined;
  /** Whether the toggle modifier is ⌘ (Apple: Ctrl+click is the context menu there) or Ctrl; default `isApplePlatform()`. */
  apple?: boolean;
  /**
   * Whether the keyboard drives now (`ui`'s `inputMode()`; default: never): a lone calendar item is then
   * visible by its ring (A22). Read at the press, in the window's capture phase, so before the press's own
   * switch to pointer mode (which listens on the document).
   */
  keyboard?(): boolean;
}

export interface AppSelection {
  readonly current: Selection | null;
  /**
   * The selection was made by a selection gesture (a ⌘ / Ctrl / Shift press, a day select, the band; owner bugs
   * 2026-11-19, ADR 0023): a lone calendar item is outlined as a set's member, in every input mode. A plain
   * press, a focus on another item, `set`, `select`, `adopt` and a step drop it; `remove`, `follow` keep it.
   */
  readonly marked: boolean;
  /**
   * The list set (ADR 0039): the selected custom lists' ids in selection order, `null` when none. Exclusive with
   * `current`: any task selection clears it, any change of it clears `current` (and `marked`).
   */
  readonly lists: readonly string[] | null;
  /** The last ⌘ / Shift-clicked list, a Shift range's start; gone with the list set. */
  readonly listAnchor: string | undefined;
  /** Clears the list set only. */
  clearLists(): void;
  /** Drops the lists `pred` names from the list set; the last one gone clears it. */
  removeLists(pred: (id: string) => boolean): void;
  /** A single selection of `s` (a sidebar row also anchors a Shift range), or none (`null` clears both kinds). */
  set(s: SelectionItem | null): void;
  /** The editor opened on `id` (A4): a member collapses to it (the primary when it is that task); any other task is selected alone with surface null. */
  adopt(id: string): void;
  /** `UiPorts.select` (M5b A21): a single selection of the calendar's item of `id` (and `occurrence`), the sidebar's while the selection is there. Sets state only. */
  select(s: Subject): void;
  /** `UiPorts.follow` (ADR 0023): each item named by a `from` becomes its `to` (surface as `select` picks it, the row key dropped); duplicates merge; the primary follows. */
  follow(moves: readonly { from: Subject; to: Subject }[]): void;
  /** ⌘-click: adds the item as the primary, or removes it (a removed primary passes to the last remaining item; the last one clears). A sidebar row becomes the anchor. */
  toggle(item: SelectionItem): void;
  /** Shift-click on a sidebar row: the set becomes the rows from the anchor to it (the anchor kept, the item the primary); no anchor or no range → `toggle`. */
  extendTo(item: SelectionItem): void;
  /** Day select, the band: the set becomes `items` (`add` false; none clears) or gains them; the primary is `primary`, else the first of `items`. */
  selectMany(items: readonly SelectionItem[], o: { add: boolean; primary?: SelectionItem }): void;
  /** Day select with the toggle modifier: every one of `items` already selected → they are removed, else they are added (the first of them the primary); no items → nothing. */
  toggleMany(items: readonly SelectionItem[]): void;
  /** Drops the items `pred` names; a removed primary passes to the last remaining item; an empty set clears. */
  remove(pred: (i: SelectionItem) => boolean): void;
  /**
   * Runs `focus` with the `focusin` it causes untracked: a programmatic focus that is no selection change
   * (the backlog's ×, the lists' ⋯ after a panel switch, R12: a set keeps its calendar items).
   */
  quietly<T>(focus: () => T): T;
  /**
   * `j` / `k`'s step (`UiPorts.stepSelection`): `move` has a surface focus its next item (untracked, as the
   * step's own `focusin` would collapse a set to that item) and answers it; the item becomes the selection, or
   * with `add` joins the set as its primary (`shift+j` / `shift+k`).
   */
  step(move: () => SelectionItem | undefined, add?: boolean): SelectionItem | undefined;
  /**
   * A `focusin` target (spec §4.3): a task item becomes the primary of a set it belongs to, else is
   * selected alone; a list row (the Inbox's too) keeps a list set (a focus never selects lists); anything else
   * inside a surface clears; outside every surface, or inside `[data-selection-own]`, keeps. Ignored while a
   * mouse or pen press is down and until its `click` has passed (`press` decided; a label focuses its control in that click).
   */
  track(target: EventTarget | null): void;
  /**
   * A `pointerdown` (window, capture): another button (right, middle) only holds the press, so the
   * focus it gives selects nothing; a primary mouse press acts at once (ADR 0023's table: plain,
   * ⌘ / Ctrl toggles, Shift ranges in the sidebar and toggles in the calendar; a plain press on a
   * member of a set waits for its `click`; on anything in a surface that is no task item a ⌘ / Ctrl
   * or Shift press keeps the set, a plain one clears); a touch or pen press waits for its `release` (a scroll
   * must not select or clear) and then acts, a touch as a plain press (D12), a pen with the modifiers it
   * was pressed with (a pen ⌘-tap toggles, a pen Shift-band adds); a pen press never holds a member
   * (group drags are mouse-only, ADR 0023). A press on a scroller's own scrollbar,
   * or inside `[data-selection-own]`, does nothing. A custom list row (spec §4.2, ADR 0039): ⌘ / Ctrl toggles it in
   * the list set, Shift ranges from the list anchor; any modifier on its controls does nothing; a plain press on a
   * member's control keeps the set, on a member's row holds it until the `click`, on a non-member clears; a touch
   * or pen press there is a plain press. The Inbox's row is empty space.
   */
  press(e: PointerEvent): void;
  /** A `pointerup` acts on the waiting touch / pen press's target; a `pointercancel` (the browser began a pan) drops it. */
  release(e: PointerEvent): void;
  /**
   * A `click` (window, bubble): collapses the set to the member a plain press was held on, or clears the list set
   * when the press was held on a member list. A drag's click is stopped before it, so a drag keeps the set.
   */
  click(e: MouseEvent): void;
  /**
   * A `keydown` (window, capture): a press whose hold only waits for the end of its release's (or menu's) task
   * ends now. A key press is an input after that task, so the focus it moves (Tab, a command's) is tracked;
   * the timer that ends the hold otherwise can wait behind input tasks for tens of milliseconds. A key
   * pressed while the button is still down (⌘ mid-drag) ends nothing.
   */
  key(): void;
  /**
   * A `contextmenu` target (window, capture): a task item (a sidebar row or result, a calendar card or bar)
   * outside the set is selected alone before its menu opens; a member keeps the set; a list row outside the list set
   * (the Inbox's too) clears the list set, a member keeps it; anything else changes nothing.
   */
  menu(target: EventTarget | null): void;
}

/** Identity of a selected item (ADR 0023): the task and the occurrence. */
export const sameSubject = (a: Subject, b: Subject): boolean => a.id === b.id && a.occurrence === b.occurrence;

/** What the selection reads of a target: duck-typed, so the unit test needs no DOM. */
interface ElementLike {
  closest(selector: string): ElementLike | null;
  querySelector(selector: string): ElementLike | null;
  getAttribute(name: string): string | null;
}

/** The modifiers a press acts with. */
type Mods = Pick<MouseEvent, "metaKey" | "ctrlKey" | "shiftKey" | "altKey">;
const PLAIN: Mods = { metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };

const isElement = (t: unknown): t is ElementLike => typeof (t as ElementLike | null)?.closest === "function";

/** The item's own fields only (a `Selection` passed in sheds its `items` and `anchor`). */
const itemOf = (i: SelectionItem): SelectionItem => ({
  id: i.id,
  surface: i.surface,
  ...(i.key === undefined ? {} : { key: i.key }),
  ...(i.occurrence === undefined ? {} : { occurrence: i.occurrence }),
});

const sameItem = (a: SelectionItem, b: SelectionItem) => sameSubject(a, b) && a.surface === b.surface && a.key === b.key;

const same = (a: Selection | null, b: Selection | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    sameItem(a, b) &&
    a.anchor === b.anchor &&
    a.items.length === b.items.length &&
    a.items.every((x, i) => sameItem(x, b.items[i]!)));

/** A single selection anchors a Shift range at its sidebar row. */
const anchorOf = (i: SelectionItem) => (i.surface === "sidebar" ? i.key : undefined);

/** An item's identity as one string (`sameSubject` as a `Set` key). */
const identity = (i: Subject) => `${i.id}\u0000${i.occurrence ?? ""}`;

/** `items` with one item per identity, the first kept, in order: linear (a range or a day select of thousands, spec §10). */
function dedupe(items: readonly SelectionItem[]): SelectionItem[] {
  const seen = new Set<string>(); // eslint-disable-line svelte/prefer-svelte-reactivity -- a scratch set, never rendered
  return items.filter((i) => {
    const k = identity(i);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** `items` with `p` in the place of its identity's item, or appended. */
function place(items: readonly SelectionItem[], p: SelectionItem): SelectionItem[] {
  const at = items.findIndex((i) => sameSubject(i, p));
  return at < 0 ? [...items, p] : items.map((i, n) => (n === at ? p : i));
}

/** The selection of deduped `items` whose primary is `primary` (one of them). */
const build = (items: readonly SelectionItem[], primary: SelectionItem, anchor: string | undefined): Selection => ({
  ...primary,
  items,
  ...(anchor === undefined ? {} : { anchor }),
});

const single = (i: SelectionItem): Selection => {
  const item = itemOf(i);
  return build([item], item, anchorOf(item));
};

/**
 * A press past the target's client box (`offsetX` / `offsetY` are from its padding edge): on its own
 * scrollbar, the scroller being the target. An inline target (a span, an icon) has none (0).
 */
function onScrollbar(e: PointerEvent): boolean {
  const t = e.target as Element;
  return (t.clientWidth > 0 && e.offsetX >= t.clientWidth) || (t.clientHeight > 0 && e.offsetY >= t.clientHeight);
}

interface Hit {
  surface: SelectionSurface;
  item?: SelectionItem;
  /** A custom list row's list (its slot's `data-list-item`; the Inbox's has none). */
  list?: string;
  /** Any list row's list, the Inbox's too (`data-list-id`): a focus or a menu there is a list row's. */
  row?: string;
  control?: boolean;
}

/**
 * What a target is to the selection: `undefined` outside every surface or inside `[data-selection-own]`
 * (the date labels: their owner selects); else its surface and, for a task item, the item and whether
 * the target is a form control in it (the checkbox, the rename field); for a custom list row (ADR 0039) the
 * list and whether the target is one of the row's controls (its buttons but the name, the rename field).
 */
function hitOf(target: EventTarget | null): Hit | undefined {
  if (!isElement(target) || target.closest("[data-selection-own]")) return undefined;
  const surface = target.closest("[data-surface]");
  if (!surface) return undefined;
  const kind = surface.getAttribute("data-surface") as SelectionSurface;
  const row = target.closest("[data-list-id]")?.getAttribute("data-list-id") ?? undefined;
  if (row !== undefined) {
    const list = target.closest("[data-list-item]")?.getAttribute("data-list-item") ?? undefined;
    if (list === undefined) return { surface: kind, row };
    return { surface: kind, row, list, control: target.closest("button:not([data-list-name]), input") !== null };
  }
  // A task item: an element carrying the task id (a sidebar slot, a result slot, a card's or a
  // bar's button), or anything inside a calendar `[data-task-item]` (the checkbox beside the button).
  const el = target.closest("[data-task-id]") ?? target.closest("[data-task-item]")?.querySelector("[data-task-id]");
  const id = el?.getAttribute("data-task-id");
  if (!id) return { surface: kind };
  const key = kind === "sidebar" ? (target.closest("[data-key]")?.getAttribute("data-key") ?? undefined) : undefined;
  // A calendar item of a repeating task names its occurrence (M5b A12: a card is an occurrence).
  const occurrence = el!.getAttribute("data-occurrence");
  const item = { id, surface: kind, ...(key === undefined ? {} : { key }), ...(occurrence ? { occurrence } : {}) };
  return { surface: kind, item, control: target.closest("input, label") !== null };
}

export function createSelection(o: SelectionOptions = {}): AppSelection {
  const apple = o.apple ?? isApplePlatform();
  let current = $state.raw<Selection | null>(null);
  let marked = $state(false);
  // The list set (ADR 0039) and its Shift anchor: exclusive with `current`.
  let lists = $state.raw<readonly string[] | null>(null);
  let listAnchor = $state.raw<string | undefined>(undefined);
  // A touch or pen press waiting for its release, with the modifiers it acts with (a touch: none, D12).
  let pending: { id: number; target: EventTarget | null; mods: Mods } | undefined;
  // The mouse or pen press down now, and until its `click` has passed: its `focusin` is the press's,
  // already decided. A label focuses its control in the click after the release (a press on the
  // checkbox's touch area), so a ⌘-press there that only completed must not select through it.
  let down: number | undefined;
  // Counts presses: a release's deferred end of `down` ends only its own press.
  let presses = 0;
  // The press whose hold ends a task later (`endLater`), or at the next key press (`key`).
  let ending: number | undefined;
  // The member a plain press kept the set for, collapsed to by that press's `click`.
  let held: SelectionItem | undefined;
  // A plain press on a member list kept the list set: that press's `click` clears it (no drag).
  let heldList = false;
  // True while `quietly` runs: the focus it moves is not a selection change.
  let quiet = false;

  /** Ends the press's hold a task after now: its click (and a label's focus in it) runs in this task. */
  function endLater() {
    const n = presses;
    ending = n;
    setTimeout(() => presses === n && (down = undefined));
  }

  /** The task selection becomes `next` (`null`: none); either way the list set is gone (one kind at a time). */
  function commit(next: Selection | null, mark = false) {
    // An unchanged selection keeps its object: a `focusin` after `j` (which set it already) or a
    // second press on the same row updates nothing.
    if (!same(current, next)) current = next;
    marked = next !== null && mark;
    clearLists();
  }

  function clearLists() {
    if (lists !== null) lists = null;
    listAnchor = undefined;
  }

  /** The list set becomes `next` (empty: none) anchored at `anchor`; the task selection is gone. */
  function commitLists(next: readonly string[], anchor: string | undefined) {
    if (next.length === 0) return clearLists();
    if (current !== null) current = null;
    marked = false;
    lists = next;
    listAnchor = anchor;
  }

  function toggleList(id: string) {
    const have = lists ?? [];
    commitLists(have.includes(id) ? have.filter((x) => x !== id) : [...have, id], id);
  }

  function extendLists(id: string) {
    const anchor = listAnchor;
    const rows = anchor === undefined ? undefined : o.listRange?.(anchor, id);
    if (!rows?.length) return toggleList(id);
    commitLists(rows, anchor);
  }

  function removeLists(pred: (id: string) => boolean) {
    const have = lists;
    if (have === null) return;
    const rest = have.filter((x) => !pred(x));
    if (rest.length === have.length) return;
    if (rest.length === 0) return clearLists();
    lists = rest;
  }

  /**
   * A press on a custom list row (spec §4.2; a touch or pen press comes with no modifiers: no list set on touch):
   * any modifier on a control does nothing; ⌘ / Ctrl toggles, Shift ranges; a plain press on a member's control
   * keeps the set, on a member's row (a mouse's) holds it for its `click`; any other plain press clears.
   */
  function pressList(id: string, control: boolean, e: Mods, mouse: boolean) {
    if (control && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) return;
    if (toggleKey(e, apple)) return toggleList(id);
    if (e.shiftKey) return extendLists(id);
    if (lists?.includes(id)) {
      if (control) return;
      if (mouse) {
        heldList = true;
        return;
      }
    }
    commit(null);
  }

  /**
   * The selection a ⌘ / Shift gesture builds on (owner bugs 2026-11-19, ADR 0023): the current one, unless it
   * is a lone item the person cannot see — a calendar item (or an editor's task, surface null) selected by a
   * plain press, a focus or an editor open has no outline outside keyboard mode (A22) — then none: what the
   * gesture selects is exactly what was clicked. A set, a marked item, a sidebar row (its tint) and any lone
   * item in keyboard mode (its ring) are seen.
   */
  function base(): Selection | null {
    const c = current;
    return c === null || c.items.length > 1 || marked || c.surface === "sidebar" || o.keyboard?.() ? c : null;
  }

  const set = (s: SelectionItem | null) => commit(s === null ? null : single(s));
  const memberOf = (c: Selection, i: SelectionItem) => c.items.find((x) => sameSubject(x, i));
  const primaryOf = (c: Selection) => memberOf(c, c)!;

  function toggle(item: SelectionItem) {
    const it = itemOf(item);
    const c = base();
    if (c === null) return commit(single(it), true);
    const anchor = anchorOf(it) ?? c.anchor;
    if (!memberOf(c, it)) return commit(build([...c.items, it], it, anchor), true);
    const rest = c.items.filter((x) => !sameSubject(x, it));
    if (rest.length === 0) return commit(null);
    commit(build(rest, sameSubject(c, it) ? rest.at(-1)! : primaryOf(c), anchor), true);
  }

  function extendTo(item: SelectionItem) {
    const it = itemOf(item);
    const anchor = base()?.anchor;
    const rows = anchor !== undefined && it.key !== undefined ? o.range?.(anchor, it.key) : undefined;
    if (!rows?.length) return toggle(it);
    commit(build(place(dedupe(rows.map(itemOf)), it), it, anchor), true);
  }

  function selectMany(items: readonly SelectionItem[], so: { add: boolean; primary?: SelectionItem }) {
    const given = dedupe(items.map(itemOf));
    const primary = so.primary === undefined ? given[0] : itemOf(so.primary);
    if (primary === undefined) return so.add ? undefined : commit(null);
    const c = so.add ? base() : null;
    const all = c !== null ? dedupe([...c.items, ...given]) : given;
    commit(build(place(all, primary), primary, c !== null ? c.anchor : anchorOf(primary)), true);
  }

  function quietly<T>(focus: () => T): T {
    const was = quiet;
    quiet = true;
    try {
      return focus();
    } finally {
      quiet = was;
    }
  }

  function step(move: () => SelectionItem | undefined, add = false) {
    const next = quietly(move);
    // A keyboard step is seen (the ring follows the keyboard): `shift+j` builds on the selection, whatever made it.
    const it = next && itemOf(next);
    if (it && add && current !== null) commit(build(place(dedupe([...current.items, it]), it), it, current.anchor), true);
    else if (next) set(next);
    return next;
  }

  function toggleMany(items: readonly SelectionItem[]) {
    const have = base()?.items;
    const all = items.length > 0 && have !== undefined && items.every((i) => have.some((h) => sameSubject(h, i)));
    if (all) remove((h) => items.some((i) => sameSubject(h, i)));
    else selectMany(items, { add: true });
  }

  function remove(pred: (i: SelectionItem) => boolean) {
    const c = current;
    if (c === null) return;
    const rest = c.items.filter((x) => !pred(x));
    if (rest.length === c.items.length) return;
    if (rest.length === 0) return commit(null);
    commit(build(rest, rest.find((x) => sameSubject(x, c)) ?? rest.at(-1)!, c.anchor), marked);
  }

  /** A focus on a task item, or a plain press's effect: a member of a set becomes its primary, anything else is selected alone. */
  function focusItem(item: SelectionItem) {
    if (current !== null && current.items.length > 1 && memberOf(current, item)) return commit(build(place(current.items, item), item, current.anchor), marked);
    // A focus naming the lone selected item again (the window refocused onto it) keeps its outline.
    commit(single(item), marked && current !== null && sameItem(current, item));
  }

  function track(target: EventTarget | null) {
    if (quiet || down !== undefined) return;
    const hit = hitOf(target);
    // A focus never selects in the editor's subtask rows (only a ⌘ / Shift press does).
    if (!hit || hit.surface === "editor") return;
    // A focus never selects lists (ADR 0039): on a list row a list set stays.
    if (hit.row !== undefined && lists !== null) return;
    if (!hit.item) return commit(null);
    focusItem(hit.item);
  }

  /** A primary mouse press (`release` also passes a touch tap, as a plain press, and a pen tap with its modifiers). */
  function pressAt(target: EventTarget | null, e: Mods, mouse: boolean) {
    const hit = hitOf(target);
    if (!hit) return;
    if (hit.list !== undefined) return pressList(hit.list, hit.control === true, mouse ? e : PLAIN, mouse);
    const toggles = toggleKey(e, apple);
    // The editor's subtask rows: only a ⌘ / Shift press selects (it toggles); a plain press is the row's own
    // (it opens the subtask) and keeps the selection.
    if (hit.surface === "editor" && !toggles && !e.shiftKey) return;
    // Empty space (or the Inbox's row, the search field): a modifier press keeps the set (Shift or ⌥ may start
    // the calendar's rubber band, which adds to it; a ⌘-click that misses an item loses nothing);
    // only a plain press clears.
    if (!hit.item) return toggles || e.shiftKey || e.altKey ? undefined : commit(null);
    // A modifier press on the checkbox only completes; on the rename field it is the field's.
    if (hit.control && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) return;
    if (toggles) return toggle(hit.item);
    if (e.shiftKey) return hit.surface === "sidebar" ? extendTo(hit.item) : toggle(hit.item);
    // A plain press on a member of a set keeps it: a drag moves the whole set, the click collapses.
    if (mouse && current !== null && current.items.length > 1 && memberOf(current, hit.item)) {
      held = hit.item;
      return;
    }
    commit(single(hit.item));
  }

  return {
    get current() {
      return current;
    },
    get marked() {
      return marked;
    },
    get lists() {
      return lists;
    },
    get listAnchor() {
      return listAnchor;
    },
    clearLists,
    removeLists,
    set,
    adopt(id) {
      if (current?.id === id) return current.items.length > 1 ? commit(single(primaryOf(current))) : undefined;
      commit(single(current?.items.find((x) => x.id === id) ?? { id, surface: null }));
    },
    select: ({ id, occurrence }) =>
      set({ id, surface: current?.surface === "sidebar" ? "sidebar" : "calendar", ...(occurrence === undefined ? {} : { occurrence }) }),
    follow(moves) {
      const c = current;
      if (c === null) return;
      let moved = false;
      const mapped = c.items.map((x) => {
        const m = moves.find((mv) => sameSubject(mv.from, x));
        if (!m) return x;
        moved = true;
        const surface: SelectionSurface = x.surface === "sidebar" ? "sidebar" : "calendar";
        return { id: m.to.id, surface, ...(m.to.occurrence === undefined ? {} : { occurrence: m.to.occurrence }) };
      });
      if (!moved) return;
      const primary = mapped[c.items.findIndex((x) => sameSubject(x, c))]!;
      const items = dedupe(mapped);
      commit(build(items, items.find((x) => sameSubject(x, primary))!, c.anchor), marked);
    },
    toggle,
    extendTo,
    selectMany,
    remove,
    toggleMany,
    quietly,
    step,
    track,
    press(e) {
      pending = undefined;
      down = undefined;
      ending = undefined;
      held = undefined;
      heldList = false;
      presses++;
      if (!e.isPrimary || onScrollbar(e)) return;
      if (e.pointerType !== "touch") down = e.pointerId;
      // Another button (right, middle) only holds the press: the focus a browser gives the button on a
      // right mousedown selects nothing; the task menu's selection (a sidebar row's, a calendar item's) is `menu`'s.
      if (e.button !== 0) return;
      if (e.pointerType === "touch" || e.pointerType === "pen") pending = { id: e.pointerId, target: e.target, mods: e.pointerType === "pen" ? e : PLAIN };
      // Ctrl+click on a Mac is the context menu: `menu` decides.
      else if (!(apple && e.ctrlKey)) pressAt(e.target, e, true);
    },
    release(e) {
      if (down === e.pointerId) {
        // A cancel has no click; an up's click (and a label's focus in it) runs in this same task.
        if (e.type === "pointerup") endLater();
        else down = undefined;
      }
      if (pending?.id !== e.pointerId) return;
      const { target, mods } = pending;
      pending = undefined;
      if (e.type === "pointerup" && !(apple && mods.ctrlKey)) pressAt(target, mods, false);
    },
    click(e) {
      const h = held;
      const l = heldList;
      held = undefined;
      heldList = false;
      // `detail` 0: a keyboard activation (Enter / Space on a button), never a press's click.
      if (e.detail === 0) return;
      if (h !== undefined) commit(single(h));
      // No drag after a plain press on a member list: the click toggles its collapse and the list set clears.
      else if (l) clearLists();
    },
    key() {
      if (ending === presses) down = undefined;
    },
    menu(target) {
      // A right press's release may never come (the browser's own menu takes it): its hold ends a task
      // after the menu (the press's focus came before it, on mousedown).
      if (down !== undefined) endLater();
      // An item that opens the app's task menu (the sidebar's rows and results, spec §8; the calendar's cards and bars,
      // owner 2026-11-22): one outside the set is selected alone first.
      const hit = hitOf(target);
      if (hit?.surface === "editor") return; // the editor's subtask rows have no task menu
      if (hit?.item && !(current !== null && memberOf(current, hit.item))) commit(single(hit.item));
      // A list row's menu (ADR 0039): one outside the list set (the Inbox's too) opens its own, so the set clears.
      else if (hit?.row !== undefined && lists !== null && !lists.includes(hit.row)) clearLists();
    },
  };
}

/**
 * The selection's lifetime (spec §4.3, A6; ADR 0023), for `Shell`'s init: cleared on every route and
 * engine change (before the update, beside the overlay's reset). An item leaves the set when its task
 * is trashed or leaves the store (here or by a delta), and when its occurrence of a repeating task
 * stops being one (completed, skipped or detached elsewhere, the rule changed: M5b R14, A21) — that
 * item, never the task's other items: the task alone would make `x` / `⌫` act on the series' current
 * occurrence, another card. A removed primary passes to the last remaining item; the last one gone
 * clears. A command that consumes a selected occurrence moved its item to the replacement first
 * (`select`, `follow`). A list of the list set leaves it when trashed or gone; the last one gone clears it.
 */
export function guardSelection(s: AppSelection, route: () => unknown, engine: () => Pick<SyncEngine, "tasks" | "lists"> | undefined): void {
  $effect.pre(() => {
    route();
    engine();
    untrack(() => s.set(null));
  });
  $effect(() => {
    const c = s.current;
    const e = engine();
    const gone = (i: SelectionItem) => {
      const t = e?.tasks.get(i.id);
      return !t || !!t.deletedAt;
    };
    if (c?.items.some(gone)) untrack(() => s.remove(gone));
  });
  // A selected list trashed or gone (another device, undo) leaves the list set (ADR 0039).
  $effect(() => {
    const ls = s.lists;
    const e = engine();
    const gone = (id: string) => {
      const l = e?.lists.get(id);
      return !l || !!l.deletedAt;
    };
    if (ls?.some(gone)) untrack(() => s.removeLists(gone));
  });
  // An effect, never a check inside `select` / `follow`: a command calls them before its step reaches the store.
  $effect.pre(() => {
    const c = s.current;
    const e = engine();
    const stale = (i: SelectionItem) => {
      const t = i.occurrence === undefined ? undefined : e?.tasks.get(i.id);
      return t !== undefined && !isOccurrence(t, i.occurrence!);
    };
    if (c?.items.some(stale)) untrack(() => s.remove(stale));
  });
}
