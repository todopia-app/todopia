import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync } from "svelte";
import { fakeEngine } from "../../test/commands-fixtures";
import { list, repeating, task, ts } from "../../test/sync-fixtures";
import { Cell } from "../../test/reactive.svelte";
import type { SelectionItem } from "../lib/commands";
import { createSelection, guardSelection, sameSubject } from "./selection.svelte";

// The selection's rules (M4c spec §4.3, ADR 0015; multi-selection spec §4, ADR 0023) over stand-in
// elements: `track`, `press` and `menu` read only `closest` / `querySelector` / `getAttribute`, so no
// DOM is needed. The toggle modifier is passed explicitly (`apple`).

interface Node {
  tag: string;
  attrs: Record<string, string>;
  parent?: Node;
  children: Node[];
  closest(sel: string): Node | null;
  querySelector(sel: string): Node | null;
  getAttribute(name: string): string | null;
}

/** A comma list of `[name]`, bare tag names and `tag:not([name])`: the selectors the selection uses. */
const matches = (n: Node, sel: string) =>
  sel.split(",").some((part) => {
    const s = part.trim();
    const attr = /^\[([\w-]+)\]$/.exec(s)?.[1];
    if (attr !== undefined) return attr in n.attrs;
    const not = /^(\w+):not\(\[([\w-]+)\]\)$/.exec(s);
    return not ? n.tag === not[1] && !(not[2]! in n.attrs) : n.tag === s;
  });

function el(attrs: Record<string, string> = {}, ...children: Node[]): Node {
  return tagged("div", attrs, ...children);
}

function tagged(tag: string, attrs: Record<string, string> = {}, ...children: Node[]): Node {
  const n: Node = {
    tag,
    attrs,
    children,
    closest(sel) {
      for (let at: Node | undefined = n; at; at = at.parent) if (matches(at, sel)) return at;
      return null;
    },
    querySelector(sel) {
      const walk = (x: Node): Node | null => {
        for (const c of x.children) {
          if (matches(c, sel)) return c;
          const f = walk(c);
          if (f) return f;
        }
        return null;
      };
      return walk(n);
    },
    getAttribute: (name) => n.attrs[name] ?? null,
  };
  for (const c of children) c.parent = n;
  return n;
}

/** A checkbox as `ui`'s: a label around its input. */
const checkbox = () => tagged("label", {}, tagged("input", { type: "checkbox" }));

/**
 * A sidebar with a list row, a task slot (its title button and checkbox), the search field and an
 * empty slot; a calendar with a card, an occurrence's card, the grid, the header lanes and a date
 * label (its owner's, `data-selection-own`).
 */
function page() {
  const title = el();
  const check = checkbox();
  const slot = el({ "data-key": "t:tag1:a", "data-task-id": "a" }, title, check);
  const listRow = el({ "data-key": "l:inbox" });
  const field = el();
  const empty = el({ "data-key": "add:inbox" });
  const scroller = el({}, listRow, slot, empty);
  const sidebar = el({ "data-surface": "sidebar" }, field, scroller);
  const cardButton = el({ "data-task-open": "", "data-task-id": "b" });
  const cardCheck = checkbox();
  const card = el({ "data-task-item": "" }, cardCheck, cardButton);
  // An upcoming occurrence of a repeating task (M5b A12): its button carries the date.
  const occButton = el({ "data-task-open": "", "data-task-id": "r", "data-occurrence": "2026-11-20" });
  const occCheck = checkbox();
  const occCard = el({ "data-task-item": "", "data-key": "r/2026-11-20" }, occCheck, occButton);
  const grid = el({}, card, occCard);
  const header = el();
  const dateLabel = tagged("button", { "data-selection-own": "" });
  const dates = el({}, dateLabel);
  const calendar = el({ "data-surface": "calendar" }, dates, header, grid);
  const toolbar = el();
  const palette = el({ role: "dialog" });
  const editor = el({ "data-task-id": "a" }); // the editor's own rows sit outside every surface
  el({}, sidebar, toolbar, calendar, palette, editor);
  return {
    title,
    check,
    slot,
    listRow,
    field,
    empty,
    scroller,
    cardButton,
    cardCheck,
    occButton,
    occCheck,
    grid,
    header,
    dateLabel,
    toolbar,
    palette,
    editor,
  };
}

/** The selection a single item makes (`set`, a plain press, a focus): the item, the only one; a sidebar row also anchors a Shift range. */
const one = (i: SelectionItem) => ({ ...i, items: [i], ...(i.surface === "sidebar" && i.key !== undefined ? { anchor: i.key } : {}) });

/** The items the page's targets select. */
const A = { id: "a", surface: "sidebar" as const, key: "t:tag1:a" };
const B = { id: "b", surface: "calendar" as const };
const R = { id: "r", surface: "calendar" as const, occurrence: "2026-11-20" };

const at = (n: Node) => n as unknown as EventTarget;

// A test that fakes the timers (a press ends a task after its `pointerup`) never leaks them, also when it fails.
afterEach(() => {
  vi.useRealTimers();
});

