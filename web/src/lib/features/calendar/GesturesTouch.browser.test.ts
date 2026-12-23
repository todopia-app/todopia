import { afterEach, describe, expect, it, vi } from "vitest";
import "../../ui/tokens.css";
import { ScheduleKind } from "../../core/pb/todopia/sync/v1/entities_pb";
import { atWallTime, dateOfEpochDay, localeWeekStart } from "../../core/time";
import { weekStartDay } from "../../model/ribbon";
import { scheduleOf, type Schedule } from "../../model/schedule";
import type { Task } from "../../sync";
import { indexedEngine, isoOf, mountCalendar, reactiveView, timed, today, ZONE } from "../../../../test/calendar-harness";
import type { FakeEngine } from "../../../../test/commands-fixtures";
import { task } from "../../../../test/sync-fixtures";

// The calendar's touch gestures (M3b spec §5.3, Task 9: the two-touch model) on the real calendar
// over real commands, with synthetic `PointerEvent`s of `pointerType: "touch"` (the browser's own
// scroll and click are not synthesised: a test sends the click the browser would). A hold on empty
// space opens a draft, a hold on a card or bar lifts it; a NEW touch on a lifted body or handle drags
// without a hold. Chromium and WebKit. The grid is scrolled so 08:00 is at its top, 1 px a minute.

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
  vi.restoreAllMocks();
});

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const frames = async (n: number) => {
  for (let i = 0; i < n; i++) await nextFrame();
};
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Longer than the touch hold (300 ms). */
const HOLD = 350;

let nextId = 20;
const touchEvent = (type: string, x: number, y: number, pointerId: number, o: PointerEventInit = {}) =>
  new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    pointerId,
    isPrimary: true,
    pointerType: "touch",
    button: type === "pointermove" ? -1 : 0,
    buttons: type === "pointerup" || type === "pointercancel" ? 0 : 1,
    clientX: x,
    clientY: y,
    ...o,
  });

const at = (x: number, y: number) => document.elementFromPoint(x, y) ?? document.body;

/** A new touch at (x, y) on the element there: `to` moves (and waits two frames), `up` lifts, `cancel` is the browser taking it for a scroll. */
function touch(x: number, y: number, o: PointerEventInit = {}) {
  const id = nextId++;
  at(x, y).dispatchEvent(touchEvent("pointerdown", x, y, id, o));
  let cx = x;
  let cy = y;
  return {
    async to(nx: number, ny: number) {
      cx = nx;
      cy = ny;
      document.body.dispatchEvent(touchEvent("pointermove", nx, ny, id, o));
      await frames(2);
    },
    up() {
      document.body.dispatchEvent(touchEvent("pointerup", cx, cy, id, o));
    },
    cancel() {
      document.body.dispatchEvent(touchEvent("pointercancel", cx, cy, id));
    },
  };
}
/** A tap: down and up at once. */
const tap = (x: number, y: number) => touch(x, y).up();
/** A hold: down, then held past the touch hold; returns the touch (still down). */
async function hold(x: number, y: number) {
  const t = touch(x, y);
  await wait(HOLD);
  return t;
}

const home = () => weekStartDay(today(), localeWeekStart());
const rect = (el: Element) => el.getBoundingClientRect();
const center = (el: Element) => {
  const r = rect(el);
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};
const ghostEl = () => document.querySelector<HTMLElement>(".ribbon .ghost");
const draftEl = () => document.querySelector<HTMLElement>(".ribbon .draft");
const draftInput = () => draftEl()?.querySelector<HTMLInputElement>("input") ?? null;
const liveRegion = () => document.querySelector<HTMLElement>(".calendar [aria-live=polite]");
const LIFTED = "Lifted. Drag to move, use the handles to change the time";

const timedOn = (day: number, from: number, to: number): Schedule => ({
  kind: "timed",
  startAt: atWallTime(dateOfEpochDay(day), from, ZONE),
  endAt: atWallTime(dateOfEpochDay(day), to, ZONE),
  tz: ZONE,
});
const allDayOn = (from: number, to: number): Schedule => ({ kind: "allDay", start: isoOf(from), end: isoOf(to) });
const text = (s: Schedule) =>
  s.kind === "timed" ? `timed ${s.startAt.toString()} ${s.endAt.toString()} ${s.tz}` : s.kind === "allDay" ? `allDay ${s.start} ${s.end}` : "none";
