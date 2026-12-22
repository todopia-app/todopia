import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../ui/tokens.css";
import { RepeatMode, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { isApplePlatform, loadDuplicate } from "../../commands";
import { scheduleOf, type Schedule } from "../../model/schedule";
import { isoOf, timed, today } from "../../../../test/calendar-harness";
import { fakeAccess, type FakeEngine } from "../../../../test/commands-fixtures";
import { cover, task } from "../../../../test/sync-fixtures";
import { allDay, allDayOn, at, center, frames, ghostEl, ghostSlot, groupGhosts, home, mount, mounted, pointer, press, rect, scheduleNow, text, timedOn, translate, useGestureHooks } from "../../../../test/gestures-harness";

// The calendar's gesture controller (M3b spec §5.2, Task 5) on the real calendar over real commands: the rubber band, group drag, ⌥-drag copies.
// The harness and the other groups: `test/gestures-harness.ts`. Chromium and WebKit (`browser-webkit` takes every
// calendar browser test).

import * as bandChunk from "./band-chunk";

// The draft loader, real unless a test holds it pending (M5c R1); the band's likewise (multi-selection §6.2).
vi.mock("./draft-chunk", async (importOriginal) => {
  const real = await importOriginal<typeof import("./draft-chunk")>();
  return { ...real, loadDraft: vi.fn(real.loadDraft), loadedDraft: vi.fn(real.loadedDraft) };
});
vi.mock("./band-chunk", async (importOriginal) => {
  const real = await importOriginal<typeof import("./band-chunk")>();
  return { ...real, loadBand: vi.fn(real.loadBand), loadedBand: vi.fn(real.loadedBand) };
});

useGestureHooks();

describe("calendar gestures: the rubber band (multi-selection §6.2)", () => {
  // The app's real selection (`mountCalendar(…, {selection: true})`): a Shift press on empty space
  // keeps the set, and the band's release adds through `onpick(items, "add")`, as `Shell` wires it.
  beforeEach(async () => {
    // `app` preloads the band chunk at idle; the tests start from there.
    await bandChunk.loadBand();
  });

  const SHIFT = { shiftKey: true };
  const bandEl = () => document.querySelector<HTMLElement>(".band");
  const cardOf = (m: { el: HTMLElement }, key: string) => m.el.querySelector<HTMLElement>(`[data-task-item][data-key="${CSS.escape(key)}"]`)!;
  const inSet = (m: { el: HTMLElement }, key: string) => cardOf(m, key).classList.contains("in-set");
  /** A point in day `day`'s column at wall minute `minute` (1 px a minute). */
  const slot = (day: number, minute: number) => {
    const r = rect(document.querySelector(`.ribbon .day[data-date="${isoOf(day)}"]`)!);
    return { x: r.left + r.width / 2, y: r.top + minute };
  };
  /** A point in the header over day `day`, in lane `lane` (28 px a lane). */
  const headerAt = (day: number, lane: number) => {
    const col = rect(document.querySelector(`.ribbon .date-cell[data-date="${isoOf(day)}"]`)!);
    const box = rect(document.querySelector("[data-header-box]")!);
    return { x: col.left + col.width / 2, y: box.top + lane * 28 + 14 };
  };
  const key = (k: string, type = "keydown", o: KeyboardEventInit = {}) =>
    document.body.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, ...o }));
  const cursorAt = (p: { x: number; y: number }) => getComputedStyle(at(p.x, p.y)).cursor;

  it("Shift+drag over empty grid draws a band and adds the three cards it crosses on release", async () => {
    const h = home();
    const m = await mount(
      [timed("t1", h + 1, 600, 60), timed("t2", h + 2, 630, 60), timed("t3", h + 3, 600, 60), timed("t4", h + 3, 900, 60), timed("t5", h + 5, 600, 60)],
      {},
      { selection: true },
    );
    // A seen selection (⌘-picked: outlined); an unseen one (a click's) the band would not build on (ADR 0023).
    m.selection!.selection.toggle({ id: "t5", surface: "calendar" });
    const run = vi.spyOn(m.commands, "run");
    const from = slot(h + 1, 540);
    const p = press(from.x - 20, from.y, SHIFT);
    await p.to(from.x - 10, from.y + 5, SHIFT);
    expect(bandEl()).not.toBeNull();
    const to = slot(h + 3, 700);
    await p.to(to.x, to.y, SHIFT);
    // The band spans the press to the pointer, in px of the ribbon's box.
    const b = rect(bandEl()!);
    expect(b.left).toBeCloseTo(from.x - 20, 0);
    expect(b.top).toBeCloseTo(from.y, 0);
    expect(b.right).toBeCloseTo(to.x, 0);
    expect(b.bottom).toBeCloseTo(to.y, 0);
    p.up();
    await frames(1);
    expect(bandEl()).toBeNull();
    expect(m.selection!.ids().map((i) => i.replace("*", "")).sort()).toEqual(["t1", "t2", "t3", "t5"]);
    // The band writes nothing and opens no draft: only the selection changed.
    expect(m.engine.calls).toHaveLength(0);
    expect(run).not.toHaveBeenCalled();
    expect(document.querySelector(".ribbon .draft")).toBeNull();
  });

  it("without access (billing spec §5.4) a Shift+drag still bands and selects: selecting only reads", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 2, 630, 60)], {}, { selection: true, access: fakeAccess({ canEdit: false, billing: true }) });
    const from = slot(h + 1, 540);
    const p = press(from.x - 20, from.y, SHIFT);
    await p.to(from.x - 10, from.y + 5, SHIFT);
    expect(bandEl()).not.toBeNull();
    const to = slot(h + 2, 700);
    await p.to(to.x, to.y, SHIFT);
    p.up();
    await frames(1);
    expect(m.selection!.ids().map((i) => i.replace("*", "")).sort()).toEqual(["t1", "t2"]);
    expect(m.engine.calls).toHaveLength(0);
  });

  it("the crossed cards are highlighted live during the band", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 2, 600, 60), timed("t3", h + 3, 600, 60)], {}, { selection: true });
    const from = slot(h + 1, 540);
    const p = press(from.x - 20, from.y, SHIFT);
    await p.to(from.x, from.y + 10, SHIFT);
    expect(["t1", "t2", "t3"].map((k) => inSet(m, k))).toEqual([false, false, false]);
    await p.to(slot(h + 2, 620).x, slot(h + 2, 620).y, SHIFT);
    expect(["t1", "t2", "t3"].map((k) => inSet(m, k))).toEqual([true, true, false]);
    await p.to(slot(h + 3, 620).x, slot(h + 3, 620).y, SHIFT);
    expect(["t1", "t2", "t3"].map((k) => inSet(m, k))).toEqual([true, true, true]);
    // Back: a card the band leaves loses the highlight; nothing is selected until the release.
    await p.to(slot(h + 1, 620).x, slot(h + 1, 620).y, SHIFT);
    expect(["t1", "t2", "t3"].map((k) => inSet(m, k))).toEqual([true, false, false]);
    expect(m.selection!.ids()).toEqual([]);
    p.up();
    await frames(1);
    expect(m.selection!.ids()).toEqual(["t1*"]);
  });

  it("a Shift press without a move creates no draft", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 3, 600, 60)], {}, { selection: true });
    m.select("t1");
    const at1007 = slot(h + 1, 607);
    const p = press(at1007.x, at1007.y, SHIFT);
    await p.to(at1007.x + 2, at1007.y + 2, SHIFT); // within the 4 px threshold
    expect(bandEl()).toBeNull();
    p.up();
    await frames(2);
    expect(document.querySelector(".ribbon .draft")).toBeNull();
    expect(bandEl()).toBeNull();
    expect(m.selection!.ids()).toEqual(["t1*"]);
    expect(m.engine.calls).toHaveLength(0);
  });

  it("a plain drag on the same spot still opens a draft", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 3, 600, 60)], {}, { selection: true });
    const from = slot(h + 1, 601);
    const p = press(from.x, from.y);
    await p.to(from.x + 2, from.y + 20);
    expect(bandEl()).toBeNull();
    await p.to(from.x, slot(h + 1, 689).y);
    expect(ghostEl()).not.toBeNull();
    p.up();
    await expect.poll(() => document.querySelector(".ribbon .draft input")).not.toBeNull();
    expect(m.engine.calls).toHaveLength(0);
  });

  it("Esc during a band cancels it and keeps the set", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 2, 600, 60), timed("t5", h + 5, 600, 60)], {}, { selection: true });
    m.selection!.selection.selectMany(
      [
        { id: "t5", surface: "calendar" },
        { id: "t2", surface: "calendar" },
      ],
      { add: false },
    );
    const before = m.selection!.ids();
    const seen = vi.fn();
    window.addEventListener("keydown", seen);
    try {
      const from = slot(h + 1, 540);
      const p = press(from.x - 20, from.y, SHIFT);
      await p.to(slot(h + 1, 620).x, slot(h + 1, 620).y, SHIFT);
      expect(inSet(m, "t1")).toBe(true);
      const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      document.body.dispatchEvent(esc);
      // Taken in the capture phase and stopped: neither the keymap's nor the shell's Esc sees it.
      expect(esc.defaultPrevented).toBe(true);
      expect(seen).not.toHaveBeenCalled();
      await frames(1);
      expect(bandEl()).toBeNull();
      expect(inSet(m, "t1")).toBe(false);
      // Moving on after the Esc draws nothing; the release adds nothing.
      await p.to(slot(h + 2, 620).x, slot(h + 2, 620).y, SHIFT);
      expect(bandEl()).toBeNull();
      p.up();
      await frames(1);
      expect(m.selection!.ids()).toEqual(before);
      expect(m.engine.calls).toHaveLength(0);
    } finally {
      window.removeEventListener("keydown", seen);
    }
  });

  it("a band started in the header adds the bars it crosses", async () => {
    const h = home();
    const m = await mount([allDay("w1", h + 1, h + 1), allDay("w2", h + 2, h + 3), allDay("w3", h + 5, h + 5), timed("t1", h + 2, 600, 60)], {}, { selection: true });
    const from = headerAt(h + 1, 1);
    const p = press(from.x - 20, from.y, SHIFT);
    await p.to(from.x, from.y - 6, SHIFT);
    expect(bandEl()).not.toBeNull();
    const to = headerAt(h + 3, 0);
    await p.to(to.x, to.y, SHIFT);
    expect(["w1", "w2", "w3"].map((k) => inSet(m, k))).toEqual([true, true, false]);
    expect(inSet(m, "t1")).toBe(false);
    p.up();
    await frames(1);
    expect(m.selection!.ids().map((i) => i.replace("*", "")).sort()).toEqual(["w1", "w2"]);
    expect(m.engine.calls).toHaveLength(0);
  });

  it("dragging the band to the right edge auto-scrolls and adds a card of the revealed day", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 5, 600, 60), timed("t8", h + 8, 600, 60)], {}, { selection: true });
    const box = rect(m.el);
    const from = slot(h + 5, 540);
    const left = m.el.scrollLeft;
    const p = press(from.x - 20, from.y, SHIFT);
    await p.to(from.x, from.y + 10, SHIFT);
    await p.to(box.right - 5, slot(h + 5, 630).y, SHIFT);
    await expect.poll(() => cardOf(m, "t8") !== null && inSet(m, "t8"), { timeout: 5000, interval: 16 }).toBe(true);
    expect(m.el.scrollLeft).toBeGreaterThan(left);
    // The day the band started on is still in it.
    expect(inSet(m, "t1")).toBe(true);
    p.up();
    await frames(1);
    expect(m.selection!.ids().map((i) => i.replace("*", "")).sort()).toEqual(["t1", "t8"]);
    expect(m.engine.calls).toHaveLength(0);
  });

  it("with Shift held the cursor over an empty slot is crosshair and over a card is not", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 2, 600, 60), allDay("w1", h + 3, h + 3)], {}, { selection: true });
    const empty = slot(h + 1, 600);
    const card = center(m.button("t1"));
    const bar = center(m.button("w1"));
    const cell = headerAt(h + 1, 0);
    expect(cursorAt(empty)).not.toBe("crosshair");
    key("Shift", "keydown", SHIFT);
    await frames(1);
    expect(cursorAt(empty)).toBe("crosshair");
    expect(cursorAt(cell)).toBe("crosshair");
    expect(cursorAt(card)).not.toBe("crosshair");
    expect(cursorAt(bar)).not.toBe("crosshair");
    key("Shift", "keyup");
    await frames(1);
    expect(cursorAt(empty)).not.toBe("crosshair");
    // A window blur (⌘-Tab with Shift down: its keyup goes elsewhere) resets it.
    key("Shift", "keydown", SHIFT);
    await frames(1);
    expect(cursorAt(empty)).toBe("crosshair");
    window.dispatchEvent(new Event("blur"));
    await frames(1);
    expect(cursorAt(empty)).not.toBe("crosshair");
  });

  it("⌥+drag over empty grid or header draws a band too: ⌥ copies only from a card or bar (ADR 0025)", async () => {
    const ALT = { altKey: true };
    const h = home();
    const m = await mount(
      [timed("t1", h + 1, 600, 60), timed("t2", h + 2, 600, 60), timed("t3", h + 4, 600, 60), allDay("w1", h + 1, h + 1), allDay("w2", h + 2, h + 2), allDay("w3", h + 5, h + 5)],
      {},
      { selection: true },
    );
    const run = vi.spyOn(m.commands, "run");
    const from = slot(h + 1, 540);
    const p = press(from.x - 20, from.y, ALT);
    await p.to(from.x - 10, from.y + 5, ALT);
    expect(bandEl()).not.toBeNull();
    const to = slot(h + 2, 700);
    // ⌥ released mid-band keeps the band (the press decided); the release is prevented (Windows' menu).
    const up = new KeyboardEvent("keyup", { key: "Alt", bubbles: true, cancelable: true });
    document.body.dispatchEvent(up);
    expect(up.defaultPrevented).toBe(true);
    await p.to(to.x, to.y);
    p.up();
    await frames(1);
    expect(m.selection!.ids().map((i) => i.replace("*", "")).sort()).toEqual(["t1", "t2"]);
    // In the header: the bars it crosses join the set.
    const hf = headerAt(h + 1, 1);
    const q = press(hf.x - 20, hf.y, ALT);
    await q.to(hf.x, hf.y + 6, ALT);
    expect(bandEl()).not.toBeNull();
    const ht = headerAt(h + 2, 0);
    await q.to(ht.x, ht.y, ALT);
    q.up();
    await frames(1);
    expect(m.selection!.ids().map((i) => i.replace("*", "")).sort()).toEqual(["t1", "t2", "w1", "w2"]);
    // No draft, no write, no command (a ⌥-draw used to draw a task).
    expect(m.engine.calls).toHaveLength(0);
    expect(run).not.toHaveBeenCalled();
    expect(document.querySelector(".ribbon .draft")).toBeNull();
  });

  it("⌥ held marks the ribbon band-ready, but not during a ⌥-drag of a card (a copy's cursor)", async () => {
    const ALT = { altKey: true };
    const h = home();
    const m = await mount([timed("t1", h + 2, 600, 60)], {}, { selection: true });
    const ready = () => document.querySelector("[data-surface=calendar]")!.hasAttribute("data-band-ready");
    key("Alt", "keydown", ALT);
    await frames(1);
    expect(ready()).toBe(true);
    expect(cursorAt(slot(h + 1, 600))).toBe("crosshair");
    const c = rect(cardOf(m, "t1"));
    const p = press(c.left + c.width / 2, c.top + 20, ALT);
    await p.to(c.left + c.width / 2, c.top + 80, ALT);
    expect(m.el.closest(".ribbon-box")!.classList.contains("copying")).toBe(true);
    expect(ready()).toBe(false);
    key("Escape", "keydown", ALT);
    p.up();
    await frames(1);
    expect(ready()).toBe(true);
    key("Alt", "keyup");
    await frames(1);
    expect(ready()).toBe(false);
  });

  it("a Shift typed in a text field or a contenteditable never marks the ribbon band-ready; a Shift released there resets it", async () => {
    const h = home();
    await mount([timed("t1", h + 2, 600, 60)], {}, { selection: true });
    const ready = () => document.querySelector("[data-surface=calendar]")!.hasAttribute("data-band-ready");
    const input = document.body.appendChild(document.createElement("input"));
    const editable = document.body.appendChild(document.createElement("div"));
    editable.contentEditable = "true";
    try {
      for (const field of [input, editable]) {
        field.dispatchEvent(new KeyboardEvent("keydown", { key: "A", shiftKey: true, bubbles: true, cancelable: true }));
        await frames(1);
        expect(ready()).toBe(false);
      }
      key("Shift", "keydown", SHIFT);
      await frames(1);
      expect(ready()).toBe(true);
      input.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", bubbles: true, cancelable: true }));
      await frames(1);
      expect(ready()).toBe(false);
    } finally {
      input.remove();
      editable.remove();
    }
  });

  it("a touch press with Shift keeps its M3b meaning: no band (the browser's pan)", async () => {
    const h = home();
    await mount([timed("t1", h + 2, 600, 60)], {}, { selection: true });
    const from = slot(h + 1, 540);
    const p = press(from.x, from.y, { ...SHIFT, pointerType: "touch" });
    await p.to(from.x + 40, from.y + 40, { ...SHIFT, pointerType: "touch" });
    expect(bandEl()).toBeNull();
    expect(ghostEl()).toBeNull();
    document.body.dispatchEvent(pointer("pointercancel", from.x + 40, from.y + 40, { pointerType: "touch" }));
  });

  // A pen press keeps its modifiers through the selection's pending release (ADR 0023: one pointer rule).
  const PEN = { pointerType: "pen", pointerId: 3 };

  it("a pen ⌘-click on a card toggles it into the set and out again; no editor opens", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 2, 600, 60)], {}, { selection: true });
    m.selection!.selection.toggle({ id: "t1", surface: "calendar" }); // seen (outlined), so the ⌘-tap adds to it
    const toggle = isApplePlatform() ? { metaKey: true } : { ctrlKey: true };
    const tap = async () => {
      const c = center(m.button("t2"));
      at(c.x, c.y).dispatchEvent(pointer("pointerdown", c.x, c.y, { ...PEN, ...toggle }));
      document.body.dispatchEvent(pointer("pointerup", c.x, c.y, { ...PEN, ...toggle }));
      at(c.x, c.y).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, clientX: c.x, clientY: c.y, ...toggle }));
      await frames(2);
    };
    await tap();
    expect(m.selection!.ids()).toEqual(["t1", "t2*"]);
    await tap();
    expect(m.selection!.ids()).toEqual(["t1*"]);
    expect(m.ui.openEditor).not.toHaveBeenCalled();
    expect(m.engine.calls).toHaveLength(0);
  });

  it("a pen Shift-band adds to an existing set instead of replacing it", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 2, 600, 60), timed("t5", h + 5, 600, 60)], {}, { selection: true });
    m.selection!.selection.toggle({ id: "t5", surface: "calendar" }); // seen (outlined), so the band adds to it
    const from = slot(h + 1, 540);
    const p = press(from.x - 20, from.y, { ...SHIFT, ...PEN });
    await p.to(from.x - 10, from.y + 5, { ...SHIFT, ...PEN });
    const to = slot(h + 2, 700);
    await p.to(to.x, to.y, { ...SHIFT, ...PEN });
    expect(bandEl()).not.toBeNull();
    document.body.dispatchEvent(pointer("pointerup", to.x, to.y, { ...SHIFT, ...PEN }));
    await frames(1);
    expect(bandEl()).toBeNull();
    expect(m.selection!.ids().map((i) => i.replace("*", "")).sort()).toEqual(["t1", "t2", "t5"]);
  });

  it("a real Shift click on empty space never extends the page's text selection", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 2, 600, 60)], {}, { selection: true });
    const month = document.querySelector<HTMLElement>(".calendar .month")!;
    getSelection()!.selectAllChildren(month);
    const before = getSelection()!.toString();
    expect(before).not.toBe("");
    const col = m.el.querySelector<HTMLElement>(`.day[data-date="${isoOf(h + 4)}"]`)!;
    await page.elementLocator(col).click({ modifiers: ["Shift"], position: { x: 20, y: 700 } });
    await frames(1);
    expect(getSelection()!.toString()).toBe(before);
    expect(document.querySelector(".ribbon .draft")).toBeNull();
  });
  /** A Shift band drawn from 09:00 on day h + 1 over its card; the ribbon held (a zoom command waits: `px` stays "1"). */
  async function drawHeld(m: Awaited<ReturnType<typeof mount>>, h: number) {
    const from = slot(h + 1, 540);
    const p = press(from.x - 20, from.y, SHIFT);
    await p.to(slot(h + 1, 620).x, slot(h + 1, 620).y, SHIFT);
    expect(bandEl()).not.toBeNull();
    m.view.setPxPerMin(2);
    await frames(2);
    expect(m.px()).toBe("1");
    return p;
  }
  /** The band is gone, its hold released (the zoom that waited applies) and nothing was added or written. */
  async function released(m: Awaited<ReturnType<typeof mount>>, before: string[]) {
    await frames(1);
    expect(bandEl()).toBeNull();
    await expect.poll(m.px).toBe("2");
    expect(m.selection!.ids()).toEqual(before);
    expect(m.engine.calls).toHaveLength(0);
  }

  it.each(["pointercancel", "blur", "buttonless move", "contextmenu"] as const)("%s while drawing ends the band and releases the ribbon's hold", async (kind) => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)], {}, { selection: true });
    const p = await drawHeld(m, h);
    const to = slot(h + 2, 620);
    if (kind === "pointercancel") document.body.dispatchEvent(pointer("pointercancel", to.x, to.y));
    else if (kind === "blur") window.dispatchEvent(new FocusEvent("blur"));
    else if (kind === "contextmenu") {
      const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: to.x, clientY: to.y });
      at(to.x, to.y).dispatchEvent(menu);
      expect(menu.defaultPrevented).toBe(true); // no browser menu over the band
    } else document.body.dispatchEvent(pointer("pointermove", to.x, to.y, { buttons: 0 }));
    // The buttonless move is the release: it adds what the band crossed.
    await released(m, kind === "buttonless move" ? ["t1*"] : []);
    p.up();
    await frames(1);
    expect(bandEl()).toBeNull();
  });

  it("an unmount (the controller's dispose) mid-band leaves no band and no listener", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)], {}, { selection: true });
    const p = await drawHeld(m, h);
    mounted.unmount?.();
    mounted.unmount = undefined;
    expect(bandEl()).toBeNull();
    // The session's `mousedown` / `selectstart` guards are gone with it.
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    document.body.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(false);
    p.up();
  });

  it("a contextmenu or a buttonless move before the threshold ends the press: a later move draws nothing", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)], {}, { selection: true });
    const from = slot(h + 1, 540);
    for (const end of ["contextmenu", "move"] as const) {
      const p = press(from.x - 20, from.y, SHIFT);
      if (end === "contextmenu") at(from.x - 20, from.y).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      // A missed `pointerup`: the move past the threshold has no button, so it must not begin a band.
      else document.body.dispatchEvent(pointer("pointermove", from.x, from.y + 40, { buttons: 0 }));
      await p.to(slot(h + 2, 620).x, slot(h + 2, 620).y, SHIFT);
      expect([end, bandEl()]).toEqual([end, null]);
      p.up();
      await frames(1);
    }
    // Nothing held: a zoom applies at once.
    m.view.setPxPerMin(2);
    await expect.poll(m.px).toBe("2");
    expect(m.selection!.ids()).toEqual([]);
  });

  it("an item moved to another day under the band is still added on release", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)], {}, { selection: true });
    const from = slot(h + 1, 540);
    const p = press(from.x - 20, from.y, SHIFT);
    await p.to(slot(h + 3, 700).x, slot(h + 3, 700).y, SHIFT);
    expect(inSet(m, "t1")).toBe(true);
    // Another device moves it a day on: its card remounts in the next column, still under the band.
    m.engine.tasks.set("t1", timed("t1", h + 2, 600, 60));
    await expect.poll(() => cardOf(m, "t1")?.closest<HTMLElement>(".day")?.dataset.date).toBe(isoOf(h + 2));
    await frames(2);
    expect(inSet(m, "t1")).toBe(true);
    p.up();
    await frames(1);
    expect(m.selection!.ids()).toEqual(["t1*"]);
  });

  describe("with the band chunk not loaded yet (Safari's idle preload waits 2 s)", () => {
    let land!: () => void;
    beforeEach(() => {
      const gate = new Promise<void>((r) => (land = r));
      vi.mocked(bandChunk.loadedBand).mockReturnValue(undefined);
      vi.mocked(bandChunk.loadBand).mockImplementation(async () => {
        await gate;
        return import("./band");
      });
    });

    it("a Shift drag held through the load draws once the chunk lands, from its press; the press guards the page's text meanwhile", async () => {
      const h = home();
      const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 2, 600, 60)], {}, { selection: true });
      const errors = vi.fn();
      window.addEventListener("error", errors);
      try {
        const from = slot(h + 1, 540);
        const p = press(from.x - 20, from.y, SHIFT);
        const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true, shiftKey: true });
        at(from.x - 20, from.y).dispatchEvent(down);
        expect(down.defaultPrevented).toBe(true);
        const select = new Event("selectstart", { bubbles: true, cancelable: true });
        document.body.dispatchEvent(select);
        expect(select.defaultPrevented).toBe(true);
        await p.to(from.x, from.y + 20, SHIFT);
        expect(bandEl()).toBeNull();
        expect(document.querySelector(".ribbon .draft")).toBeNull();
        land();
        await frames(2);
        await p.to(slot(h + 2, 620).x, slot(h + 2, 620).y, SHIFT);
        expect(bandEl()).not.toBeNull();
        expect(rect(bandEl()!).left).toBeCloseTo(from.x - 20, 0);
        expect(["t1", "t2"].map((k) => inSet(m, k))).toEqual([true, true]);
        p.up();
        await frames(1);
        expect(m.selection!.ids().map((i) => i.replace("*", "")).sort()).toEqual(["t1", "t2"]);
        expect(errors).not.toHaveBeenCalled();
        expect(m.engine.calls).toHaveLength(0);
      } finally {
        window.removeEventListener("error", errors);
      }
    });

    it("released before the chunk lands: no band, no draft, no selection change", async () => {
      const h = home();
      const m = await mount([timed("t1", h + 1, 600, 60), timed("t5", h + 5, 600, 60)], {}, { selection: true });
      m.select("t5");
      const from = slot(h + 1, 540);
      const p = press(from.x - 20, from.y, SHIFT);
      await p.to(slot(h + 1, 620).x, slot(h + 1, 620).y, SHIFT);
      p.up();
      land();
      await frames(2);
      document.body.dispatchEvent(pointer("pointermove", slot(h + 2, 620).x, slot(h + 2, 620).y, { buttons: 0 }));
      await frames(2);
      expect(bandEl()).toBeNull();
      expect(document.querySelector(".ribbon .draft")).toBeNull();
      expect(m.selection!.ids()).toEqual(["t5*"]);
      expect(m.engine.calls).toHaveLength(0);
      // The next Shift press is the band's as usual (its loader resolves at once now; the move after it draws).
      const q = press(from.x - 20, from.y, SHIFT);
      await frames(1);
      await q.to(slot(h + 1, 620).x, slot(h + 1, 620).y, SHIFT);
      expect(bandEl()).not.toBeNull();
      q.up();
    });
  });
});