describe("createSelection", () => {
  it("starts empty; set replaces it", () => {
    const s = createSelection();
    expect(s.current).toBeNull();
    s.set({ id: "a", surface: "sidebar", key: "t:a" });
    expect(s.current).toEqual(one({ id: "a", surface: "sidebar", key: "t:a" }));
    s.set(null);
    expect(s.current).toBeNull();
  });

  it("a sidebar task slot, or a control inside it, selects its task with the row key", () => {
    const p = page();
    const s = createSelection();
    s.track(p.title as unknown as EventTarget);
    expect(s.current).toEqual(one({ id: "a", surface: "sidebar", key: "t:tag1:a" }));
    s.set(null);
    s.track(p.check as unknown as EventTarget);
    expect(s.current).toEqual(one({ id: "a", surface: "sidebar", key: "t:tag1:a" }));
  });

  it("a card's button, and its checkbox beside it inside [data-task-item], select the card's task without a key", () => {
    const p = page();
    const s = createSelection();
    s.track(p.cardCheck as unknown as EventTarget);
    expect(s.current).toEqual(one({ id: "b", surface: "calendar" }));
    s.set(null);
    s.track(p.cardButton as unknown as EventTarget);
    expect(s.current).toEqual(one({ id: "b", surface: "calendar" }));
  });

  it("a card of a repeating task's occurrence (its button or its checkbox) selects the task with that occurrence (M5b A12)", () => {
    const p = page();
    const s = createSelection();
    s.track(p.occCheck as unknown as EventTarget);
    expect(s.current).toEqual(one({ id: "r", surface: "calendar", occurrence: "2026-11-20" }));
    const first = s.current;
    s.track(p.occButton as unknown as EventTarget);
    expect(s.current).toBe(first);
    // Another item of the same task without the occurrence is another selection.
    s.set({ id: "r", surface: "calendar" });
    s.track(p.occButton as unknown as EventTarget);
    expect(s.current).toEqual(one({ id: "r", surface: "calendar", occurrence: "2026-11-20" }));
  });

  it("select moves the selection (A21): to the calendar's unless it is the sidebar's, with the occurrence when given", () => {
    const s = createSelection();
    s.select({ id: "a" });
    expect(s.current).toEqual(one({ id: "a", surface: "calendar" }));
    s.set({ id: "r", surface: "calendar", occurrence: "2026-11-20" });
    s.select({ id: "copy" });
    expect(s.current).toEqual(one({ id: "copy", surface: "calendar" }));
    s.select({ id: "r", occurrence: "2026-11-27" });
    expect(s.current).toEqual(one({ id: "r", surface: "calendar", occurrence: "2026-11-27" }));
    s.set({ id: "r", surface: null });
    s.select({ id: "b" });
    expect(s.current).toEqual(one({ id: "b", surface: "calendar" }));
    s.set({ id: "r", surface: "sidebar", key: "t:r" });
    s.select({ id: "c" });
    expect(s.current).toEqual(one({ id: "c", surface: "sidebar" }));
  });

  it("anything else inside a surface clears: a list row, the search field, an add row, the scroller, the grid", () => {
    const p = page();
    for (const t of [p.listRow, p.field, p.empty, p.scroller, p.grid]) {
      const s = createSelection();
      s.set({ id: "a", surface: "sidebar", key: "t:a" });
      s.track(t as unknown as EventTarget);
      expect(s.current).toBeNull();
    }
  });

  it("outside every surface keeps: the palette, the editor (even its task rows), the toolbar, null, a non-element", () => {
    const p = page();
    const kept = { id: "a", surface: "sidebar" as const, key: "t:a" };
    for (const t of [p.palette, p.editor, p.toolbar, null, {}]) {
      const s = createSelection();
      s.set(kept);
      const before = s.current;
      s.track(t as unknown as EventTarget | null);
      expect(s.current).toBe(before);
    }
  });

  // Owner 2026-12-11: the task editor's subtask rows are the `editor` surface; only ⌘ / Shift presses select there.
  it("the editor surface: a ⌘ or Shift press toggles a subtask in, a plain press, a focus and a menu keep the selection", () => {
    const t1 = tagged("button", { "data-task-id": "s1" });
    const t2 = tagged("button", { "data-task-id": "s2" });
    const gap = el();
    el({ "data-surface": "editor" }, t1, t2, gap);
    const s = createSelection({ apple: true });
    s.set({ id: "p", surface: null });
    const opened = s.current;
    for (const t of [t1, gap]) {
      s.press(down(t));
      s.release(up("pointerup"));
      s.track(at(t));
      s.menu(at(t));
    }
    expect(s.current).toBe(opened);
    s.press(down(t1, { metaKey: true }));
    s.release(up("pointerup"));
    expect(s.current?.items.map((i) => [i.id, i.surface])).toEqual([["s1", "editor"]]);
    s.press(down(t2, { shiftKey: true }));
    s.release(up("pointerup"));
    expect(s.current?.items.map((i) => [i.id, i.surface])).toEqual([
      ["s1", "editor"],
      ["s2", "editor"],
    ]);
    s.press(down(t1, { metaKey: true }));
    s.release(up("pointerup"));
    expect(s.current?.items.map((i) => i.id)).toEqual(["s2"]);
  });

  it("adopt keeps the same task's surface and key; another task is selected with surface null", () => {
    const s = createSelection();
    const sel = { id: "a", surface: "sidebar" as const, key: "t:a" };
    s.set(sel);
    const before = s.current;
    s.adopt("a");
    expect(s.current).toBe(before);
    s.adopt("b");
    expect(s.current).toEqual(one({ id: "b", surface: null }));
    s.set(null);
    s.adopt("c");
    expect(s.current).toEqual(one({ id: "c", surface: null }));
  });

  it("a track that changes nothing keeps the same object (no reactive update)", () => {
    const p = page();
    const s = createSelection();
    s.track(p.title as unknown as EventTarget);
    const first = s.current;
    s.track(p.check as unknown as EventTarget);
    expect(s.current).toBe(first);
  });

  it("a primary mouse press tracks at once; a secondary button or a non-primary pointer does nothing", () => {
    const p = page();
    const s = createSelection();
    s.press(down(p.title, { button: 2 }));
    expect(s.current).toBeNull();
    s.press(down(p.title, { isPrimary: false }));
    expect(s.current).toBeNull();
    s.press(down(p.title));
    expect(s.current).toEqual(one({ id: "a", surface: "sidebar", key: "t:tag1:a" }));
    s.press(down(p.listRow));
    expect(s.current).toBeNull();
  });

  it("a touch or pen press applies on its release; a pointercancel first (a pan began) drops it", () => {
    for (const pointerType of ["touch", "pen"]) {
      const p = page();
      const s = createSelection();
      s.press(down(p.title, { pointerType }));
      expect(s.current).toBeNull();
      s.release(up("pointerup", { pointerId: 9 })); // another pointer
      expect(s.current).toBeNull();
      s.release(up("pointerup"));
      expect(s.current).toEqual(one({ id: "a", surface: "sidebar", key: "t:tag1:a" }));
      // A scroll over a card: the browser cancels the touch when the pan starts; nothing changes.
      s.press(down(p.cardButton, { pointerType }));
      s.release(up("pointercancel"));
      s.release(up("pointerup"));
      expect(s.current).toEqual(one({ id: "a", surface: "sidebar", key: "t:tag1:a" }));
      // A scroll over an empty slot does not clear it either.
      s.press(down(p.empty, { pointerType }));
      s.release(up("pointercancel"));
      expect(s.current).toEqual(one({ id: "a", surface: "sidebar", key: "t:tag1:a" }));
    }
  });

  it("a pen press keeps its modifiers through its release; a touch press stays plain (ADR 0023, D12)", () => {
    const p = page();
    const s = createSelection({ apple: true });
    s.toggle(B); // seen (outlined): a lone card picked by a plain press would not be built on
    // A pen ⌘-tap toggles the card in; a second one toggles it out.
    s.press(down(p.occButton, { pointerType: "pen", metaKey: true }));
    s.release(up("pointerup"));
    expect(s.current?.items).toEqual([B, R]);
    // A pen Shift-press on empty space keeps the set (the band adds to it); a plain one clears.
    s.press(down(p.grid, { pointerType: "pen", shiftKey: true }));
    s.release(up("pointerup"));
    expect(s.current?.items).toEqual([B, R]);
    // A plain pen tap on a member collapses at once (a pen never holds a member: no pen group drag).
    s.press(down(p.cardButton, { pointerType: "pen" }));
    s.release(up("pointerup"));
    expect(s.current).toEqual(one(B));
    // Ctrl on Apple is the context menu's press: nothing.
    s.press(down(p.occButton, { pointerType: "pen", ctrlKey: true }));
    s.release(up("pointerup"));
    expect(s.current).toEqual(one(B));
    // A touch press with ⌘ is a plain tap.
    s.press(down(p.occButton, { pointerType: "touch", metaKey: true }));
    s.release(up("pointerup"));
    expect(s.current).toEqual(one(R));
  });

  it("a press on a scroller's own scrollbar keeps the selection; a press inside its content box clears", () => {
    const p = page();
    Object.assign(p.scroller, { clientWidth: 285, clientHeight: 600 });
    const s = createSelection();
    const kept = { id: "a", surface: "sidebar" as const, key: "t:a" };
    s.set(kept);
    const before = s.current;
    s.press(down(p.scroller, { offsetX: 290, offsetY: 300 })); // the vertical scrollbar
    expect(s.current).toBe(before);
    s.press(down(p.scroller, { offsetX: 100, offsetY: 605 })); // the horizontal one
    expect(s.current).toBe(before);
    s.press(down(p.scroller, { offsetX: 100, offsetY: 300 })); // empty space below the rows
    expect(s.current).toBeNull();
    // An inline target (a label span, an icon) has no client box: its press counts.
    Object.assign(p.title, { clientWidth: 0, clientHeight: 0 });
    s.press(down(p.title, { offsetX: 12, offsetY: 6 }));
    expect(s.current).toEqual(one({ id: "a", surface: "sidebar", key: "t:tag1:a" }));
  });
});