const scheduleNow = (engine: FakeEngine, id: string) => text(scheduleOf(engine.tasks.get(id)!));
const allDay = (id: string, from: number, to: number) =>
  task(id, { title: id, listId: "work", scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(from), endDate: isoOf(to) });

async function mount(tasks: Task[]) {
  const engine = indexedEngine(tasks);
  const view = reactiveView({ view: "week" });
  const m = await mountCalendar(engine, view);
  unmount = m.unmount;
  m.el.scrollTop = 480;
  await m.untilQuiet();
  const button = (id: string) => m.el.querySelector<HTMLElement>(`[data-task-id="${id}"]`)!;
  /** The card's or bar's root (`[data-task-item]`). */
  const item = (id: string) => button(id).closest<HTMLElement>("[data-task-item]")!;
  const lifted = (id: string) => item(id).classList.contains("lifted");
  const handle = (id: string, part: string) => item(id).querySelector<HTMLElement>(`.handle[data-part="${part}"]`);
  const colW = rect(m.el.querySelector(".date-cell")!).width;
  /** A point in day `day`'s column at wall minute `minute`. */
  const slot = (day: number, minute: number) => {
    const r = rect(m.el.querySelector(`.day[data-date="${isoOf(day)}"]`)!);
    return { x: r.left + r.width / 2, y: r.top + minute };
  };
  /** A point in the header over day `day`, in its first lane (an empty header's one lane, the free one). */
  const headerAt = (day: number) => {
    const col = rect(m.el.querySelector(`.date-cell[data-date="${isoOf(day)}"]`)!);
    const box = rect(m.el.querySelector("[data-header-box]")!);
    return { x: col.left + col.width / 2, y: box.top + 12 };
  };
  /** Holds the card or bar `id` until it lifts, then lifts the finger. */
  const lift = async (id: string) => {
    const c = center(button(id));
    const t = await hold(c.x, c.y);
    await expect.poll(() => lifted(id)).toBe(true);
    t.up();
    await frames(1);
  };
  return { ...m, engine, view, button, item, lifted, handle, colW, slot, headerAt, lift };
}

describe("calendar gestures: touch on empty space", () => {
  it("a tap on an empty slot makes no draft; a hold makes a default-duration draft at the 15-minute slot, and moving after the hold changes nothing", async () => {
    const h = home();
    const m = await mount([]);
    const s = m.slot(h + 1, 607);
    tap(s.x, s.y);
    await wait(HOLD);
    expect(draftEl()).toBeNull();

    const t = await hold(s.x, s.y);
    await expect.poll(() => draftInput()).not.toBeNull();
    expect(draftInput()!.getAttribute("aria-label")).toMatch(/10:00.*11:00/);
    const label = draftInput()!.getAttribute("aria-label");
    const place = rect(draftEl()!);
    await t.to(s.x, s.y + 120);
    await t.to(s.x + m.colW, s.y + 200);
    t.up();
    await frames(2);
    expect(document.querySelectorAll(".ribbon .draft")).toHaveLength(1);
    expect(draftInput()!.getAttribute("aria-label")).toBe(label);
    expect(rect(draftEl()!).top).toBe(place.top);
    expect(rect(draftEl()!).left).toBe(place.left);
    expect(ghostEl()).toBeNull();
    expect(m.engine.calls).toHaveLength(0);
  });

  it("with the editor open, a tap makes no draft and a hold still makes one; a hold on a header cell makes an all-day draft", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 3, 600, 60)]);
    m.ui.openEditor({ id: "t1", mode: "compact" });
    const s = m.slot(h + 1, 607);
    tap(s.x, s.y);
    await wait(HOLD);
    expect(draftEl()).toBeNull();
    (await hold(s.x, s.y)).up();
    await expect.poll(() => draftInput()).not.toBeNull();
    m.ui.closeEditor();
    draftInput()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await expect.poll(draftEl).toBeNull();

    const c = m.headerAt(h + 2);
    tap(c.x, c.y);
    await wait(HOLD);
    expect(draftEl()).toBeNull();
    (await hold(c.x, c.y)).up();
    await expect.poll(() => draftInput()).not.toBeNull();
    expect(draftInput()!.getAttribute("aria-label")).toMatch(/all day/);
    expect(m.engine.calls).toHaveLength(0);
  });
  it("a hold with a titled draft open creates that draft first; the new draft stays open when the touch lifts", async () => {
    const h = home();
    const m = await mount([]);
    const s = m.slot(h + 1, 607);
    (await hold(s.x, s.y)).up();
    await expect.poll(() => draftInput()).not.toBeNull();
    draftInput()!.value = "Call";
    draftInput()!.dispatchEvent(new Event("input", { bubbles: true }));
    const s2 = m.slot(h + 3, 907);
    const t = await hold(s2.x, s2.y);
    await expect.poll(() => draftInput()?.getAttribute("aria-label")).toMatch(/\b(15|3):00.*\b(16|4):00/);
    expect(m.engine.calls).toHaveLength(1);
    expect([...m.engine.tasks.values()].map((x) => x.title)).toEqual(["Call"]);
    t.up();
    await frames(2);
    expect(draftInput()?.getAttribute("aria-label")).toMatch(/\b(15|3):00.*\b(16|4):00/);
    expect(m.engine.calls).toHaveLength(1);
  });
});