describe("calendar gestures: group drag (multi-selection §6.1)", () => {
  // The app's real selection (`mountCalendar(…, {selection: true})`): a plain press on a member holds
  // the set until its click, and a drag's swallowed click keeps it, as `Shell` wires it. The ghosts are
  // the band chunk's, which `app` preloads at idle; the tests start from there.
  beforeEach(async () => {
    await bandChunk.loadBand();
  });
  type Item = { id: string; occurrence?: string };
  const choose = (m: Awaited<ReturnType<typeof mount>>, ...items: Item[]) =>
    m.selection!.selection.selectMany(
      items.map((i) => ({ ...i, surface: "calendar" as const })),
      { add: false },
    );
  const cardOf = (m: { el: HTMLElement }, key: string) => m.el.querySelector<HTMLElement>(`[data-task-item][data-key="${CSS.escape(key)}"]`)!;
  const openOf = (m: { el: HTMLElement }, key: string) => cardOf(m, key).querySelector<HTMLElement>("[data-task-open]")!;
  const wrappers = () => [...document.querySelectorAll<HTMLElement>(".ribbon [data-group-ghost]")];
  const boxes = groupGhosts;
  const setSchedules = (run: { mock: { calls: unknown[][] } }) => run.mock.calls.filter(([id]) => id === "task.setSchedule").map(([, a]) => a);
  const ids = (m: Awaited<ReturnType<typeof mount>>) => m.selection!.ids().map((i) => i.replace("*", "")).sort();
  /** The click a browser sends in the same task as a `pointerup` (`detail` 1: a press's click, not a key's). */
  const clickOn = (el: Element) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, detail: 1 }));

  it("dragging a member moves the three selected cards by one day and 30 minutes with one task.setSchedule {items}; one ⌘Z restores all", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 1, 720, 30), timed("t3", h + 2, 540, 45), timed("t4", h + 1, 840, 60)], {}, { selection: true });
    choose(m, { id: "t1" }, { id: "t2" }, { id: "t3" });
    const before = ["t1", "t2", "t3", "t4"].map((id) => scheduleNow(m.engine, id));
    const run = vi.spyOn(m.commands, "run");
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    // A ghost per member, the members dimmed in place; no single ghost.
    expect(boxes()).toHaveLength(3);
    expect(ghostEl()).toBeNull();
    expect(["t1", "t2", "t3", "t4"].map((id) => cardOf(m, id).classList.contains("source"))).toEqual([true, true, true, false]);
    await p.to(c.x + m.colW, c.y + 30);
    expect(m.engine.calls).toHaveLength(0);
    p.up();
    // The release's click, on the scroller that holds the capture: the drag swallows it.
    clickOn(m.el);
    expect(m.engine.calls).toHaveLength(1);
    const calls = setSchedules(run);
    expect(calls).toEqual([{ items: expect.any(Array), session: expect.any(String), skipped: 0 }]);
    expect(["t1", "t2", "t3", "t4"].map((id) => scheduleNow(m.engine, id))).toEqual([
      text(timedOn(h + 2, 630, 690)),
      text(timedOn(h + 2, 750, 780)),
      text(timedOn(h + 3, 570, 615)),
      before[3],
    ]);
    await frames(1);
    expect(wrappers()).toHaveLength(0);
    expect(m.el.querySelectorAll(".source")).toHaveLength(0);
    // The drag's swallowed click kept the set, and opened no editor.
    expect(ids(m)).toEqual(["t1", "t2", "t3"]);
    expect(m.ui.openEditor).not.toHaveBeenCalled();
    m.commands.undo();
    expect(["t1", "t2", "t3", "t4"].map((id) => scheduleNow(m.engine, id))).toEqual(before);
    // The control: the same click after a press with no drag collapses the set to the member.
    await frames(1);
    const q = center(m.button("t2"));
    press(q.x, q.y).up();
    clickOn(openOf(m, "t2"));
    await frames(2);
    expect(m.selection!.ids()).toEqual(["t2*"]);
  });

  it("a member is drawn as its card at the time it would land on: the title, the list's colour, the photo, a done one's check", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60, { title: "Write" }), timed("t2", h + 1, 720, 60, { title: "Lunch", cover: cover() }), timed("t3", h + 2, 600, 60, { title: "Gym", status: TaskStatus.DONE }), allDay("w", h + 2, h + 2)], {}, { selection: true });
    choose(m, { id: "t1" }, { id: "t2" }, { id: "t3" }, { id: "w" });
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(c.x, c.y + 30);
    const byTitle = (title: string) => boxes().find((b) => b.querySelector("[data-task-title]")?.textContent === title)!;
    const time = (title: string) => byTitle(title).querySelector(".time")?.textContent;
    expect(boxes()).toHaveLength(4);
    expect(["Write", "Lunch", "Gym"].map(time)).toEqual(["10:30–11:30", "12:30–13:30", "10:30–11:30"].map((t) => expect.stringContaining(t)));
    expect(byTitle("w")).toBeDefined(); // the header's bar too
    for (const [title, key] of [["Write", "t1"], ["Lunch", "t2"], ["Gym", "t3"]] as const) expect(getComputedStyle(byTitle(title)).backgroundColor).toBe(getComputedStyle(cardOf(m, key)).backgroundColor);
    expect(getComputedStyle(byTitle("Lunch")).backgroundImage).toContain("/fixtures/cover.jpg");
    expect(["Write", "Gym"].map((t) => byTitle(t).querySelector("input")?.checked)).toEqual([undefined, true]);
    p.up();
  });

  it("during the drag only the group wrapper's transform changes, and the members' times", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 2, 660, 60), allDay("w", h + 2, h + 3), timed("t4", h + 1, 720, 45)], {}, { selection: true });
    choose(m, { id: "t1" }, { id: "t2" }, { id: "w" });
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    // The bar's ghost is in the header, the cards' in the grid.
    expect(wrappers()).toHaveLength(2);
    const head = wrappers().find((w) => w.closest("[data-overlay=header]"))!;
    const body = wrappers().find((w) => w.closest("[data-overlay=body]"))!;
    expect([head.querySelectorAll(".ghost").length, body.querySelectorAll(".ghost").length]).toEqual([1, 2]);
    // Each ghost starts on its source.
    for (const [key, box] of [["w", head.querySelector(".ghost")!], ["t1", body.querySelectorAll(".ghost")[0]!]] as const) {
      const a = rect(cardOf(m, key));
      const b = rect(box);
      expect([b.left, b.top, b.width, b.height].map(Math.round)).toEqual([a.left, a.top, a.width, a.height].map(Math.round));
    }
    const records: MutationRecord[] = [];
    const mo = new MutationObserver((r) => records.push(...r));
    for (const el of [...m.el.querySelectorAll(".card, .bar, .ghost"), head, body]) mo.observe(el, { attributes: true, childList: true, subtree: true, characterData: true });
    await p.to(c.x + m.colW, c.y + 60);
    await p.to(c.x + 2 * m.colW, c.y + 90);
    mo.disconnect();
    expect(wrappers()).toEqual([head, body]);
    expect(records.length).toBeGreaterThan(0);
    const isTime = (n: Node) => (n instanceof Element ? n : n.parentElement)?.closest("[data-group-ghost] .time") != null;
    expect(records.filter((r) => !((r.target === head || r.target === body) && r.type === "attributes") && !isTime(r.target)).map((r) => `${r.type} ${r.attributeName} ${(r.target as Element).className ?? r.target.nodeName}`)).toEqual([]);
    // Body: two days and 90 minutes at 1 px a minute; header: the days only.
    expect(translate(body)).toEqual({ x: expect.closeTo(2 * m.colW, 0), y: 90 });
    expect(translate(head)).toEqual({ x: expect.closeTo(2 * m.colW, 0), y: 0 });
    p.up();
    expect(scheduleNow(m.engine, "w")).toBe(text(allDayOn(h + 4, h + 5)));
    expect(scheduleNow(m.engine, "t2")).toBe(text(timedOn(h + 4, 750, 810)));
  });

  it("the pressed card's ghost has the card's own size, not the pressed-in one the drag starts at", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 1, 720, 60)], {}, { selection: true });
    choose(m, { id: "t1" }, { id: "t2" });
    const rest = rect(cardOf(m, "t1"));
    // The press's sink (`press.ts`), as `:active` leaves it on the card when the drag starts: a synthetic press has none.
    Object.assign(cardOf(m, "t1").style, { transition: "none", scale: "0.98 0.96" });
    expect(rect(cardOf(m, "t1")).width).toBeLessThan(rest.width - 1);
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    const g = rect(boxes()[0]!);
    for (const side of ["left", "top", "width", "height"] as const) expect(g[side]).toBeCloseTo(rest[side], 1);
    p.up();
  });

  it("an off-window member moves by the same offset", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("far", h + 60, 480, 30)], {}, { selection: true });
    expect(m.el.querySelector('[data-task-id="far"]')).toBeNull();
    choose(m, { id: "t1" }, { id: "far" });
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    expect(boxes()).toHaveLength(1);
    await p.to(c.x - m.colW, c.y - 45);
    p.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h, 555, 615)));
    expect(scheduleNow(m.engine, "far")).toBe(text(timedOn(h + 59, 435, 465)));
  });

  it('"4 of 5 moved" with an unscheduled member', async () => {
    const h = home();
    const m = await mount(
      [timed("t1", h + 1, 600, 60), timed("t2", h + 1, 720, 60), timed("t3", h + 2, 600, 60), allDay("w", h + 3, h + 3), task("u", { title: "u", listId: "work" })],
      {},
      { selection: true },
    );
    choose(m, { id: "t1" }, { id: "t2" }, { id: "t3" }, { id: "w" }, { id: "u" });
    const run = vi.spyOn(m.commands, "run");
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(c.x + m.colW, c.y);
    p.up();
    expect(setSchedules(run)).toEqual([expect.objectContaining({ skipped: 1 })]);
    expect(m.engine.calls).toHaveLength(1);
    expect(m.ui.notify).toHaveBeenCalledWith(expect.objectContaining({ message: "4 of 5 moved" }));
    expect(scheduleNow(m.engine, "u")).toBe("none");
    expect(scheduleNow(m.engine, "w")).toBe(text(allDayOn(h + 4, h + 4)));
    expect(ids(m)).toEqual(["t1", "t2", "t3", "u", "w"]);
  });

  it("a pen drag of a member drags it alone (the selection holds a pen press and collapses on its release)", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 2, 600, 60)], {}, { selection: true });
    choose(m, { id: "t1" }, { id: "t2" });
    const run = vi.spyOn(m.commands, "run");
    const PEN = { pointerType: "pen" };
    const c = center(m.button("t1"));
    const p = press(c.x, c.y, PEN);
    await p.to(c.x + 10, c.y, PEN);
    expect(boxes()).toHaveLength(0);
    expect(ghostEl()).not.toBeNull();
    expect(cardOf(m, "t2").classList.contains("source")).toBe(false);
    await p.to(c.x + m.colW, c.y + 60, PEN);
    document.body.dispatchEvent(pointer("pointerup", c.x + m.colW, c.y + 60, PEN));
    expect(setSchedules(run)).toEqual([expect.objectContaining({ id: "t1" })]);
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 2, 660, 720)));
    expect(scheduleNow(m.engine, "t2")).toBe(text(timedOn(h + 2, 600, 660)));
  });

  it("resizing a member keeps the set and moves only it", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 2, 600, 60)], {}, { selection: true });
    choose(m, { id: "t1" }, { id: "t2" });
    const before = scheduleNow(m.engine, "t2");
    const r = rect(m.button("t1"));
    const x = r.left + r.width / 2;
    expect(at(x, r.bottom - 2).closest("[data-part]")?.getAttribute("data-part")).toBe("bottom");
    const p = press(x, r.bottom - 2);
    await p.to(x, r.bottom - 2 + 60);
    expect(boxes()).toHaveLength(0);
    expect(ghostEl()).not.toBeNull();
    p.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 1, 600, 720)));
    expect(scheduleNow(m.engine, "t2")).toBe(before);
    expect(ids(m)).toEqual(["t1", "t2"]);
  });

  it("a plain click on a member collapses the set and opens the compact editor", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 2, 600, 60)], {}, { selection: true });
    choose(m, { id: "t1" }, { id: "t2" });
    await userEvent.click(openOf(m, "t2"));
    await frames(2);
    expect(m.selection!.ids()).toEqual(["t2*"]);
    expect(m.ui.openEditor).toHaveBeenLastCalledWith(expect.objectContaining({ id: "t2", mode: "compact" }));
    expect(m.engine.calls).toHaveLength(0);
  });

  it("a group drag before the band chunk lands draws its ghosts once it lands; the drop moves the set", async () => {
    let land!: () => void;
    const gate = new Promise<void>((r) => (land = r));
    // As the real loader: `loadedBand()` answers the module once it has landed.
    vi.mocked(bandChunk.loadedBand).mockReturnValue(undefined);
    vi.mocked(bandChunk.loadBand).mockImplementation(async () => {
      await gate;
      const mod = await import("./band");
      vi.mocked(bandChunk.loadedBand).mockReturnValue(mod);
      return mod;
    });
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 2, 600, 60)], {}, { selection: true });
    choose(m, { id: "t1" }, { id: "t2" });
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    // Dimmed at once, no ghost yet (and never the single one).
    expect(cardOf(m, "t2").classList.contains("source")).toBe(true);
    expect(boxes()).toHaveLength(0);
    expect(ghostEl()).toBeNull();
    await p.to(c.x + m.colW, c.y);
    land();
    await frames(3);
    expect(boxes()).toHaveLength(2);
    // Measured where the cards stand, moved by the offset already shown.
    const body = wrappers()[0]!;
    expect(translate(body)).toEqual({ x: expect.closeTo(m.colW, 0), y: 0 });
    expect(Math.round(rect(boxes()[0]!).left - m.colW)).toBe(Math.round(rect(cardOf(m, "t1")).left));
    p.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 2, 600, 660)));
    expect(scheduleNow(m.engine, "t2")).toBe(text(timedOn(h + 3, 600, 660)));
  });

  it("an occurrence member detaches into a copy and the selection follows it", async () => {
    const now = today();
    const m = await mount(
      [timed("t1", now, 600, 60, { rrule: "FREQ=DAILY;COUNT=3", repeatMode: RepeatMode.DUE }), timed("b", now + 2, 780, 60)],
      { view: "days", days: 4 },
      { selection: true },
    );
    choose(m, { id: "t1", occurrence: isoOf(now + 1) }, { id: "b" });
    const c = center(openOf(m, `t1/${isoOf(now + 1)}`));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    expect(boxes()).toHaveLength(2);
    await p.to(c.x + m.colW, c.y + 60);
    p.up();
    expect(m.engine.tasks.get("t1")!.exdates).toEqual([isoOf(now + 1)]);
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(now, 600, 660)));
    const copy = [...m.engine.tasks.values()].find((t) => t.id !== "t1" && t.id !== "b")!;
    expect(text(scheduleOf(copy))).toBe(text(timedOn(now + 2, 660, 720)));
    expect(scheduleNow(m.engine, "b")).toBe(text(timedOn(now + 3, 840, 900)));
    expect(ids(m)).toEqual([copy.id, "b"].sort());
    // One undo step puts all of it back.
    m.commands.undo();
    expect(m.engine.tasks.get("t1")!.exdates).toEqual([]);
    expect(m.engine.tasks.has(copy.id)).toBe(false);
    expect(scheduleNow(m.engine, "b")).toBe(text(timedOn(now + 2, 780, 840)));
  });
});