// Multi-selection (spec §4, ADR 0023): the set of items, its primary (the top-level fields) and the
// sidebar anchor of a Shift range.
describe("the set", () => {
  /** Three sidebar task rows around a list row, as the sidebar's `rangeTo` answers them. */
  const R1 = { id: "1", surface: "sidebar" as const, key: "t:1" };
  const R2 = { id: "2", surface: "sidebar" as const, key: "t:2" };
  const R3 = { id: "3", surface: "sidebar" as const, key: "t:3" };
  const ROWS = [R1, R2, R3];
  const range = (anchor: string, to: string) => {
    const a = ROWS.findIndex((r) => r.key === anchor);
    const b = ROWS.findIndex((r) => r.key === to);
    return a < 0 || b < 0 ? undefined : ROWS.slice(Math.min(a, b), Math.max(a, b) + 1);
  };

  /** A sidebar with the three rows (a list row between the first two), the page's calendar card `b`. */
  function rows() {
    const slots = ROWS.map((r) => el({ "data-key": r.key, "data-task-id": r.id }, el(), checkbox()));
    const titles = slots.map((s) => s.children[0]!);
    const sidebar = el({ "data-surface": "sidebar" }, el({}, slots[0]!, el({ "data-key": "l:inbox" }), slots[1]!, slots[2]!));
    const cardButton = el({ "data-task-open": "", "data-task-id": "b" });
    const calendar = el({ "data-surface": "calendar" }, el({}, el({ "data-task-item": "" }, checkbox(), cardButton)));
    el({}, sidebar, calendar);
    return { titles, cardButton };
  }

  it("sameSubject: identity is id + occurrence", () => {
    expect(sameSubject({ id: "t" }, { id: "t" })).toBe(true);
    expect(sameSubject({ id: "t", occurrence: "2026-11-23" }, { id: "t", occurrence: "2026-11-23" })).toBe(true);
    expect(sameSubject({ id: "t", occurrence: "2026-11-23" }, { id: "t" })).toBe(false);
    expect(sameSubject({ id: "t", occurrence: "2026-11-23" }, { id: "t", occurrence: "2026-11-24" })).toBe(false);
    expect(sameSubject({ id: "t" }, { id: "u" })).toBe(false);
  });

  it("toggle adds an item as the primary, removes it again; removing the last clears", () => {
    const s = createSelection({ apple: true });
    s.toggle(A);
    expect(s.current).toEqual(one(A));
    s.toggle(B);
    expect(s.current).toEqual({ ...B, items: [A, B], anchor: A.key });
    s.toggle(B);
    expect(s.current).toEqual({ ...A, items: [A], anchor: A.key });
    s.toggle(A);
    expect(s.current).toBeNull();
    // A removed primary hands over to the last remaining item.
    s.toggle(A);
    s.toggle(B);
    s.toggle(R);
    s.toggle(R);
    expect(s.current?.id).toBe("b");
    s.toggle(A);
    expect(s.current).toEqual({ ...B, items: [B], anchor: A.key });
  });

  // Owner bugs (2026-11-19, ADR 0023): a lone calendar item selected by a plain press, a focus or an editor open
  // shows no outline outside keyboard mode (A22); a ⌘ / Shift gesture never builds on it unseen.
  it("a ⌘ / Shift gesture over a lone item the person cannot see starts from what was clicked; over a visible one it adds", () => {
    const p = page();
    const s = createSelection({ apple: true });
    // Unseen: a card selected by a plain press, then ⌘ on another card, Shift on a card, a day select or the band.
    s.press(down(p.cardButton));
    expect([s.current, s.marked]).toEqual([one(B), false]);
    s.press(down(p.occButton, { metaKey: true }));
    expect([s.current, s.marked]).toEqual([one(R), true]);
    s.press(down(p.cardButton));
    s.press(down(p.occButton, { shiftKey: true }));
    expect(s.current).toEqual(one(R));
    s.press(down(p.cardButton));
    s.selectMany([R], { add: true });
    expect(s.current).toEqual(one(R));
    s.press(down(p.cardButton));
    s.toggleMany([R]);
    expect(s.current).toEqual(one(R));
    // ⌘ on the unseen item itself selects it, outlined (it does not vanish unseen).
    s.press(down(p.cardButton));
    s.press(down(p.cardButton, { metaKey: true }));
    expect([s.current, s.marked]).toEqual([one(B), true]);
    s.press(down(p.cardButton));
    s.toggleMany([B]);
    expect([s.current, s.marked]).toEqual([one(B), true]);
    // An editor opened on a task (surface null) is no visible calendar selection either.
    s.adopt("z");
    s.press(down(p.cardButton, { metaKey: true }));
    expect(s.current).toEqual(one(B));

    // Seen: a ⌘-clicked lone item (outlined), a sidebar row (tinted), a set, or any lone item in keyboard mode (the ring).
    s.set(null);
    s.press(down(p.cardButton, { metaKey: true }));
    s.press(down(p.occButton, { metaKey: true }));
    expect(s.current).toEqual({ ...R, items: [B, R] });
    s.set(A);
    s.press(down(p.cardButton, { metaKey: true }));
    expect(s.current).toEqual({ ...B, items: [A, B], anchor: A.key });
    // A keyboard step is seen by its ring: `shift+j` from a lone card a plain press picked extends.
    s.set(null);
    s.press(down(p.cardButton));
    s.step(() => R, true);
    expect([s.current, s.marked]).toEqual([{ ...R, items: [B, R] }, true]);
    let keyboard = true;
    const k = createSelection({ apple: true, keyboard: () => keyboard });
    k.press(down(p.cardButton));
    k.press(down(p.occButton, { metaKey: true }));
    expect(k.current).toEqual({ ...R, items: [B, R] });
    keyboard = false;
    k.set(null);
    k.press(down(p.cardButton));
    k.press(down(p.occButton, { metaKey: true }));
    expect(k.current).toEqual(one(R));
  });

  it("marked: set by a ⌘ / Shift gesture, a day select or the band; kept by remove, follow and a focus on the same item; dropped by a plain press, set, select, adopt and a step", () => {
    vi.useFakeTimers();
    const p = page();
    const s = createSelection({ apple: true });
    expect(s.marked).toBe(false);
    s.press(down(p.cardButton, { metaKey: true }));
    s.release(up("pointerup"));
    vi.runAllTimers();
    expect(s.marked).toBe(true);
    // The window refocused (the focused card's own focusin again): still outlined.
    s.track(at(p.cardButton));
    expect([s.current, s.marked]).toEqual([one(B), true]);
    // A set's member left alone by a remove or a follow keeps the outline it had.
    s.toggle(R);
    s.remove((i) => i.id === "r");
    expect([s.current, s.marked]).toEqual([one(B), true]);
    s.follow([{ from: { id: "b" }, to: { id: "b2" } }]);
    expect([s.current?.id, s.marked]).toEqual(["b2", true]);
    s.selectMany([B], { add: false });
    expect(s.marked).toBe(true);
    // A focus on another item, a plain press, set, select, adopt and a step: no outline.
    s.track(at(p.occButton));
    expect([s.current, s.marked]).toEqual([one(R), false]);
    for (const drop of [
      () => s.press(down(p.cardButton)),
      () => s.set(B),
      () => s.select({ id: "b" }),
      () => s.adopt("z"),
      () => s.step(() => B),
    ]) {
      s.set(null);
      s.toggle(R);
      expect(s.marked).toBe(true);
      drop();
      expect(s.marked).toBe(false);
    }
    s.set(null);
    expect(s.marked).toBe(false);
  });

  it("identity is id + occurrence: a calendar item removes the sidebar row of its task; two occurrences are two items", () => {
    const s = createSelection({ apple: true });
    s.set({ id: "t", surface: "sidebar", key: "t:t" });
    s.toggle({ id: "t", surface: "calendar" });
    expect(s.current).toBeNull();
    s.toggle({ id: "s", surface: "calendar", occurrence: "2026-11-23" });
    s.toggle({ id: "s", surface: "calendar", occurrence: "2026-11-24" });
    expect(s.current?.items).toEqual([
      { id: "s", surface: "calendar", occurrence: "2026-11-23" },
      { id: "s", surface: "calendar", occurrence: "2026-11-24" },
    ]);
    // The series row (no occurrence) is a third item.
    s.toggle({ id: "s", surface: "sidebar", key: "t:s" });
    expect(s.current?.items).toHaveLength(3);
  });

  it("extendTo replaces the set by the range, keeping the anchor; no anchor (or no range) toggles", () => {
    const s = createSelection({ apple: true, range });
    s.set(R1);
    s.toggle(B);
    s.extendTo(R3);
    expect(s.current).toEqual({ ...R3, items: [R1, R2, R3], anchor: "t:1" });
    // A second extend ranges again from the same anchor.
    s.extendTo(R2);
    expect(s.current).toEqual({ ...R2, items: [R1, R2], anchor: "t:1" });
    // No sidebar anchor (a calendar selection): a toggle, which anchors that row.
    const c = createSelection({ apple: true, range });
    c.toggle(B);
    c.extendTo(R3);
    expect(c.current).toEqual({ ...R3, items: [B, R3], anchor: "t:3" });
    // The anchor row no longer shown (the range answers nothing): a toggle too.
    const g = createSelection({ apple: true, range });
    g.set({ id: "x", surface: "sidebar", key: "t:x" });
    g.extendTo(R2);
    expect(g.current?.items).toEqual([{ id: "x", surface: "sidebar", key: "t:x" }, R2]);
    // Without a range (no sidebar rows given to the app) every extend toggles.
    const n = createSelection({ apple: true });
    n.set(R1);
    n.extendTo(R3);
    expect(n.current?.items).toEqual([R1, R3]);
  });

  it("extendTo dedupes the range by identity: the clicked row stands for its task", () => {
    // Tag mode: one task's two rows in the range.
    const t1 = { id: "a", surface: "sidebar" as const, key: "t:tag1:a" };
    const t2 = { id: "a", surface: "sidebar" as const, key: "t:tag2:a" };
    const s = createSelection({ apple: true, range: () => [R1, t1, R2, t2] });
    s.set(R1);
    s.extendTo(t2);
    expect(s.current).toEqual({ ...t2, items: [R1, t2, R2], anchor: "t:1" });
  });

  it("selectMany replaces or adds; the primary is given or the first", () => {
    const s = createSelection({ apple: true });
    s.set(A);
    s.selectMany([B, R], { add: false });
    expect(s.current).toEqual({ ...B, items: [B, R] });
    s.selectMany([A], { add: true });
    expect(s.current).toEqual({ ...A, items: [B, R, A] });
    // Items already in the set stay where they are; a given primary takes its item's place.
    const r = { id: "r", surface: "calendar" as const, occurrence: "2026-11-20" };
    s.selectMany([B, r], { add: true, primary: r });
    expect(s.current?.items).toEqual([B, R, A]);
    expect(s.current?.id).toBe("r");
    s.selectMany([B, R], { add: false, primary: R });
    expect(s.current).toEqual({ ...R, items: [B, R] });
    // Duplicates collapse to one item.
    s.selectMany([B, { id: "b", surface: "sidebar", key: "t:b" }], { add: false });
    expect(s.current).toEqual(one(B));
    // Adding nothing changes nothing.
    const before = s.current;
    s.selectMany([], { add: true });
    expect(s.current).toBe(before);
  });

  it("selectMany dedupes 10 000 items by identity in one pass, keeping first-occurrence order", () => {
    const s = createSelection({ apple: true });
    const items: SelectionItem[] = [];
    for (let n = 0; n < 10_000; n++) items.push({ id: `t${n % 5000}`, surface: n < 5000 ? "calendar" : "sidebar" });
    // An occurrence is its own identity, not a duplicate of its series.
    items.push({ id: "t0", surface: "calendar", occurrence: "2026-11-23" });
    s.selectMany(items, { add: false });
    const got = s.current!.items;
    expect(got).toHaveLength(5001);
    expect(got.slice(0, 5000).every((x, n) => x.id === `t${n}` && x.surface === "calendar")).toBe(true);
    expect(got[5000]).toEqual({ id: "t0", surface: "calendar", occurrence: "2026-11-23" });
    // Adding them again changes nothing.
    const before = s.current;
    s.selectMany(items, { add: true, primary: items[0] });
    expect(s.current).toBe(before);
  });

  it("selectMany([], {add: false}) clears", () => {
    const s = createSelection({ apple: true });
    s.selectMany([A, B], { add: false });
    s.selectMany([], { add: false });
    expect(s.current).toBeNull();
  });

  it("remove hands a removed primary to the last remaining item; an empty set clears", () => {
    const s = createSelection({ apple: true });
    s.selectMany([A, B, R], { add: false, primary: B });
    s.remove((i) => i.id === "a");
    expect(s.current).toEqual({ ...B, items: [B, R] });
    s.selectMany([A, B, R], { add: false, primary: A });
    s.remove((i) => i.id === "a");
    // The anchor stays (a range from a row no longer shown is a toggle).
    expect(s.current).toEqual({ ...R, items: [B, R], anchor: A.key });
    const before = s.current;
    s.remove(() => false);
    expect(s.current).toBe(before);
    s.remove(() => true);
    expect(s.current).toBeNull();
  });

  it("press: ⌘ toggles on Apple, Ctrl elsewhere; ctrl+press on Apple toggles nothing", () => {
    const p = page();
    const s = createSelection({ apple: true });
    s.press(down(p.cardButton, { metaKey: true }));
    s.press(down(p.title, { metaKey: true }));
    expect(s.current).toEqual({ ...A, items: [B, A], anchor: A.key });
    s.press(down(p.title, { metaKey: true }));
    expect(s.current).toEqual({ ...B, items: [B], anchor: A.key });
    // Ctrl+click is the context menu on a Mac: `menu` decides, the press changes nothing.
    const before = s.current;
    s.press(down(p.title, { ctrlKey: true }));
    expect(s.current).toBe(before);
    s.press(down(p.grid, { ctrlKey: true }));
    expect(s.current).toBe(before);

    const w = createSelection({ apple: false });
    w.press(down(p.cardButton, { ctrlKey: true }));
    w.press(down(p.occButton, { ctrlKey: true }));
    expect(w.current).toEqual({ ...R, items: [B, R] });
    w.press(down(p.occButton, { ctrlKey: true }));
    expect(w.current).toEqual(one(B));
  });

  it("press: Shift on a sidebar row extends from the anchor; Shift on a calendar item toggles", () => {
    const p = rows();
    const s = createSelection({ apple: true, range });
    s.press(down(p.titles[0]));
    expect(s.current).toEqual(one(R1));
    s.press(down(p.titles[2], { shiftKey: true }));
    expect(s.current).toEqual({ ...R3, items: [R1, R2, R3], anchor: "t:1" });
    s.press(down(p.cardButton, { shiftKey: true }));
    expect(s.current).toEqual({ ...B, items: [R1, R2, R3, B], anchor: "t:1" });
    s.press(down(p.cardButton, { shiftKey: true }));
    expect(s.current?.items).toEqual([R1, R2, R3]);
    // A ⌘-click moves the anchor (to the ⌘-clicked row, added or removed).
    s.press(down(p.titles[1], { metaKey: true }));
    expect(s.current?.anchor).toBe("t:2");
    s.press(down(p.titles[2], { shiftKey: true }));
    expect(s.current).toEqual({ ...R3, items: [R2, R3], anchor: "t:2" });
  });

  it("press: a plain press on a member keeps the set; click collapses to it; no click after a press keeps the set", () => {
    const p = page();
    const s = createSelection({ apple: true });
    s.press(down(p.title));
    s.press(down(p.cardButton, { metaKey: true }));
    const set = s.current;
    expect(set?.items).toEqual([A, B]);
    s.press(down(p.title));
    expect(s.current).toBe(set);
    s.release(up("pointerup"));
    expect(s.current).toBe(set);
    s.click(click());
    expect(s.current).toEqual(one(A));

    // A drag: its click is swallowed in the capture phase and never reaches the window.
    s.press(down(p.cardButton, { metaKey: true }));
    const dragged = s.current;
    s.press(down(p.cardButton));
    s.release(up("pointerup"));
    expect(s.current).toBe(dragged);
    // A later keyboard activation's click (detail 0) is no press's click.
    s.click(click(0));
    expect(s.current).toBe(dragged);
    // Nor does a click collapse after a press that was not on a member.
    s.press(down(p.cardButton, { metaKey: true }));
    s.press(down(p.cardButton, { metaKey: true }));
    const again = s.current;
    s.click(click());
    expect(s.current).toBe(again);
    // A single selection: a press on it is today's (nothing changes).
    s.set(B);
    const single = s.current;
    s.press(down(p.cardButton));
    s.click(click());
    expect(s.current).toBe(single);
  });

  it("press: ⌘ / Ctrl, Shift or ⌥ on empty space in a surface keeps the set; a plain press there clears; any modifier press on a checkbox changes nothing; a press inside [data-selection-own] changes nothing", () => {
    const p = page();
    const s = createSelection({ apple: true });
    s.selectMany([A, B], { add: false });
    const set = s.current;
    for (const t of [p.grid, p.header]) {
      for (const mod of [{ shiftKey: true }, { altKey: true }]) {
        s.press(down(t, mod));
        expect(s.current).toBe(set);
      }
    }
    for (const mod of [{ metaKey: true }, { shiftKey: true }, { ctrlKey: true }, { altKey: true }]) {
      for (const t of [p.check, p.check.children[0]!, p.cardCheck, p.occCheck]) {
        s.press(down(t, mod));
        expect(s.current).toBe(set);
      }
    }
    for (const mod of [{}, { metaKey: true }, { shiftKey: true }]) {
      s.press(down(p.dateLabel, mod));
      expect(s.current).toBe(set);
    }
    // A ⌘, Shift or ⌥ press on anything in a surface that is no task item keeps the set too: the grid,
    // the header, a list row, empty sidebar space, the search field.
    for (const t of [p.grid, p.header, p.listRow, p.empty, p.scroller, p.field]) {
      for (const mod of [{ metaKey: true }, { shiftKey: true }, { altKey: true }]) {
        s.press(down(t, mod));
        expect(s.current).toBe(set);
      }
    }
    // Off Apple the toggle modifier is Ctrl; ⌘ (the Windows key) there is no selection modifier.
    const w = createSelection({ apple: false });
    w.selectMany([A, B], { add: false });
    const wset = w.current;
    for (const t of [p.grid, p.listRow, p.empty]) {
      w.press(down(t, { ctrlKey: true }));
      expect(w.current).toBe(wset);
    }
    w.press(down(p.grid, { metaKey: true }));
    expect(w.current).toBeNull();
    // Only a plain press clears.
    s.press(down(p.empty));
    expect(s.current).toBeNull();
    s.selectMany([A, B], { add: false });
    s.press(down(p.grid));
    expect(s.current).toBeNull();
    // A plain press on a checkbox selects its task, as today.
    s.press(down(p.cardCheck));
    expect(s.current).toEqual(one(B));
  });

  it("focusin during a mouse press is ignored; after it a focused member becomes the primary with the set kept; a focused non-member selects alone", () => {
    vi.useFakeTimers();
    const p = page();
    const s = createSelection({ apple: true });
    s.press(down(p.cardButton, { metaKey: true }));
    s.release(up("pointerup"));
    s.press(down(p.title, { metaKey: true }));
    s.release(up("pointerup"));
    s.press(down(p.title, { metaKey: true }));
    expect(s.current).toEqual({ ...B, items: [B], anchor: A.key });
    // The button's own focusin, between the ⌘-press that toggled it out and the release.
    s.track(at(p.title));
    expect(s.current).toEqual({ ...B, items: [B], anchor: A.key });
    // A focus on a non-item while the press is down (the search field focused mid-drag) clears nothing either.
    s.track(at(p.field));
    expect(s.current).toEqual({ ...B, items: [B], anchor: A.key });
    s.release(up("pointercancel"));
    // A pen press is ignored too until its release.
    s.press(down(p.occButton, { pointerType: "pen" }));
    s.track(at(p.occButton));
    expect(s.current?.id).toBe("b");
    s.release(up("pointerup"));
    expect(s.current).toEqual(one(R));
    // The press stays the press until its click has passed (a task later): a label's focus in that click is ignored.
    s.track(at(p.cardButton));
    expect(s.current).toEqual(one(R));
    vi.runAllTimers();

    s.selectMany([A, B, R], { add: false, primary: R });
    s.track(at(p.cardButton));
    expect(s.current).toEqual({ ...B, items: [A, B, R] });
    // The same item focused again keeps the object.
    const before = s.current;
    s.track(at(p.cardCheck));
    expect(s.current).toBe(before);
    s.selectMany([A, B], { add: false });
    s.track(at(p.occButton));
    expect(s.current).toEqual(one(R));
    // Inside a surface, a non-item still clears; inside [data-selection-own] nothing changes.
    s.selectMany([A, B], { add: false });
    const set = s.current;
    s.track(at(p.dateLabel));
    expect(s.current).toBe(set);
    s.track(at(p.field));
    expect(s.current).toBeNull();
  });

  it("a ⌘-press on a checkbox only completes: the control's focus after the release (a label's, in its click) selects nothing; a later press's focus is tracked again", () => {
    vi.useFakeTimers();
    const p = page();
    const s = createSelection({ apple: true });
    s.press(down(p.check.children[0]!, { metaKey: true }));
    s.release(up("pointerup"));
    s.click(click());
    s.track(at(p.check.children[0]!));
    expect(s.current).toBeNull();
    // A second press before the first one's timer: the old timer does not end the new press.
    s.press(down(p.cardCheck, { metaKey: true }));
    vi.runAllTimers();
    s.track(at(p.cardCheck));
    expect(s.current).toBeNull();
    s.release(up("pointercancel"));
    // A cancel has no click: its focus afterwards is tracked at once.
    s.track(at(p.cardCheck));
    expect(s.current).toEqual(one(B));
  });

  it("a key press ends a released press before its timer (a timer waits behind input tasks): the focus it moves is tracked; while the button is down it ends nothing", () => {
    vi.useFakeTimers();
    const p = page();
    const s = createSelection({ apple: true });
    s.press(down(p.grid));
    s.release(up("pointerup"));
    // Still the release's task: a label's focus in its click is the press's.
    s.track(at(p.cardButton));
    expect(s.current).toBeNull();
    // Tab, the timer not yet run: an input after that task, so its focus is no longer the press's.
    s.key();
    s.track(at(p.cardButton));
    expect(s.current).toEqual(one(B));
    // ⌘ pressed mid-drag: the button is still down, the press goes on.
    s.press(down(p.grid));
    s.key();
    s.track(at(p.occButton));
    expect(s.current).toBeNull();
    // A right press's menu (its release may never come) ends a task later, or at the next key press too.
    s.press(down(p.cardButton, { button: 2 }));
    s.menu(at(p.cardButton));
    s.key();
    s.track(at(p.occButton));
    expect(s.current).toEqual(one(R));
    vi.runAllTimers();
  });

  it("menu: a right-click on a sidebar row or a calendar card outside the set collapses to it; on a member keeps the set; on anything else changes nothing", () => {
    const p = page();
    const s = createSelection({ apple: true });
    s.selectMany([A, B], { add: false });
    const set = s.current;
    for (const t of [p.title, p.cardButton, p.cardCheck, p.grid, p.toolbar, p.dateLabel, null]) {
      s.menu(t === null ? null : at(t));
      expect(s.current).toBe(set);
    }
    s.selectMany([B, R], { add: false });
    s.menu(at(p.title));
    expect(s.current).toEqual(one(A));
    // The calendar's task menu (owner 2026-11-22): a card outside the set, its checkbox included, an occurrence by its date.
    s.selectMany([A, B], { add: false });
    s.menu(at(p.occCheck));
    expect(s.current).toEqual(one(R));
    s.selectMany([A, R], { add: false });
    s.menu(at(p.cardButton));
    expect(s.current).toEqual(one(B));
  });

  it("a right-press + focusin on a calendar card outside the set changes nothing; its menu then selects the card alone", () => {
    vi.useFakeTimers();
    const p = page();
    const s = createSelection({ apple: true });
    s.selectMany([A, B], { add: false });
    const set = s.current;
    // The browser focuses the card's button on the right mousedown; the menu (the app's task menu) follows.
    s.press(down(p.occButton, { button: 2 }));
    s.track(at(p.occButton));
    expect(s.current).toBe(set);
    s.menu(at(p.occButton));
    expect(s.current).toEqual(one(R));
    s.selectMany([A, B], { add: false });
    const again = s.current;
    s.release(up("pointerup"));
    s.track(at(p.occButton));
    expect(s.current).toBe(again);
    // With no selection either; a middle press too.
    s.set(null);
    s.press(down(p.cardButton, { button: 1 }));
    s.track(at(p.cardButton));
    expect(s.current).toBeNull();
    // The press ends a task after its release (or after its menu, whose release may never come): focus tracks again.
    s.release(up("pointerup"));
    vi.runAllTimers();
    s.track(at(p.cardButton));
    expect(s.current).toEqual(one(B));
    s.set(null);
    s.press(down(p.cardButton, { button: 2 }));
    s.menu(at(p.cardButton));
    vi.runAllTimers();
    s.track(at(p.occButton));
    expect(s.current).toEqual(one(R));
  });

  it("a right-press + focusin on a calendar member does not change the primary", () => {
    const p = page();
    const s = createSelection({ apple: true });
    s.selectMany([A, B, R], { add: false, primary: A });
    const set = s.current;
    s.press(down(p.cardButton, { button: 2 }));
    s.track(at(p.cardButton));
    s.menu(at(p.cardButton));
    expect(s.current).toBe(set);
    expect(s.current?.id).toBe("a");
  });

  it("toggleMany: every item already selected → they are removed (the rest stays), else they are added with the first as the primary; no items change nothing", () => {
    const s = createSelection();
    s.selectMany([A, B], { add: false });
    s.toggleMany([R]);
    expect(s.current).toEqual({ ...R, items: [A, B, R], anchor: A.key });
    // Only some of the day's items selected: the others join, the primary is the day's first.
    s.toggleMany([B, R, { id: "x", surface: "calendar" }]);
    expect(s.current).toEqual({ ...B, items: [A, B, R, { id: "x", surface: "calendar" }], anchor: A.key });
    // All of them selected: removed, whatever order; a removed primary passes to the last remaining item.
    s.toggleMany([{ id: "x", surface: "calendar" }, B]);
    expect(s.current).toEqual({ ...R, items: [A, R], anchor: A.key });
    s.toggleMany([]);
    expect(s.current).toEqual({ ...R, items: [A, R], anchor: A.key });
    // Identity is the task and its occurrence: the series' current card and its upcoming one are two.
    s.toggleMany([{ id: "r", surface: "calendar" }]);
    expect(s.current?.items.map((i) => i.occurrence)).toEqual([undefined, "2026-11-20", undefined]);
    // The last items gone clear; with nothing selected, toggling adds.
    s.toggleMany([A, R, { id: "r", surface: "calendar" }]);
    expect(s.current).toBeNull();
    s.toggleMany([B]);
    expect(s.current).toEqual(one(B));
  });

  it("quietly: a focus inside it selects nothing, also nested; after it the focus is tracked again", () => {
    const p = page();
    const s = createSelection();
    s.selectMany([A, B], { add: false });
    const set = s.current;
    expect(s.quietly(() => (s.track(at(p.field)), 7))).toBe(7);
    expect(s.current).toBe(set);
    s.quietly(() => s.quietly(() => s.track(at(p.occButton))));
    expect(s.current).toBe(set);
    expect(() =>
      s.quietly(() => {
        throw new Error("x");
      }),
    ).toThrow("x");
    s.track(at(p.field)); // not quiet any more (a throw ends it too)
    expect(s.current).toBeNull();
  });

  it("R12: a panel switch keeps the set's calendar items: the sidebar items go, and the panel header's programmatic focus (inside the sidebar surface) clears nothing", () => {
    const p = page();
    const s = createSelection();
    s.selectMany([A, B, R], { add: false, primary: A });
    s.remove((i) => i.surface === "sidebar"); // `Shell.switchPanel`
    s.quietly(() => s.track(at(p.field))); // the focus port's `Sidebar.focusHeader()`
    expect(s.current).toEqual({ ...R, items: [B, R], anchor: A.key });
    // The same focus outside `quietly` is a focus on a non-item in a surface: it clears (the bug R12 fixes).
    s.track(at(p.field));
    expect(s.current).toBeNull();
  });

  it("step: the moved item becomes the selection alone, or with add joins the set as its primary; the focus it moves is not tracked; nothing moved changes nothing", () => {
    const p = page();
    const s = createSelection();
    s.selectMany([A, B], { add: false });
    expect(s.step(() => (s.track(at(p.occButton)), R))).toEqual(R);
    expect(s.current).toEqual(one(R));
    s.selectMany([A, B], { add: false });
    s.step(() => (s.track(at(p.occButton)), R), true);
    expect(s.current).toEqual({ ...R, items: [A, B, R], anchor: A.key });
    const before = s.current;
    expect(s.step(() => undefined, true)).toBeUndefined();
    expect(s.current).toBe(before);
    // With nothing selected, add falls back to a single selection.
    s.set(null);
    s.step(() => R, true);
    expect(s.current).toEqual(one(R));
  });

  it("follow moves each item to its replacement and merges duplicates; the primary follows", () => {
    const s = createSelection({ apple: true });
    const r21 = { id: "r", surface: "calendar" as const, occurrence: "2026-11-21" };
    const x = { id: "x", surface: "sidebar" as const, key: "t:x" };
    s.selectMany([R, x, r21], { add: false, primary: R });
    s.follow([
      { from: { id: "r", occurrence: "2026-11-20" }, to: { id: "c1" } },
      { from: { id: "r", occurrence: "2026-11-21" }, to: { id: "c1" } },
    ]);
    expect(s.current).toEqual({ id: "c1", surface: "calendar", items: [{ id: "c1", surface: "calendar" }, x] });
    // A sidebar item stays the sidebar's (its row key belongs to the old task: dropped).
    s.follow([{ from: { id: "x" }, to: { id: "y" } }]);
    expect(s.current?.items).toEqual([{ id: "c1", surface: "calendar" }, { id: "y", surface: "sidebar" }]);
    // A move of no item changes nothing.
    const before = s.current;
    s.follow([{ from: { id: "zz" }, to: { id: "c2" } }]);
    expect(s.current).toBe(before);
    // A single selection follows as `select` does.
    s.set({ id: "r", surface: null, occurrence: "2026-11-20" });
    s.follow([{ from: { id: "r", occurrence: "2026-11-20" }, to: { id: "r", occurrence: "2026-11-27" } }]);
    expect(s.current).toEqual(one({ id: "r", surface: "calendar", occurrence: "2026-11-27" }));
  });

  it("adopt of a member collapses to it (surface and occurrence kept); of another task selects it alone with surface null", () => {
    const s = createSelection({ apple: true });
    s.selectMany([A, R], { add: false });
    s.adopt("r");
    expect(s.current).toEqual(one(R));
    s.selectMany([A, R], { add: false });
    s.adopt("a");
    expect(s.current).toEqual(one(A));
    s.selectMany([A, B], { add: false });
    s.adopt("z");
    expect(s.current).toEqual(one({ id: "z", surface: null }));
  });

  it("set and select collapse a set to one item", () => {
    const s = createSelection({ apple: true });
    s.selectMany([A, B], { add: false });
    s.set(R);
    expect(s.current).toEqual(one(R));
    s.selectMany([A, B], { add: false });
    s.select({ id: "copy" });
    // The primary (A) is the sidebar's, so the copy is the sidebar's item, as `select` picks it.
    expect(s.current).toEqual(one({ id: "copy", surface: "sidebar" }));
  });
});