describe("calendar gestures: lift (touch)", () => {
  it("a hold on a card lifts it with its handles; let go in place it stays lifted; the click after the lift opens nothing", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 2, 600, 60)]);
    const before = scheduleNow(m.engine, "t1");
    expect(m.handle("t1", "bottom")).toBeNull();
    const c = center(m.button("t1"));
    const t = await hold(c.x, c.y);
    await expect.poll(() => m.lifted("t1")).toBe(true);
    expect(m.lifted("t2")).toBe(false);
    // The handles: a 44 px target over the top and the bottom edge, mostly outside the card (its middle is for the move), a 10 px dot drawn in it.
    const card = rect(m.button("t1"));
    for (const [part, edge] of [
      ["top", card.top],
      ["bottom", card.bottom],
    ] as const) {
      const r = rect(m.handle("t1", part)!);
      expect([r.width, r.height]).toEqual([44, 44]);
      expect(r.top).toBeLessThan(edge);
      expect(r.bottom).toBeGreaterThan(edge);
      const inside = part === "top" ? r.bottom - edge : edge - r.top;
      expect(inside).toBeLessThan(r.height / 2);
      expect(Math.abs(r.left + r.width / 2 - (card.left + card.width / 2))).toBeLessThanOrEqual(1);
      expect(getComputedStyle(m.handle("t1", part)!, "::after").width).toBe("10px");
      // The handle is what a touch at its centre hits.
      expect(at(r.left + 22, r.top + 22).closest(".handle")?.getAttribute("data-part")).toBe(part);
    }
    expect(m.handle("t2", "bottom")).toBeNull();

    t.up();
    m.button("t1").click(); // the click a browser may send after the hold
    await frames(2);
    expect(m.ui.openEditor).not.toHaveBeenCalled();
    expect(ghostEl()).toBeNull();
    expect(m.engine.calls).toHaveLength(0);
    expect(scheduleNow(m.engine, "t1")).toBe(before);
    expect(m.lifted("t1")).toBe(true);
  });

  it("the hold carries the card in the same touch, by its body wherever it was held: one command, and it is put down", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const r = rect(m.button("t1"));
    // Held at its bottom edge, a mouse's resize zone.
    const [x, y] = [r.left + r.width / 2, r.bottom - 2];
    const t = await hold(x, y);
    await expect.poll(() => m.lifted("t1")).toBe(true);
    const moved = new TouchEvent("touchmove", { bubbles: true, cancelable: true });
    m.button("t1").dispatchEvent(moved);
    expect(moved.defaultPrevented).toBe(true); // the calendar does not scroll under it
    await t.to(x, y + 6);
    await t.to(x + m.colW, y + 60);
    expect(m.engine.calls).toHaveLength(0);
    expect(ghostEl()).not.toBeNull();
    t.up();
    m.button("t1").click();
    await frames(2);
    expect(m.engine.calls).toHaveLength(1);
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 2, 660, 720)));
    expect(m.lifted("t1")).toBe(false);
    expect(m.ui.openEditor).not.toHaveBeenCalled();
    const after = new TouchEvent("touchmove", { bubbles: true, cancelable: true });
    m.button("t1").dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false); // the next touch scrolls
  });

  it("the hold carries an all-day bar out of the header into a day's grid: it gets a time", async () => {
    const h = home();
    const m = await mount([allDay("a1", h + 1, h + 1)]);
    const c = center(m.button("a1"));
    const t = await hold(c.x, c.y);
    await expect.poll(() => m.lifted("a1")).toBe(true);
    const moved = new TouchEvent("touchmove", { bubbles: true, cancelable: true });
    m.button("a1").dispatchEvent(moved);
    expect(moved.defaultPrevented).toBe(true); // or Safari scrolls and takes the touch
    const s = m.slot(h + 2, 660);
    await t.to(c.x, c.y + 6);
    await t.to(s.x, s.y);
    t.up();
    await frames(2);
    expect(m.engine.calls).toHaveLength(1);
    expect(scheduleOf(m.engine.tasks.get("a1")!).kind).toBe("timed");
    expect(m.lifted("a1")).toBe(false);
  });

  it("a lifted bar dragged up above another bar of its day takes the top of its group (header order, ADR 0021)", async () => {
    const h = home();
    const m = await mount([allDay("p", h + 1, h + 1), allDay("q", h + 1, h + 1)]);
    const rp = rect(m.button("p"));
    expect(rect(m.button("q")).top).toBeGreaterThan(rp.top);
    await m.lift("q");
    const c = center(m.button("q"));
    const mv = touch(c.x, c.y);
    await mv.to(c.x, c.y - 6);
    await mv.to(c.x, rp.top + 2);
    mv.up();
    await frames(2);
    expect(m.engine.calls).toHaveLength(1);
    expect(scheduleNow(m.engine, "q")).toBe(text(allDayOn(h + 1, h + 1)));
    expect(rect(m.button("q")).top).toBeLessThan(rect(m.button("p")).top);
  });

  it("a new touch on the bottom handle resizes the lifted card, one command; a new touch on its body moves it without a hold; it stays lifted", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    await m.lift("t1");

    const hb = center(m.handle("t1", "bottom")!);
    const r = touch(hb.x, hb.y);
    await r.to(hb.x, hb.y + 6);
    await r.to(hb.x, hb.y + 60);
    expect(m.engine.calls).toHaveLength(0);
    expect(ghostEl()).not.toBeNull();
    r.up();
    expect(m.engine.calls).toHaveLength(1);
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 1, 600, 720)));
    await frames(2);
    expect(m.lifted("t1")).toBe(true);

    const c = center(m.button("t1"));
    const mv = touch(c.x, c.y);
    await mv.to(c.x + 6, c.y);
    await mv.to(c.x + m.colW, c.y + 60);
    mv.up();
    expect(m.engine.calls).toHaveLength(2);
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 2, 660, 780)));
    await frames(2);
    expect(m.lifted("t1")).toBe(true);
    m.commands.undo();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 1, 600, 720)));
  });

  it("a touch drag of a member drags it alone (touch multi-drag is deferred, D12)", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 2, 600, 60)]);
    m.setGroup({ id: "t1" }, { id: "t2" });
    await frames(1);
    await m.lift("t1");
    const c = center(m.button("t1"));
    const mv = touch(c.x, c.y);
    await mv.to(c.x + 6, c.y);
    await mv.to(c.x + m.colW, c.y + 60);
    expect(document.querySelector(".ribbon [data-group-ghost]")).toBeNull();
    expect(ghostEl()).not.toBeNull();
    mv.up();
    expect(m.engine.calls).toHaveLength(1);
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 2, 660, 720)));
    expect(scheduleNow(m.engine, "t2")).toBe(text(timedOn(h + 2, 600, 660)));
  });

  it("a touch drag never copies", async () => {
    // Duplicate tasks spec §6.1 (D14): copy mode is a mouse with ⌥ held; a touch moves, ⌥ or not.
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const run = vi.spyOn(m.commands, "run");
    await m.lift("t1");
    const c = center(m.button("t1"));
    const mv = touch(c.x, c.y, { altKey: true });
    await mv.to(c.x + 6, c.y);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", altKey: true, bubbles: true, cancelable: true }));
    await mv.to(c.x + m.colW, c.y + 60);
    expect(ghostEl()?.querySelector("[data-ghost-count]") ?? null).toBeNull();
    expect(m.el.closest(".ribbon-box")!.classList.contains("copying")).toBe(false);
    expect(m.item("t1").classList.contains("source")).toBe(true);
    mv.up();
    expect(run.mock.calls.map(([id]) => id)).toEqual(["task.setSchedule"]);
    expect(m.engine.tasks.size).toBe(1);
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 2, 660, 720)));
  });

  it("a 15-minute card's text stays whole inside the card, lifted or not (a lifted card clips nothing: its handles reach past it)", async () => {
    const h = home();
    const m = await mount(["t1", "t2"].map((id, i) => timed(id, h + 1 + i, 600, 15, { title: "A long title that cannot fit a short card" })));
    await m.lift("t1");
    for (const id of ["t1", "t2"]) {
      const card = rect(m.item(id));
      const title = m.item(id).querySelector<HTMLElement>(".title")!;
      const letters = document.createRange();
      letters.selectNodeContents(title);
      const text = letters.getBoundingClientRect();
      // Its letters are inside the card, and the title's own box, which cuts a long title, holds them whole.
      expect(text.top).toBeGreaterThanOrEqual(card.top - 0.5);
      expect(text.bottom).toBeLessThanOrEqual(card.bottom + 0.5);
      const box = rect(title);
      expect(getComputedStyle(title).overflow).toBe("hidden");
      expect(box.height).toBeGreaterThanOrEqual(text.height);
      expect(box.left).toBeGreaterThanOrEqual(card.left);
      expect(box.right).toBeLessThanOrEqual(card.right);
      // No time line under it: the card has no room for one.
      expect(getComputedStyle(m.item(id).querySelector(".time")!).display).toBe("none");
    }
    expect(rect(m.handle("t1", "bottom")!).bottom).toBeGreaterThan(rect(m.item("t1")).bottom);
  });

  it("a handle's first movement never makes it a move: a diagonal start on the card's bottom handle still resizes, a downward start on a bar's end handle still stretches", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), allDay("a1", h + 1, h + 1)]);
    await m.lift("t1");
    const hb = center(m.handle("t1", "bottom")!);
    const r = touch(hb.x, hb.y);
    await r.to(hb.x + 6, hb.y + 3); // more sideways than down: a finger's first px are noisy
    await r.to(hb.x + 6, hb.y + 60);
    r.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 1, 600, 720)));

    await m.lift("a1");
    const he = center(m.handle("a1", "end")!);
    const st = touch(he.x, he.y);
    await st.to(he.x + 2, he.y + 5);
    await st.to(he.x + 2 * m.colW, he.y + 5);
    st.up();
    expect(scheduleNow(m.engine, "a1")).toBe(text(allDayOn(h + 1, h + 3)));
    expect(m.engine.calls).toHaveLength(2);
  });

  it("the lifted body and its handles take touch-action: none, other cards keep theirs; only the cards listen to touchmove, never the scroller or the window", async () => {
    const added = vi.spyOn(EventTarget.prototype, "addEventListener");
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 2, 600, 60)]);
    const auto = getComputedStyle(m.button("t2")).touchAction;
    expect(getComputedStyle(m.button("t1")).touchAction).toBe(auto);
    expect(auto).not.toBe("none");
    await m.lift("t1");
    expect(getComputedStyle(m.button("t1")).touchAction).toBe("none");
    expect(getComputedStyle(m.handle("t1", "top")!).touchAction).toBe("none");
    expect(getComputedStyle(m.handle("t1", "bottom")!).touchAction).toBe("none");
    expect(getComputedStyle(m.button("t2")).touchAction).toBe(auto);
    // A drag of the lifted body, then a tap elsewhere.
    const c = center(m.button("t1"));
    const mv = touch(c.x, c.y);
    await mv.to(c.x, c.y + 60);
    mv.up();
    const s = m.slot(h + 4, 300);
    tap(s.x, s.y);
    await frames(2);
    expect(m.lifted("t1")).toBe(false);
    expect(getComputedStyle(m.button("t1")).touchAction).toBe(auto);
    const listening = added.mock.contexts.filter((_, i) => added.mock.calls[i]![0] === "touchmove" && (added.mock.calls[i]![2] as AddEventListenerOptions | undefined)?.passive === false);
    expect(listening.length).toBeGreaterThan(0);
    expect(listening.every((node) => node instanceof HTMLElement && node.dataset.taskId !== undefined)).toBe(true);
  });

  it("a tap on the lifted body opens the compact editor and lowers it", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    await m.lift("t1");
    const c = center(m.button("t1"));
    tap(c.x, c.y);
    m.button("t1").click(); // the browser's click after the tap
    expect(m.ui.openEditor).toHaveBeenLastCalledWith({ id: "t1", mode: "compact" });
    await frames(1);
    expect(m.lifted("t1")).toBe(false);
    expect(m.handle("t1", "bottom")).toBeNull();
    expect(m.engine.calls).toHaveLength(0);
  });

  it("a tap elsewhere lowers it, and so does a touch that starts a scroll elsewhere; a hold on another card lifts that one instead", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 2, 600, 60)]);
    await m.lift("t1");
    const s = m.slot(h + 4, 300);
    tap(s.x, s.y);
    await frames(1);
    expect(m.lifted("t1")).toBe(false);

    await m.lift("t1");
    const sw = touch(s.x, s.y);
    await sw.to(s.x, s.y - 30);
    sw.cancel(); // the browser scrolls
    await frames(1);
    expect(m.lifted("t1")).toBe(false);

    await m.lift("t1");
    await m.lift("t2");
    expect(m.lifted("t1")).toBe(false);
    expect(m.lifted("t2")).toBe(true);
    expect(document.querySelectorAll(".ribbon .lifted")).toHaveLength(1);
    expect(m.engine.calls).toHaveLength(0);
  });

  it("Esc, a wheel scroll, a view command and the task leaving the store lower it", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    await m.lift("t1");
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    document.body.dispatchEvent(esc);
    await frames(1);
    expect(m.lifted("t1")).toBe(false);
    // Consumed (M5a R16): the shell's `Esc` fallback does not also close a side panel.
    expect(esc.defaultPrevented).toBe(true);

    // With the editor open the `Esc` still reaches it (not consumed), and lowers the card too.
    await m.lift("t1");
    m.ui.openEditor({ id: "t1", mode: "compact" });
    const escOpen = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    document.body.dispatchEvent(escOpen);
    await frames(1);
    expect(m.lifted("t1")).toBe(false);
    expect(escOpen.defaultPrevented).toBe(false);
    m.ui.closeEditor();

    await m.lift("t1");
    m.el.dispatchEvent(new WheelEvent("wheel", { deltaY: 40, bubbles: true, cancelable: true }));
    await frames(1);
    expect(m.lifted("t1")).toBe(false);

    await m.lift("t1");
    m.commands.run("calendar.view", { view: "days" });
    await frames(2);
    await m.untilQuiet();
    expect(m.lifted("t1")).toBe(false);
    m.commands.run("calendar.view", { view: "week" });
    await m.untilQuiet();

    await m.lift("t1");
    m.commands.run("task.delete", { id: "t1" });
    await frames(1);
    expect(liveRegion()!.textContent).toBe("");
    m.commands.undo();
    await expect.poll(() => m.button("t1")).toBeTruthy();
    expect(m.lifted("t1")).toBe(false);
  });

  it("a period jump (`t`, `←` / `→`) lowers it: a user scroll", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    await m.lift("t1");
    m.commands.run("calendar.next");
    await frames(1);
    expect(m.lifted("t1")).toBe(false);
    await m.untilQuiet();

    m.commands.run("calendar.today");
    await m.untilQuiet();
    await m.lift("t1");
    m.commands.run("calendar.today");
    await frames(1);
    expect(m.lifted("t1")).toBe(false);
  });

  it("the controller's own auto-scroll during a handle drag does not lower it", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    await m.lift("t1");
    const box = rect(m.el);
    const hb = center(m.handle("t1", "bottom")!);
    const r = touch(hb.x, hb.y);
    await r.to(hb.x, hb.y + 6);
    const top = m.el.scrollTop;
    await r.to(hb.x, box.bottom - 5);
    await frames(5);
    expect(m.el.scrollTop).toBeGreaterThan(top);
    r.up();
    await m.untilQuiet();
    expect(m.engine.calls).toHaveLength(1);
    expect(m.lifted("t1")).toBe(true);
  });

  it("the live region announces a lift once: a move keeps it lifted without a new announcement; a new lift announces again", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    expect(liveRegion()!.textContent).toBe("");
    await m.lift("t1");
    expect(liveRegion()!.textContent).toBe(LIFTED);
    const records: MutationRecord[] = [];
    const mo = new MutationObserver((r) => records.push(...r));
    mo.observe(liveRegion()!, { childList: true, subtree: true, characterData: true });
    const c = center(m.button("t1"));
    const mv = touch(c.x, c.y);
    await mv.to(c.x + 6, c.y);
    await mv.to(c.x + m.colW, c.y);
    mv.up();
    await frames(2);
    expect(m.lifted("t1")).toBe(true);
    expect(records.concat(mo.takeRecords())).toEqual([]);
    mo.disconnect();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await frames(1);
    expect(liveRegion()!.textContent).toBe("");
    await m.lift("t1");
    expect(liveRegion()!.textContent).toBe(LIFTED);
  });

  it("a quick swipe on a card is no gesture: nothing lifts, no ghost, nothing written", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const c = center(m.button("t1"));
    const sw = touch(c.x, c.y);
    await sw.to(c.x, c.y - 12);
    await sw.to(c.x, c.y - 60);
    sw.cancel(); // the browser scrolls
    await wait(HOLD);
    // A swipe the browser does not cancel (it ends where it began, still not a hold).
    const sw2 = touch(c.x, c.y);
    await sw2.to(c.x + 20, c.y);
    await wait(HOLD);
    sw2.up();
    await frames(2);
    expect(m.lifted("t1")).toBe(false);
    expect(ghostEl()).toBeNull();
    expect(m.engine.calls).toHaveLength(0);
  });

  it("a bar lifts too: its end handle stretches it, its body moves it", async () => {
    const h = home();
    const m = await mount([allDay("a1", h + 1, h + 1)]);
    await m.lift("a1");
    // Centred on the edges of the bar's button (inside its coloured edge).
    const bar = rect(m.button("a1"));
    for (const [part, edge] of [
      ["start", bar.left],
      ["end", bar.right],
    ] as const) {
      const r = rect(m.handle("a1", part)!);
      expect([r.width, r.height]).toEqual([44, 44]);
      expect(Math.abs(r.left + r.width / 2 - edge)).toBeLessThanOrEqual(1);
    }
    expect(getComputedStyle(m.button("a1")).touchAction).toBe("none");
    const he = center(m.handle("a1", "end")!);
    const st = touch(he.x, he.y);
    await st.to(he.x + 6, he.y);
    await st.to(he.x + 2 * m.colW, he.y);
    st.up();
    expect(scheduleNow(m.engine, "a1")).toBe(text(allDayOn(h + 1, h + 3)));
    await frames(2);
    expect(m.lifted("a1")).toBe(true);

    const b = rect(m.button("a1"));
    const x = b.left + m.colW * 1.5;
    const y = b.top + b.height / 2;
    const mv = touch(x, y);
    await mv.to(x + 6, y);
    await mv.to(x + m.colW, y);
    mv.up();
    expect(scheduleNow(m.engine, "a1")).toBe(text(allDayOn(h + 2, h + 4)));
    expect(m.engine.calls).toHaveLength(2);
  });
});