describe("calendar gestures: ⌥-drag copies (duplicate tasks spec §6.2, ADR 0025)", () => {
  // `task.duplicate` runs its copy step from a lazy chunk `app` preloads at idle (pre-flight F3): the
  // tests start from there and wait for the copy, which is written one microtask after the run.
  beforeAll(async () => {
    await loadDuplicate();
  });
  beforeEach(async () => {
    await bandChunk.loadBand();
  });
  const ALT = { altKey: true };
  const runsOf = (run: { mock: { calls: unknown[][] } }, id: string) => run.mock.calls.filter(([c]) => c === id).map(([, a]) => a);
  const itemOf = (m: { el: HTMLElement }, key: string) => m.el.querySelector<HTMLElement>(`[data-task-item][data-key="${CSS.escape(key)}"]`)!;
  const badge = () => document.querySelector<HTMLElement>(".ribbon .ghost [data-ghost-count]")?.textContent ?? null;
  const copying = (m: { el: HTMLElement }) => m.el.closest(".ribbon-box")!.classList.contains("copying");
  const copies = (m: { engine: FakeEngine }, of: string[]) => [...m.engine.tasks.values()].filter((t) => !of.includes(t.id));
  const keyDown = (type: "keydown" | "keyup") => {
    const ev = new KeyboardEvent(type, { key: "Alt", altKey: type === "keydown", bubbles: true, cancelable: true });
    document.body.dispatchEvent(ev);
    return ev;
  };

  it('⌥-drag of a card to Thursday 10:00 runs one task.duplicate with that schedule; the original card stays and is not dimmed; the ghost has no badge', async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const run = vi.spyOn(m.commands, "run");
    const c = center(m.button("t1"));
    const p = press(c.x, c.y, ALT);
    await p.to(c.x + 10, c.y, ALT);
    await p.to(c.x + 2 * m.colW, c.y, ALT);
    expect(badge()).toBeNull();
    expect(itemOf(m, "t1").classList.contains("source")).toBe(false);
    expect(ghostSlot()).toEqual({ day: h + 3, start: 600, end: 660 });
    p.up();
    expect(runsOf(run, "task.setSchedule")).toEqual([]);
    const calls = runsOf(run, "task.duplicate") as { items: { id: string; schedule: Schedule }[]; to: unknown }[];
    expect(calls).toEqual([{ items: [expect.objectContaining({ id: "t1" })], to: { kind: "calendar" } }]);
    expect(calls[0]!.items.map((i) => text(i.schedule))).toEqual([text(timedOn(h + 3, 600, 660))]);
    await expect.poll(() => copies(m, ["t1"]).length).toBe(1);
    expect(m.engine.calls).toHaveLength(1);
    expect(text(scheduleOf(copies(m, ["t1"])[0]!))).toBe(text(timedOn(h + 3, 600, 660)));
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 1, 600, 660)));
    await frames(2);
    expect(m.el.querySelectorAll(`[data-task-id]`)).toHaveLength(2);
  });

  it("pressing ⌥ mid-drag with a still pointer switches to copy; releasing it switches back to a move", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const run = vi.spyOn(m.commands, "run");
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(c.x + m.colW, c.y + 60);
    expect([badge(), itemOf(m, "t1").classList.contains("source"), copying(m)]).toEqual([null, true, false]);
    const down = keyDown("keydown");
    expect(down.defaultPrevented).toBe(true);
    await frames(2);
    expect([badge(), itemOf(m, "t1").classList.contains("source"), copying(m)]).toEqual([null, false, true]);
    expect(ghostSlot()).toEqual({ day: h + 2, start: 660, end: 720 });
    const up = keyDown("keyup");
    expect(up.defaultPrevented).toBe(true); // Windows: a lone Alt release would focus the menu
    await frames(2);
    expect([badge(), itemOf(m, "t1").classList.contains("source"), copying(m)]).toEqual([null, true, false]);
    p.up();
    expect(runsOf(run, "task.duplicate")).toEqual([]);
    expect(runsOf(run, "task.setSchedule")).toHaveLength(1);
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 2, 660, 720)));
    expect(m.engine.tasks.size).toBe(1);
  });

  it("⌥-drag of a bar to just below itself writes a copy right under it", async () => {
    const LANE = 28; // LANE_PX
    const h = home();
    const m = await mount([allDay("a", h + 1, h + 1), allDay("b", h + 1, h + 1), allDay("c", h + 1, h + 1)], { headerLanes: 5 });
    const order = (ids: string[]) => [...ids].sort((x, y) => rect(m.button(x)).top - rect(m.button(y)).top);
    expect(order(["a", "b", "c"])).toEqual(["a", "b", "c"]);
    const rb = rect(m.button("b"));
    const rc = rect(m.button("c"));
    const x = rb.left + m.colW / 2;
    const drag = press(x, rb.top + rb.height / 2, ALT);
    await drag.to(x, rb.top + rb.height / 2 + 4, ALT);
    await drag.to(x, rb.bottom + 2, ALT); // below b's middle, above c's
    // The copy takes c's lane, c slides down, b stays where it is and is not hidden.
    expect(Math.abs(translate(ghostEl()!)!.y + rect(m.headerBox()).top - rc.top)).toBeLessThan(3);
    const shift = (id: string) => itemOf(m, id).style.translate || "none";
    expect(["a", "b", "c"].map(shift)).toEqual(["none", "none", `0px ${LANE}px`]);
    expect(itemOf(m, "b").classList.contains("source")).toBe(false);
    drag.up();
    await expect.poll(() => copies(m, ["a", "b", "c"]).length).toBe(1);
    const copy = copies(m, ["a", "b", "c"])[0]!;
    expect(text(scheduleOf(copy))).toBe(text(allDayOn(h + 1, h + 1)));
    expect(m.engine.calls).toHaveLength(1);
    await frames(2);
    expect(order(["a", "b", copy.id, "c"])).toEqual(["a", "b", copy.id, "c"]);
  });

  it('⌥-drag of a group member copies the set by the offset in one step; the ghosts have no badge', async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 1, 720, 30), allDay("w", h + 2, h + 2), timed("t4", h + 1, 840, 60), task("u", { title: "u", listId: "work" })], {}, { selection: true });
    m.selection!.selection.selectMany(
      ["t1", "t2", "w", "u"].map((id) => ({ id, surface: "calendar" as const })),
      { add: false },
    );
    const before = ["t1", "t2", "w", "t4"].map((id) => scheduleNow(m.engine, id));
    const run = vi.spyOn(m.commands, "run");
    const c = center(m.button("t1"));
    const p = press(c.x, c.y, ALT);
    await p.to(c.x + 10, c.y, ALT);
    await p.to(c.x + m.colW, c.y + 30, ALT);
    expect(groupGhosts()).toHaveLength(3);
    // The pointer says it is a copy (owner 2026-12-22): no badge on the cards.
    expect(document.querySelector(".ribbon [data-group-ghost] [data-ghost-count]")).toBeNull();
    const grabbed = rect(groupGhosts().find((g) => g.querySelector("[data-task-title]")?.textContent === "Task t1")!);
    const t1 = rect(itemOf(m, "t1"));
    expect([grabbed.left - t1.left, grabbed.top - t1.top].map(Math.round)).toEqual([Math.round(m.colW), 30]);
    expect(["t1", "t2", "w"].map((id) => itemOf(m, id).classList.contains("source"))).toEqual([false, false, false]);
    expect(copying(m)).toBe(true);
    p.up();
    expect(runsOf(run, "task.setSchedule")).toEqual([]);
    const calls = runsOf(run, "task.duplicate") as { items: { id: string; schedule?: Schedule }[]; to: unknown }[];
    // The unscheduled member goes along with no schedule: the command leaves it out and counts it (T3 I1).
    expect(calls).toEqual([{ items: expect.any(Array), to: { kind: "calendar" } }]); // nothing skipped by the calendar
    expect(calls[0]!.items.map((i) => [i.id, i.schedule ? text(i.schedule) : "none"])).toEqual([
      ["t1", text(timedOn(h + 2, 630, 690))],
      ["t2", text(timedOn(h + 2, 750, 780))],
      ["w", text(allDayOn(h + 3, h + 3))],
      ["u", "none"],
    ]);
    await expect.poll(() => copies(m, ["t1", "t2", "w", "t4", "u"]).length).toBe(3);
    expect(m.engine.calls).toHaveLength(1);
    expect(["t1", "t2", "w", "t4"].map((id) => scheduleNow(m.engine, id))).toEqual(before);
    expect(m.ui.notify).toHaveBeenCalledWith(expect.objectContaining({ message: "3 of 4 duplicated" }));
  });

  it("⌥-drag of a scheduled parent with its unscheduled selected subtask copies both, the subtask in the parent's copy: nothing left out, no notice", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t3", h + 2, 600, 60), task("u", { title: "u", listId: "inbox", parentTaskId: "t1" })], {}, { selection: true });
    m.selection!.selection.selectMany(
      ["t1", "u", "t3"].map((id) => ({ id, surface: "calendar" as const })),
      { add: false },
    );
    const run = vi.spyOn(m.commands, "run");
    const c = center(m.button("t1"));
    const p = press(c.x, c.y, ALT);
    await p.to(c.x + 10, c.y, ALT);
    await p.to(c.x + m.colW, c.y, ALT);
    p.up();
    expect(runsOf(run, "task.duplicate")).toEqual([{ items: [expect.objectContaining({ id: "t1" }), expect.objectContaining({ id: "t3" }), expect.objectContaining({ id: "u" })], to: { kind: "calendar" } }]);
    await expect.poll(() => copies(m, ["t1", "t3", "u"]).length).toBe(3);
    const made = copies(m, ["t1", "t3", "u"]);
    const parent = made.find((t) => text(scheduleOf(t)) === text(timedOn(h + 2, 600, 660)) && !t.parentTaskId)!;
    expect(made.filter((t) => t.parentTaskId === parent.id).map((t) => [t.title, text(scheduleOf(t))])).toEqual([["u", "none"]]);
    expect(m.engine.calls).toHaveLength(1);
    expect(m.ui.notify).not.toHaveBeenCalled();
  });

  it("⌥-drag of a scheduled parent with its scheduled selected subtask by one day copies both at +1 day", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 1, 720, 30, { parentTaskId: "t1" })], {}, { selection: true });
    m.selection!.selection.selectMany(
      ["t1", "t2"].map((id) => ({ id, surface: "calendar" as const })),
      { add: false },
    );
    const c = center(m.button("t1"));
    const p = press(c.x, c.y, ALT);
    await p.to(c.x + 10, c.y, ALT);
    await p.to(c.x + m.colW, c.y, ALT);
    p.up();
    await expect.poll(() => copies(m, ["t1", "t2"]).length).toBe(2);
    const made = copies(m, ["t1", "t2"]);
    const parent = made.find((t) => !t.parentTaskId || t.parentTaskId === "")!;
    const child = made.find((t) => t.parentTaskId === parent.id)!;
    expect([text(scheduleOf(parent)), text(scheduleOf(child))]).toEqual([text(timedOn(h + 2, 600, 660)), text(timedOn(h + 2, 720, 750))]);
    expect(["t1", "t2"].map((id) => scheduleNow(m.engine, id))).toEqual([text(timedOn(h + 1, 600, 660)), text(timedOn(h + 1, 720, 750))]);
    expect(m.engine.calls).toHaveLength(1);
    expect(m.ui.notify).not.toHaveBeenCalled();
  });

  it("⌥-drag of a group member back to its own place copies the set in place (an offset of 0)", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 2, 720, 30)], {}, { selection: true });
    m.selection!.selection.selectMany(
      ["t1", "t2"].map((id) => ({ id, surface: "calendar" as const })),
      { add: false },
    );
    const run = vi.spyOn(m.commands, "run");
    const c = center(m.button("t1"));
    const p = press(c.x, c.y, ALT);
    await p.to(c.x + m.colW, c.y, ALT);
    await p.to(c.x, c.y, ALT);
    p.up();
    const calls = runsOf(run, "task.duplicate") as { items: { id: string; schedule: Schedule }[] }[];
    expect(calls[0]!.items.map((i) => [i.id, text(i.schedule)])).toEqual([
      ["t1", text(timedOn(h + 1, 600, 660))],
      ["t2", text(timedOn(h + 2, 720, 750))],
    ]);
    await expect.poll(() => copies(m, ["t1", "t2"]).length).toBe(2);
  });

  it("⌥ on a resize handle resizes", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const run = vi.spyOn(m.commands, "run");
    const r = rect(m.button("t1"));
    const x = r.left + r.width / 2;
    expect(at(x, r.bottom - 2).closest("[data-part]")?.getAttribute("data-part")).toBe("bottom");
    const p = press(x, r.bottom - 2, ALT);
    await p.to(x, r.bottom - 2 + 60, ALT);
    expect([badge(), copying(m)]).toEqual([null, false]);
    p.up();
    expect(runsOf(run, "task.duplicate")).toEqual([]);
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 1, 600, 720)));
    expect(m.engine.tasks.size).toBe(1);
  });

  it("the ribbon has .copying while copying", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    expect(copying(m)).toBe(false);
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    expect(copying(m)).toBe(false);
    await p.to(c.x + m.colW, c.y, ALT);
    expect(copying(m)).toBe(true);
    expect(getComputedStyle(m.el).cursor).toMatch(/copy$/);
    await p.to(c.x + m.colW, c.y + 30);
    expect(copying(m)).toBe(false);
    await p.to(c.x + m.colW, c.y, ALT);
    p.up();
    await frames(1);
    expect(copying(m)).toBe(false);
  });
});