type PointerInit = {
  button?: number;
  isPrimary?: boolean;
  pointerType?: string;
  pointerId?: number;
  offsetX?: number;
  offsetY?: number;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
};
const NO_MODIFIERS = { metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
const down = (target: unknown, o: PointerInit = {}) =>
  ({ type: "pointerdown", button: 0, isPrimary: true, pointerType: "mouse", pointerId: 1, offsetX: 0, offsetY: 0, target, ...NO_MODIFIERS, ...o }) as unknown as PointerEvent;
const up = (type: "pointerup" | "pointercancel", o: PointerInit = {}) => ({ type, pointerId: 1, ...o }) as unknown as PointerEvent;
/** A window `click`: `detail` 0 is a keyboard activation (Enter / Space on a button), never a press's click. */
const click = (detail = 1) => ({ type: "click", detail }) as unknown as MouseEvent;

describe("guardSelection", () => {
  it("select names a task the store gets later in the same turn (a command's copy): the guard keeps it", () => {
    const a = fakeEngine({ reactive: true, tasks: [task("t1")] });
    const s = createSelection();
    const stop = $effect.root(() => guardSelection(s, () => ({ name: "home" }), () => a));
    try {
      flushSync();
      s.set({ id: "t1", surface: "calendar" });
      flushSync();
      // As the runner does: the command's `run` calls `select`, then the engine writes the step.
      s.select({ id: "copy" });
      a.tasks.set("copy", task("copy"));
      flushSync();
      expect(s.current?.id).toBe("copy");
    } finally {
      stop();
    }
  });

  it("clears the selection on an engine change and on a route change, and when its task is trashed or gone", () => {
    const a = fakeEngine({ reactive: true, tasks: [task("t1"), task("t2")] });
    const engine = new Cell<typeof a | undefined>(a);
    const route = new Cell<{ name: string }>({ name: "home" });
    const s = createSelection();
    const stop = $effect.root(() => guardSelection(s, () => route.value, () => engine.value));
    try {
      flushSync();
      s.set({ id: "t1", surface: "sidebar", key: "t:t1" });
      flushSync();
      expect(s.current?.id).toBe("t1");

      engine.value = fakeEngine({ reactive: true, tasks: [task("t1")] });
      flushSync();
      expect(s.current).toBeNull();

      s.set({ id: "t1", surface: "calendar" });
      flushSync();
      expect(s.current?.id).toBe("t1");
      route.value = { name: "settings" };
      flushSync();
      expect(s.current).toBeNull();

      route.value = { name: "home" };
      engine.value = a;
      flushSync();
      s.set({ id: "t2", surface: "calendar" });
      flushSync();
      expect(s.current?.id).toBe("t2");
      a.tasks.set("t2", { ...a.tasks.get("t2")!, deletedAt: ts(1), trashBatchId: "b" });
      flushSync();
      expect(s.current).toBeNull();

      s.set({ id: "gone", surface: null });
      flushSync();
      expect(s.current).toBeNull();
    } finally {
      stop();
    }
  });

  it("clears a selection whose occurrence stops being one (R14, A21): skipped on another device; a valid one stays", () => {
    // A daily all-day series at Mon 16 Nov: 18 Nov is an upcoming occurrence.
    const e = fakeEngine({ reactive: true, tasks: [repeating("r", "FREQ=DAILY", "2026-11-16"), task("t1")] });
    const s = createSelection();
    const stop = $effect.root(() => guardSelection(s, () => ({ name: "home" }), () => e));
    try {
      flushSync();
      s.set({ id: "r", surface: "calendar", occurrence: "2026-11-18" });
      flushSync();
      expect(s.current?.occurrence).toBe("2026-11-18");
      // A delta: another occurrence is skipped; this one stays.
      e.tasks.set("r", { ...e.tasks.get("r")!, exdates: ["2026-11-19"] });
      flushSync();
      expect(s.current?.occurrence).toBe("2026-11-18");
      // A delta: this one is skipped. The selection clears (not merely the occurrence: the task's
      // other occurrence would become the subject of x / ⌫).
      e.tasks.set("r", { ...e.tasks.get("r")!, exdates: ["2026-11-18", "2026-11-19"] });
      flushSync();
      expect(s.current).toBeNull();
      // The rule stopped: the series' occurrences are gone.
      s.set({ id: "r", surface: "calendar", occurrence: "2026-11-17" });
      flushSync();
      e.tasks.set("r", { ...e.tasks.get("r")!, rrule: "" });
      flushSync();
      expect(s.current).toBeNull();
      // A selection without an occurrence is not the guard's.
      s.set({ id: "r", surface: "calendar" });
      flushSync();
      expect(s.current?.id).toBe("r");
    } finally {
      stop();
    }
  });

  it("a trashed member leaves the set, the rest stays", () => {
    const e = fakeEngine({ reactive: true, tasks: [task("t1"), task("t2"), task("t3")] });
    const s = createSelection({ apple: true });
    const stop = $effect.root(() => guardSelection(s, () => ({ name: "home" }), () => e));
    try {
      flushSync();
      const items = ["t1", "t2", "t3"].map((id) => ({ id, surface: "calendar" as const }));
      s.selectMany(items, { add: false, primary: items[1] });
      flushSync();
      e.tasks.set("t3", { ...e.tasks.get("t3")!, deletedAt: ts(1), trashBatchId: "b" });
      flushSync();
      expect(s.current).toEqual({ ...items[1], items: [items[0], items[1]] });
      // A trashed primary hands over to the last remaining item.
      e.tasks.set("t2", { ...e.tasks.get("t2")!, deletedAt: ts(1), trashBatchId: "b" });
      flushSync();
      expect(s.current).toEqual({ ...items[0], items: [items[0]] });
    } finally {
      stop();
    }
  });

  it("a stale occurrence member leaves the set; the series' other items stay", () => {
    const e = fakeEngine({ reactive: true, tasks: [repeating("r", "FREQ=DAILY", "2026-11-16"), task("t1")] });
    const s = createSelection({ apple: true });
    const stop = $effect.root(() => guardSelection(s, () => ({ name: "home" }), () => e));
    try {
      flushSync();
      const o18 = { id: "r", surface: "calendar" as const, occurrence: "2026-11-18" };
      const o19 = { id: "r", surface: "calendar" as const, occurrence: "2026-11-19" };
      const row = { id: "r", surface: "sidebar" as const, key: "t:r" };
      s.selectMany([o18, o19, row], { add: false, primary: o19 });
      flushSync();
      e.tasks.set("r", { ...e.tasks.get("r")!, exdates: ["2026-11-19"] });
      flushSync();
      expect(s.current).toEqual({ ...row, items: [o18, row] });
    } finally {
      stop();
    }
  });

  it("the last member gone clears; a route change clears a set", () => {
    const e = fakeEngine({ reactive: true, tasks: [task("t1"), task("t2"), task("t3")] });
    const route = new Cell<{ name: string }>({ name: "home" });
    const s = createSelection({ apple: true });
    const stop = $effect.root(() => guardSelection(s, () => route.value, () => e));
    try {
      flushSync();
      s.selectMany([{ id: "t1", surface: "calendar" }, { id: "gone", surface: "calendar" }], { add: false });
      flushSync();
      expect(s.current?.items).toEqual([{ id: "t1", surface: "calendar" }]);
      e.tasks.delete("t1");
      flushSync();
      expect(s.current).toBeNull();
      s.selectMany([{ id: "t2", surface: "calendar" }, { id: "t3", surface: "sidebar", key: "t:t3" }], { add: false });
      flushSync();
      expect(s.current?.items).toHaveLength(2);
      route.value = { name: "settings" };
      flushSync();
      expect(s.current).toBeNull();
    } finally {
      stop();
    }
  });
});

/**
 * A sidebar of list rows (spec §4.2, ADR 0039) as `Sidebar` renders them: the Inbox's slot (`data-list-id`,
 * no `data-list-item`) and three custom lists' slots, each with its name button (`data-list-name`), its
 * chevron, `⋯` and `+` buttons and (L1) the rename field; a task slot; a calendar card.
 */
function listPage() {
  const slot = (id: string, custom: boolean, ...children: Node[]) =>
    el({ "data-key": `l:${id}`, "data-list-id": id, ...(custom ? { "data-list-item": id } : {}) }, ...children);
  const name = (id: string) => tagged("button", { "data-list-name": "", id: `name-${id}` });
  const inboxName = name("inbox");
  const inbox = slot("inbox", false, inboxName);
  const names = [name("L1"), name("L2"), name("L3")] as const;
  const chevron = tagged("button", { "aria-label": "Collapse" });
  const more = tagged("button", { "aria-label": "More" });
  const add = tagged("button", { "aria-label": "Add task" });
  const rename = tagged("input", { type: "text" });
  const l1 = slot("L1", true, chevron, names[0], rename, more, add);
  const l2More = tagged("button", { "aria-label": "More" });
  const l2 = slot("L2", true, names[1], l2More);
  const l3 = slot("L3", true, names[2]);
  const title = el();
  const taskSlot = el({ "data-key": "t:L1:a", "data-task-id": "a" }, title);
  const empty = el({ "data-key": "add:L1" });
  const sidebar = el({ "data-surface": "sidebar" }, el({}, inbox, l1, l2, l3, taskSlot, empty));
  const cardButton = el({ "data-task-open": "", "data-task-id": "b" });
  const grid = el({}, el({ "data-task-item": "" }, cardButton));
  const calendar = el({ "data-surface": "calendar" }, grid);
  el({}, sidebar, calendar);
  return { inbox, inboxName, l1, l2, l3, names, chevron, more, add, rename, l2More, title, empty, cardButton, grid };
}

/** The shown custom list rows in the sidebar's order (`Shell` asks the sidebar). */
const LIST_ROWS = ["L1", "L2", "L3"];
const listRange = (anchor: string, to: string) => {
  const a = LIST_ROWS.indexOf(anchor);
  const b = LIST_ROWS.indexOf(to);
  return a < 0 || b < 0 ? undefined : LIST_ROWS.slice(Math.min(a, b), Math.max(a, b) + 1);
};

describe("list set", () => {
  it("⌘-press toggles a list; removing the last clears", () => {
    const p = listPage();
    const s = createSelection({ apple: true, listRange });
    expect(s.lists).toBeNull();
    s.press(down(p.names[0], { metaKey: true }));
    expect(s.lists).toEqual(["L1"]);
    expect(s.listAnchor).toBe("L1");
    // The slot itself (not the name) is the row too.
    s.press(down(p.l2, { metaKey: true }));
    expect(s.lists).toEqual(["L1", "L2"]);
    expect(s.listAnchor).toBe("L2");
    s.press(down(p.names[0], { metaKey: true }));
    expect(s.lists).toEqual(["L2"]);
    expect(s.listAnchor).toBe("L1");
    s.press(down(p.names[1], { metaKey: true }));
    expect(s.lists).toBeNull();
    // Off Apple the toggle modifier is Ctrl; ⌘ (Win) is a plain press.
    const w = createSelection({ apple: false });
    w.press(down(p.names[0], { ctrlKey: true }));
    expect(w.lists).toEqual(["L1"]);
    w.press(down(p.names[1], { metaKey: true }));
    expect(w.lists).toBeNull();
    // Ctrl on Apple is the context menu's press: `menu` decides.
    s.press(down(p.names[0], { ctrlKey: true }));
    expect(s.lists).toBeNull();
  });

  it("Shift ranges from the anchor via listRange; no anchor → toggle", () => {
    const p = listPage();
    const s = createSelection({ apple: true, listRange });
    s.press(down(p.names[2], { shiftKey: true }));
    expect(s.lists).toEqual(["L3"]);
    expect(s.listAnchor).toBe("L3");
    s.press(down(p.names[0], { shiftKey: true }));
    expect(s.lists).toEqual(["L1", "L2", "L3"]);
    expect(s.listAnchor).toBe("L3");
    // The range replaces the set; the anchor stays.
    s.press(down(p.names[1], { shiftKey: true }));
    expect(s.lists).toEqual(["L2", "L3"]);
    expect(s.listAnchor).toBe("L3");
    // The anchor not shown (no range): a toggle.
    const hidden = createSelection({ apple: true, listRange: () => undefined });
    hidden.press(down(p.names[0], { metaKey: true }));
    hidden.press(down(p.names[2], { shiftKey: true }));
    expect(hidden.lists).toEqual(["L1", "L3"]);
    // Without `listRange` every Shift press toggles.
    const bare = createSelection({ apple: true });
    bare.press(down(p.names[0], { metaKey: true }));
    bare.press(down(p.names[1], { shiftKey: true }));
    expect(bare.lists).toEqual(["L1", "L2"]);
    // A cleared set drops its anchor: the next Shift press starts afresh.
    s.press(down(p.empty));
    expect(s.lists).toBeNull();
    expect(s.listAnchor).toBeUndefined();
    s.press(down(p.names[0], { shiftKey: true }));
    expect(s.lists).toEqual(["L1"]);
  });

  it("a press on the Inbox's slot is empty space", () => {
    const p = listPage();
    const s = createSelection({ apple: true, listRange });
    for (const mod of [{ metaKey: true }, { shiftKey: true }]) {
      s.press(down(p.inboxName, mod));
      expect(s.lists).toBeNull();
      expect(s.current).toBeNull();
    }
    // A modifier press keeps either kind of set; a plain one clears it.
    s.press(down(p.names[0], { metaKey: true }));
    s.press(down(p.inboxName, { metaKey: true }));
    s.press(down(p.inboxName, { shiftKey: true }));
    expect(s.lists).toEqual(["L1"]);
    s.press(down(p.inboxName));
    expect(s.lists).toBeNull();
    s.set({ id: "a", surface: "sidebar", key: "t:L1:a" });
    s.press(down(p.inboxName, { metaKey: true }));
    expect(s.current?.id).toBe("a");
    s.press(down(p.inbox));
    expect(s.current).toBeNull();
  });

  it("a modifier press on a list's control does nothing", () => {
    const p = listPage();
    const s = createSelection({ apple: true, listRange });
    for (const c of [p.chevron, p.more, p.add, p.rename]) {
      for (const mod of [{ metaKey: true }, { shiftKey: true }, { altKey: true }]) {
        s.press(down(c, mod));
        expect(s.lists).toBeNull();
      }
    }
    s.press(down(p.names[1], { metaKey: true }));
    for (const mod of [{ metaKey: true }, { shiftKey: true }]) s.press(down(p.chevron, mod));
    expect(s.lists).toEqual(["L2"]);
    // A task set is kept too (as a modifier press on a list row is today).
    s.set({ id: "a", surface: "sidebar", key: "t:L1:a" });
    const set = s.current;
    s.press(down(p.more, { metaKey: true }));
    expect(s.current).toBe(set);
  });

  it("a plain press on a non-member clears the list set; on a member's control keeps it", () => {
    const p = listPage();
    const s = createSelection({ apple: true, listRange });
    s.press(down(p.names[0], { metaKey: true }));
    s.press(down(p.names[1], { metaKey: true }));
    const set = s.lists;
    for (const c of [p.chevron, p.more, p.add, p.rename]) {
      s.press(down(c));
      s.click(click());
      expect(s.lists).toBe(set);
    }
    // A non-member's control, then its row.
    s.press(down(p.l2More));
    expect(s.lists).toBe(set); // L2 is a member
    s.press(down(p.names[2]));
    expect(s.lists).toBeNull();
    s.press(down(p.names[2], { metaKey: true }));
    s.press(down(p.more));
    expect(s.lists).toBeNull();
    // A plain press on a list row with a task set clears it (empty space, as today).
    s.set({ id: "a", surface: "sidebar", key: "t:L1:a" });
    s.press(down(p.names[0]));
    expect(s.current).toBeNull();
  });

  it("a plain press on a member holds until click; the click clears; no click keeps", () => {
    const p = listPage();
    const s = createSelection({ apple: true, listRange });
    s.press(down(p.names[0], { metaKey: true }));
    s.press(down(p.names[1], { metaKey: true }));
    const set = s.lists;
    s.press(down(p.names[1]));
    expect(s.lists).toBe(set);
    s.release(up("pointerup"));
    expect(s.lists).toBe(set);
    s.click(click());
    expect(s.lists).toBeNull();
    // A drag: its click never reaches the window; the next press starts afresh.
    s.press(down(p.names[0], { metaKey: true }));
    s.press(down(p.names[1], { metaKey: true }));
    const dragged = s.lists;
    s.press(down(p.l1));
    s.release(up("pointerup"));
    expect(s.lists).toBe(dragged);
    // A keyboard activation's click (detail 0) is no press's click.
    s.click(click(0));
    expect(s.lists).toBe(dragged);
    // A click after a press that held nothing changes nothing.
    s.press(down(p.names[2], { metaKey: true }));
    s.click(click());
    expect(s.lists).toEqual(["L1", "L2", "L3"]);
  });

  it("focus on a list row keeps the list set", () => {
    const p = listPage();
    const s = createSelection({ apple: true, listRange });
    s.press(down(p.names[0], { metaKey: true }));
    s.release(up("pointerup"));
    s.key(); // the press's hold ends: focus is tracked again
    const set = s.lists;
    for (const t of [p.names[2], p.l3, p.more, p.rename, p.inboxName]) {
      s.track(at(t));
      expect(s.lists).toBe(set);
    }
    // A focus on a task item is today's: it selects the task, which drops the list set.
    s.track(at(p.title));
    expect(s.lists).toBeNull();
    expect(s.current?.id).toBe("a");
    // A task set clears on a focus onto a list row, as today.
    s.track(at(p.names[1]));
    expect(s.current).toBeNull();
    // Anything else in a surface clears the list set.
    s.press(down(p.names[0], { metaKey: true }));
    s.release(up("pointerup"));
    s.key();
    s.track(at(p.empty));
    expect(s.lists).toBeNull();
  });

  it("menu on a member keeps, on a non-member clears", () => {
    const p = listPage();
    const s = createSelection({ apple: true, listRange });
    s.press(down(p.names[0], { metaKey: true }));
    s.press(down(p.names[1], { metaKey: true }));
    const set = s.lists;
    s.menu(at(p.names[1]));
    s.menu(at(p.more));
    expect(s.lists).toBe(set);
    // Empty space changes nothing, as for tasks.
    s.menu(at(p.empty));
    expect(s.lists).toBe(set);
    s.menu(at(p.names[2]));
    expect(s.lists).toBeNull();
    // The Inbox is a list outside the set too.
    s.press(down(p.names[0], { metaKey: true }));
    s.menu(at(p.inboxName));
    expect(s.lists).toBeNull();
    // A menu on a list row with a task set changes nothing (as today).
    s.set({ id: "a", surface: "sidebar", key: "t:L1:a" });
    const tasks = s.current;
    s.menu(at(p.names[0]));
    expect(s.current).toBe(tasks);
    // A menu on a task item outside the set selects it, which drops a list set.
    s.press(down(p.names[0], { metaKey: true }));
    s.menu(at(p.cardButton));
    expect(s.lists).toBeNull();
    expect(s.current?.id).toBe("b");
  });

  it("a task selection clears the list set and back", () => {
    const p = listPage();
    const s = createSelection({ apple: true, listRange });
    const lists = () => {
      s.press(down(p.names[0], { metaKey: true }));
      expect(s.lists).toEqual(["L1"]);
    };
    lists();
    s.set({ id: "a", surface: "sidebar", key: "t:L1:a" });
    expect(s.lists).toBeNull();
    expect(s.listAnchor).toBeUndefined();
    lists();
    s.toggle({ id: "b", surface: "calendar" });
    expect(s.lists).toBeNull();
    lists();
    s.step(() => ({ id: "a", surface: "sidebar", key: "t:L1:a" }));
    expect(s.lists).toBeNull();
    lists();
    s.press(down(p.cardButton, { metaKey: true }));
    expect(s.lists).toBeNull();
    lists();
    s.press(down(p.title));
    expect(s.lists).toBeNull();
    // And back: a list toggle drops the task set and its mark.
    s.press(down(p.cardButton, { metaKey: true }));
    expect(s.marked).toBe(true);
    s.press(down(p.names[1], { metaKey: true }));
    expect(s.current).toBeNull();
    expect(s.marked).toBe(false);
    expect(s.lists).toEqual(["L2"]);
    // `set(null)` clears both kinds; `clearLists` the list set only.
    s.set(null);
    expect(s.lists).toBeNull();
    lists();
    s.clearLists();
    expect(s.lists).toBeNull();
    expect(s.listAnchor).toBeUndefined();
    // A plain press elsewhere in a surface clears it.
    lists();
    s.press(down(p.grid));
    expect(s.lists).toBeNull();
  });

  it("a touch tap on a list row acts as a plain press", () => {
    const p = listPage();
    const s = createSelection({ apple: true, listRange });
    // No list set is built on touch, nor with a pen's modifiers.
    s.press(down(p.names[0], { pointerType: "touch", metaKey: true }));
    s.release(up("pointerup"));
    expect(s.lists).toBeNull();
    s.press(down(p.names[0], { pointerType: "pen", metaKey: true }));
    s.release(up("pointerup"));
    expect(s.lists).toBeNull();
    // On a member: no hold (group drags are mouse-only), the set clears at the release.
    s.press(down(p.names[0], { metaKey: true }));
    s.press(down(p.names[1], { metaKey: true }));
    for (const pointerType of ["touch", "pen"]) {
      const set = s.lists;
      s.press(down(p.names[1], { pointerType }));
      expect(s.lists).toBe(set);
      s.release(up("pointercancel")); // a pan changes nothing
      expect(s.lists).toBe(set);
      s.press(down(p.more, { pointerType }));
      s.release(up("pointerup"));
      expect(s.lists).toBe(set); // a member's control keeps it
      s.press(down(p.names[1], { pointerType }));
      s.release(up("pointerup"));
      expect(s.lists).toBeNull();
      s.press(down(p.names[0], { metaKey: true }));
      s.press(down(p.names[1], { metaKey: true }));
    }
  });

  it("removeLists drops the named lists; the last one gone → null", () => {
    const p = listPage();
    const s = createSelection({ apple: true, listRange });
    s.press(down(p.names[0], { metaKey: true }));
    s.press(down(p.names[1], { metaKey: true }));
    const set = s.lists;
    s.removeLists((id) => id === "L3");
    expect(s.lists).toBe(set);
    s.removeLists((id) => id === "L1");
    expect(s.lists).toEqual(["L2"]);
    s.removeLists(() => true);
    expect(s.lists).toBeNull();
  });
});

describe("guardSelection: lists", () => {
  it("guardSelection: a trashed list leaves the list set; the last one gone → null", () => {
    const p = listPage();
    const e = fakeEngine({ reactive: true, lists: [list("L1"), list("L2"), list("L3")] });
    const route = new Cell<{ name: string }>({ name: "home" });
    const s = createSelection({ apple: true, listRange });
    const stop = $effect.root(() => guardSelection(s, () => route.value, () => e));
    try {
      flushSync();
      s.press(down(p.names[0], { metaKey: true }));
      s.press(down(p.names[1], { metaKey: true }));
      s.press(down(p.names[2], { metaKey: true }));
      flushSync();
      expect(s.lists).toEqual(["L1", "L2", "L3"]);
      e.lists.set("L2", { ...e.lists.get("L2")!, deletedAt: ts(1), trashBatchId: "b" });
      flushSync();
      expect(s.lists).toEqual(["L1", "L3"]);
      e.lists.delete("L1");
      flushSync();
      expect(s.lists).toEqual(["L3"]);
      e.lists.set("L3", { ...e.lists.get("L3")!, deletedAt: ts(2), trashBatchId: "c" });
      flushSync();
      expect(s.lists).toBeNull();
      // A route change clears a list set.
      e.lists.set("L1", list("L1"));
      s.press(down(p.names[0], { metaKey: true }));
      flushSync();
      expect(s.lists).toEqual(["L1"]);
      route.value = { name: "settings" };
      flushSync();
      expect(s.lists).toBeNull();
    } finally {
      stop();
    }
  });
});
