import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cdp, server } from "vitest/browser";
import "../../ui/tokens.css";
import { TaskStatus, type UserSettings } from "../../core/pb/todopia/sync/v1/entities_pb";
import type { DragItem, DropTarget } from "../../model/drop";
import type { Schedule } from "../../model/schedule";
import { SLOT_END, SLOT_START } from "../../model/ribbon";
import { axisOf, NIGHT_HOLD_DELAY_MS, NIGHT_HOLD_MS, STRIP_PX, yAt, type TimeAxis } from "../../model/time-axis";
import type { Task } from "../../sync";
import { createDrag } from "../../widgets";
import { isoOf, timed } from "../../../../test/calendar-harness";
import { settings, task } from "../../../../test/sync-fixtures";
import { fakeAccess } from "../../../../test/commands-fixtures";
import { allDayOn, center, frames, ghostEl, groupGhosts, home, mount, press, rect, scheduleNow, text, timedOn, useGestureHooks } from "../../../../test/gestures-harness";
import * as bandChunk from "./band-chunk";
import { loadNight } from "./night-chunk";

// Calendar gestures across a collapsed night ("Hide the night", spec 2026-11-30 §5, §8 cases 13, 15–22): the hold that
// opens it — the only way a gesture opens it (owner 2026-11-30): passing over a strip, or dragging a card drawn across
// it, never does — and its fill on the strip, nothing landing hidden, the press on a strip, the group's per-member ghosts. The night 01:00–07:00, the grid
// scrolled to 00:00 at 1 px a minute; places come from `yAt` and the body's box with a pixel of tolerance, the hold from
// a stopped clock (`NIGHT_HOLD_MS`).

vi.mock("./draft-chunk", async (importOriginal) => {
  const real = await importOriginal<typeof import("./draft-chunk")>();
  return { ...real, loadDraft: vi.fn(real.loadDraft), loadedDraft: vi.fn(real.loadedDraft) };
});
vi.mock("./band-chunk", async (importOriginal) => {
  const real = await importOriginal<typeof import("./band-chunk")>();
  return { ...real, loadBand: vi.fn(real.loadBand), loadedBand: vi.fn(real.loadedBand) };
});

useGestureHooks();
beforeEach(async () => {
  await loadNight();
  await bandChunk.loadBand();
});

const NIGHT: Partial<UserSettings> = { nightHidden: true, nightStartMin: 60, nightEndMin: 420 };
const SHUT = axisOf({ hidden: true, start: 60, end: 420 }, false);
const OPEN = axisOf({ hidden: true, start: 60, end: 420 }, true);
const ALT = { altKey: true };

/** From here on a timer fires only as `wait` says, so a loaded machine never holds longer than the test. The holds read the time too. */
const stopClock = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
/** `ms` pass on the stopped clock. */
const wait = async (ms: number) => void vi.advanceTimersByTime(ms);
afterEach(() => vi.useRealTimers());
/** Past the hold that opens the night. */
const HOLD = NIGHT_HOLD_MS + 100;
/** Well short of it. */
const HOVER = NIGHT_HOLD_MS / 3;

async function mountNight(tasks: Task[], o: { selection?: boolean; access?: ReturnType<typeof fakeAccess> } = {}) {
  const m = await mount(tasks, {}, { ...o, night: NIGHT });
  m.el.scrollTop = 0;
  await m.untilQuiet();
  stopClock();
  return m;
}
type Mounted = Awaited<ReturnType<typeof mountNight>>;

const body = () => document.querySelector<HTMLElement>(".ribbon .body")!;
const px = () => Number(body().style.getPropertyValue("--px-per-min"));
const collapsed = () => body().classList.contains("night");
const columnOf = (day: number) => rect(document.querySelector(`.ribbon .day[data-date="${isoOf(day)}"]`)!);
/** The client point in `day`'s column at `minute` on `axis`. */
const slotOn = (axis: TimeAxis, day: number, minute: number) => {
  const col = columnOf(day);
  return { x: col.left + col.width / 2, y: rect(body()).top + yAt(axis, minute, px()) };
};
/** The middle of the collapsed strip in `day`'s column. */
const stripOf = (day: number) => {
  const p = slotOn(SHUT, day, 60);
  return { x: p.x, y: p.y + STRIP_PX / 2 };
};
/** The ghost's unscaled box (its lift scales it about its centre). */
const ghostBox = () => {
  const el = ghostEl()!;
  const g = rect(el);
  const cy = g.top + g.height / 2;
  return { top: cy - el.offsetHeight / 2, bottom: cy + el.offsetHeight / 2 };
};
/** The ghost spans `start`–`end` on `axis`, less a card's insets in the slot (`SLOT_START`, `SLOT_END`). */
function expectGhost(axis: TimeAxis, start: number, end: number) {
  const b = ghostBox();
  const top = rect(body()).top;
  expect(Math.abs(b.top - SLOT_START - (top + yAt(axis, start, px())))).toBeLessThanOrEqual(1);
  expect(Math.abs(b.bottom + SLOT_END - (top + yAt(axis, end, px())))).toBeLessThanOrEqual(1);
}
const chipOf = (day: number) => document.querySelector<HTMLElement>(`.ribbon .column[data-day="${day}"] [data-night-chip]`)?.textContent?.trim();
/** How far below its top the press grabbed the card of `id` (px), and the press point. */
const grabOf = (m: Mounted, id: string) => {
  const c = center(m.button(id));
  const top = rect(m.button(id).closest("[data-task-item]")!).top;
  return { ...c, dy: c.y - top };
};

describe("the night without access (billing spec §5.4)", () => {
  it("a click on the strip still opens the night: opening it only reads", async () => {
    const h = home();
    const m = await mountNight([], { access: fakeAccess({ canEdit: false, billing: true }) });
    expect(collapsed()).toBe(true);
    const s = stripOf(h + 1);
    press(s.x, s.y).up();
    await expect.poll(() => collapsed()).toBe(false);
    expect(document.querySelector(".ribbon .draft")).toBeNull();
    expect(m.engine.calls).toHaveLength(0);
  });
});

describe("gestures across the night: hold to open (§8 cases 15, 17, 20)", () => {
  it("a drag held on the strip opens the night; a drop at 03:00 commits 03:00; the night collapses and the strip's chip counts it", async () => {
    const d = home() + 2;
    const m = await mountNight([timed("t1", d, 600, 60)]);
    const g = grabOf(m, "t1");
    const p = press(g.x, g.y);
    await p.to(g.x, g.y + 10);
    const s = stripOf(d);
    const stripTop = s.y - STRIP_PX / 2;
    await p.to(s.x, s.y);
    expect(collapsed()).toBe(true);
    await wait(HOLD);
    await frames(2);
    expect(collapsed()).toBe(false);
    expect(m.view.nightOpen).toBe(true);
    // Opened anchored at the strip's top: 01:00 stays where the strip began.
    expect(Math.abs(slotOn(OPEN, d, 60).y - stripTop)).toBeLessThanOrEqual(1);
    const at3 = slotOn(OPEN, d, 180);
    await p.to(at3.x, at3.y + g.dy);
    expectGhost(OPEN, 180, 240);
    expect(m.engine.calls).toHaveLength(0);
    p.up();
    expect(m.engine.calls).toHaveLength(1);
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(d, 180, 240)));
    await frames(2);
    expect(collapsed()).toBe(true);
    expect(m.view.nightOpen).toBe(false);
    expect(m.el.querySelector('[data-task-id="t1"]')).toBeNull();
    expect(chipOf(d)).toBe("1");
  });

  it("the collapse at the drop keeps the dropped card where it was dropped", async () => {
    const d = home() + 2;
    const m = await mountNight([timed("t1", d, 600, 60)]);
    const g = grabOf(m, "t1");
    const p = press(g.x, g.y);
    await p.to(g.x, g.y + 10);
    const s = stripOf(d);
    await p.to(s.x, s.y);
    await wait(HOLD);
    await frames(2);
    expect(collapsed()).toBe(false);
    // Scrolled meanwhile (the open night is tall), then dropped across the night's end: 06:30–07:30.
    m.el.scrollTop = 360;
    await frames(2);
    const at = slotOn(OPEN, d, 390);
    await p.to(at.x, at.y + g.dy);
    expectGhost(OPEN, 390, 450);
    const bottom = ghostBox().bottom;
    p.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(d, 390, 450)));
    await frames(2);
    expect(collapsed()).toBe(true);
    // Its visible part (07:00–07:30) did not move on screen.
    expect(Math.abs(rect(m.button("t1").closest("[data-task-item]")!).bottom + SLOT_END - bottom)).toBeLessThanOrEqual(1);
  });

  it("an Esc after the night opened cancels and collapses it; a night the user opened stays open", async () => {
    const d = home() + 2;
    const m = await mountNight([timed("t1", d, 600, 60)]);
    const g = grabOf(m, "t1");
    let p = press(g.x, g.y);
    await p.to(g.x, g.y + 10);
    await p.to(stripOf(d).x, stripOf(d).y);
    await wait(HOLD);
    await frames(2);
    expect(collapsed()).toBe(false);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    p.up();
    await frames(2);
    expect(collapsed()).toBe(true);
    expect(m.engine.calls).toHaveLength(0);
    // Opened by the user: a drop into it leaves it open.
    m.commands.run("calendar.toggleNightOpen");
    await frames(2);
    expect(collapsed()).toBe(false);
    const g2 = grabOf(m, "t1");
    p = press(g2.x, g2.y);
    await p.to(g2.x, g2.y + 10);
    const at = slotOn(OPEN, d, 180);
    await p.to(at.x, at.y + g2.dy);
    p.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(d, 180, 240)));
    await frames(2);
    expect(collapsed()).toBe(false);
    expect(m.view.nightOpen).toBe(true);
  });

  it("a resize of the top into the night: held, it opens and takes 04:00; not held, it stops at the strip (07:00)", async () => {
    const d = home() + 2;
    const m = await mountNight([timed("t1", d, 480, 60), timed("t2", d + 1, 480, 60)]);
    const topOf = (id: string) => center(m.button(id).closest("[data-task-item]")!.querySelector('[data-part="top"]')!);
    // Not held: the moving edge stops at the strip's bottom edge.
    let t = topOf("t2");
    let p = press(t.x, t.y);
    await p.to(t.x, t.y - 10);
    await p.to(stripOf(d + 1).x, stripOf(d + 1).y);
    await wait(HOVER);
    expect(collapsed()).toBe(true);
    expectGhost(SHUT, 420, 540);
    p.up();
    expect(scheduleNow(m.engine, "t2")).toBe(text(timedOn(d + 1, 420, 540)));
    await frames(2);
    // Held: the night opens and the edge goes where the pointer is.
    t = topOf("t1");
    p = press(t.x, t.y);
    await p.to(t.x, t.y - 10);
    await p.to(stripOf(d).x, stripOf(d).y);
    await wait(HOLD);
    await frames(2);
    expect(collapsed()).toBe(false);
    const at4 = slotOn(OPEN, d, 240);
    await p.to(at4.x, at4.y);
    p.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(d, 240, 540)));
    await frames(2);
    expect(collapsed()).toBe(true);
  });

  it("an ⌥-drag copy held on the strip opens the night and copies at 03:00; the original stays", async () => {
    const d = home() + 2;
    const m = await mountNight([timed("t1", d, 600, 60)]);
    const run = vi.spyOn(m.commands, "run");
    const g = grabOf(m, "t1");
    const p = press(g.x, g.y, ALT);
    await p.to(g.x, g.y + 10, ALT);
    await p.to(stripOf(d).x, stripOf(d).y, ALT);
    await wait(HOLD);
    await frames(2);
    expect(collapsed()).toBe(false);
    const at3 = slotOn(OPEN, d, 180);
    await p.to(at3.x, at3.y + g.dy, ALT);
    p.up(at3.x, at3.y + g.dy, ALT);
    const copies = run.mock.calls.filter(([id]) => id === "task.duplicate").map(([, a]) => a) as { items: { schedule: Schedule }[] }[];
    expect(copies.map((c) => c.items.map((i) => text(i.schedule)))).toEqual([[text(timedOn(d, 180, 240))]]);
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(d, 600, 660)));
    await frames(2);
    expect(collapsed()).toBe(true);
  });
});

describe("gestures across the night: the hold's timer", () => {
  it("an Esc, a window blur or a pointercancel before the hold ends it: the night stays collapsed, nothing is written", async () => {
    const d = home() + 2;
    const m = await mountNight([timed("t1", d, 600, 60)]);
    const ends: ((p: ReturnType<typeof press>) => void)[] = [
      (p) => {
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        p.up();
      },
      () => window.dispatchEvent(new Event("blur")),
      () => document.body.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 1, isPrimary: true, pointerType: "mouse" })),
    ];
    for (const endIt of ends) {
      const g = grabOf(m, "t1");
      const p = press(g.x, g.y);
      await p.to(g.x, g.y + 10);
      await p.to(stripOf(d).x, stripOf(d).y);
      await wait(HOVER);
      endIt(p);
      await wait(HOLD);
      await frames(2);
      expect(collapsed()).toBe(true);
      expect(m.view.nightOpen).toBe(false);
      expect(ghostEl()).toBeNull();
    }
    expect(m.engine.calls).toHaveLength(0);
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(d, 600, 660)));
  });

  it("handed over to another zone, the hold starts afresh back on the strip", async () => {
    const d = home() + 2;
    const m = await mountNight([timed("t1", d, 600, 60)]);
    // A stand-in for the sidebar's outside zone right of a narrowed calendar (as `GesturesDrop`'s off-calendar tests).
    let box = m.el.parentElement!;
    while (getComputedStyle(box).position !== "fixed") box = box.parentElement!;
    vi.useRealTimers(); // the calendar settles in its new width by itself
    box.style.width = "1100px";
    await frames(2);
    await m.untilQuiet();
    stopClock();
    const el = document.createElement("div");
    el.style.cssText = "position:fixed;left:1150px;top:0;width:250px;height:900px";
    document.body.append(el);
    const unregister = m.zones.register({ element: () => el, accepts: () => true, over: () => ({ allowed: true }), leave: () => {}, drop: () => {} });
    try {
      const g = grabOf(m, "t1");
      const p = press(g.x, g.y);
      await p.to(g.x, g.y + 10);
      await p.to(stripOf(d).x, stripOf(d).y);
      await wait(NIGHT_HOLD_MS - 150);
      await p.to(1250, stripOf(d).y); // over the other zone
      await frames(2);
      await p.to(stripOf(d).x, stripOf(d).y);
      await wait(250); // past the first timer's end: had it run on, the night would be open
      expect(collapsed()).toBe(true);
      await wait(NIGHT_HOLD_MS - 250 + 100);
      await frames(2);
      expect(collapsed()).toBe(false);
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      p.up();
    } finally {
      unregister();
      el.remove();
    }
  });
});

describe("gestures across the night: nothing lands hidden (§8 cases 16, 21)", () => {
  it("a card grabbed near its bottom and dropped on the strip without a hold lands just below it, wholly visible; the ghost shows it", async () => {
    const d = home() + 2;
    const m = await mountNight([timed("t1", d, 600, 60)]);
    const item = rect(m.button("t1").closest("[data-task-item]")!);
    const x = item.left + item.width / 2;
    const y = item.bottom - 8;
    const p = press(x, y);
    await p.to(x, y - 10);
    await p.to(stripOf(d).x, stripOf(d).y);
    await wait(HOVER);
    expect(collapsed()).toBe(true);
    expectGhost(SHUT, 420, 480);
    p.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(d, 420, 480)));
    await frames(2);
    expect(collapsed()).toBe(true);
    expect(m.button("t1")).not.toBeNull();
  });

  it("a card coming from above the strip lands just above it", async () => {
    const d = home() + 2;
    const m = await mountNight([timed("t2", d, 600, 30)]);
    const g = grabOf(m, "t2");
    const p = press(g.x, g.y);
    await p.to(g.x, g.y - 10);
    // Up past the strip to 00:30, then back down onto it.
    const above = slotOn(SHUT, d, 30);
    await p.to(above.x, above.y + g.dy);
    await p.to(stripOf(d).x, stripOf(d).y);
    expectGhost(SHUT, 30, 60);
    p.up();
    expect(scheduleNow(m.engine, "t2")).toBe(text(timedOn(d, 30, 60)));
  });

  /** The sidebar's drag (a stand-in scroller with one row, as `GesturesDrop`'s) over the calendar's registered zone. */
  function sidebarDrag(m: Mounted) {
    const scroller = document.createElement("div");
    scroller.style.cssText = "position:fixed;left:1300px;top:0;width:100px;height:200px;z-index:50;background:#ccc";
    const row = document.createElement("div");
    row.style.cssText = "height:32px";
    scroller.append(row);
    document.body.append(scroller);
    const drag = createDrag<DragItem, DropTarget>({
      scroller: () => scroller,
      zones: m.zones,
      resolve: () => ({ target: { kind: "none" }, indicator: { kind: "line", beforeRow: 1, depth: 0 } }),
      drop: () => {},
    });
    const action = drag.source(row, { item: { kind: "task", id: "s1" }, enabled: true });
    const from = rect(row);
    cleanups.push(() => {
      action?.destroy?.();
      drag.dispose();
      scroller.remove();
    });
    return { start: { x: from.left + 20, y: from.top + 16 } };
  }
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    for (const fn of cleanups.splice(0)) fn();
  });
  const unscheduled = (id: string) => task(id, { title: id, listId: "work", status: TaskStatus.TODO });

  it("a sidebar task dropped on the strip lands just outside it; held there, the night opens and it lands at 03:00", async () => {
    const d = home() + 2;
    const m = await mountNight([unscheduled("s1")]);
    let s = sidebarDrag(m);
    let p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    // From 00:00 (a slot touching the strip, not crossing it: the night stays collapsed).
    const above = slotOn(SHUT, d, 0);
    await p.to(above.x, above.y + 2);
    expect(collapsed()).toBe(true);
    await p.to(stripOf(d).x, stripOf(d).y);
    expectGhost(SHUT, 0, 60);
    p.up();
    expect(scheduleNow(m.engine, "s1")).toBe(text(timedOn(d, 0, 60)));
    await frames(2);
    m.commands.undo();
    s = sidebarDrag(m);
    p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    await p.to(stripOf(d).x, stripOf(d).y);
    await wait(HOLD);
    await frames(2);
    expect(collapsed()).toBe(false);
    const at3 = slotOn(OPEN, d, 180);
    await p.to(at3.x, at3.y + 5);
    p.up();
    expect(scheduleNow(m.engine, "s1")).toBe(text(timedOn(d, 180, 240)));
    await frames(2);
    expect(collapsed()).toBe(true);
    expect(chipOf(d)).toBe("1");
  });
});

describe("gestures across the night: a press on the strip (§8 case 18)", () => {
  it("a press-drag from the strip draws only after leaving it, from the edge it left by; a release on it draws nothing", async () => {
    const d = home() + 2;
    const m = await mountNight([]);
    const s = stripOf(d);
    let p = press(s.x, s.y);
    await p.to(s.x + 20, s.y + 4);
    expect(ghostEl()).toBeNull();
    p.up();
    await frames(2);
    expect(document.querySelector(".ribbon .draft")).toBeNull();
    expect(collapsed()).toBe(true);
    // Left by its bottom edge: from 07:00 down to the pointer.
    p = press(s.x, s.y);
    await p.to(s.x + 20, s.y + 4);
    const at8 = slotOn(SHUT, d, 480);
    await p.to(at8.x, at8.y);
    expectGhost(SHUT, 420, 480);
    p.up();
    await frames(2);
    expect(document.querySelector(".ribbon .draft")).not.toBeNull();
    expect(m.engine.calls).toHaveLength(0);
  });

  it("left by its top edge, the draw runs from 01:00 up", async () => {
    const d = home() + 2;
    await mountNight([]);
    const s = stripOf(d);
    const p = press(s.x, s.y);
    await p.to(s.x + 20, s.y - 4);
    const at = slotOn(SHUT, d, 30);
    await p.to(at.x, at.y);
    expectGhost(SHUT, 30, 60);
    p.up();
  });
});

describe("gestures across the night: a group (§8 cases 19, 22)", () => {
  type Item = { id: string };
  const choose = (m: Mounted, ...items: Item[]) =>
    m.selection!.selection.selectMany(
      items.map((i) => ({ ...i, surface: "calendar" as const })),
      { add: false },
    );
  const boxes = groupGhosts;

  it("members on both sides of the strip: a member's proposal crossing it leaves the night collapsed, each ghost placed by its own minutes; the drop is one step", async () => {
    const d = home() + 2;
    const m = await mountNight([timed("a", d, 30, 30), timed("b", d, 480, 60)], { selection: true });
    choose(m, { id: "a" }, { id: "b" });
    const before = ["a", "b"].map((id) => scheduleNow(m.engine, id));
    const g = grabOf(m, "b");
    const p = press(g.x, g.y);
    await p.to(g.x + 10, g.y);
    await p.to(g.x, g.y + 15 * px());
    // `a` (00:45–01:15) crosses into the strip: the night stays collapsed, its ghost drawn on the collapsed axis.
    expect(collapsed()).toBe(true);
    expect(m.view.nightOpen).toBe(false);
    expect(boxes()).toHaveLength(2);
    const top = rect(body()).top;
    const [ga, gb] = ["a", "b"].map((id) => rect(boxes().find((el) => Math.abs(rect(el).top - SLOT_START - (top + yAt(SHUT, id === "a" ? 45 : 495, px()))) <= 1)!));
    expect(Math.abs(gb!.bottom + SLOT_END - (top + yAt(SHUT, 555, px())))).toBeLessThanOrEqual(1); // the card's insets kept
    p.up();
    expect(m.engine.calls).toHaveLength(1);
    expect(["a", "b"].map((id) => scheduleNow(m.engine, id))).toEqual([text(timedOn(d, 45, 75)), text(timedOn(d, 495, 555))]);
    await frames(2);
    expect(collapsed()).toBe(true);
    // Each card stands where its ghost did (`a`, mostly under the strip, at a card's least height).
    for (const [id, g] of [["a", ga!], ["b", gb!]] as const) {
      const card = rect(m.button(id).closest("[data-task-item]")!);
      expect(Math.abs(card.top - g.top)).toBeLessThanOrEqual(1);
      expect(Math.abs(card.bottom - g.bottom)).toBeLessThanOrEqual(1);
    }
    m.commands.undo();
    expect(["a", "b"].map((id) => scheduleNow(m.engine, id))).toEqual(before);
  });

  it("a group dropped so a member would lie in the night is nudged out of it", async () => {
    const d = home() + 2;
    const m = await mountNight([timed("a", d, 540, 60), timed("b", d, 720, 60)], { selection: true });
    choose(m, { id: "a" }, { id: "b" });
    const g = grabOf(m, "a");
    const p = press(g.x, g.y);
    await p.to(g.x + 10, g.y);
    await p.to(stripOf(d).x, stripOf(d).y);
    p.up();
    expect(["a", "b"].map((id) => scheduleNow(m.engine, id))).toEqual([text(timedOn(d, 420, 480)), text(timedOn(d, 600, 660))]);
  });

  it("a rubber band across the strip selects no hidden item", async () => {
    const d = home() + 2;
    const m = await mountNight([timed("v1", d, 0, 30), timed("h1", d, 180, 60), timed("v2", d, 480, 60)], { selection: true });
    // From the empty day before, across `v1` (00:00–00:30), the strip and `v2` (08:00–09:00).
    const from = slotOn(SHUT, d - 1, 20);
    const p = press(from.x, from.y, { shiftKey: true });
    await p.to(from.x + 10, from.y + 5, { shiftKey: true });
    const to = slotOn(SHUT, d, 500);
    await p.to(to.x, to.y, { shiftKey: true });
    p.up(to.x, to.y, { shiftKey: true });
    await frames(1);
    // `h1` (03:00–04:00) lies under the band's rectangle but is not drawn: it is not selected.
    expect(m.selection!.ids().map((i) => i.replace("*", "")).sort()).toEqual(["v1", "v2"]);
  });
});

describe("gestures across the night: touch and sync (§8 cases 13, 15)", () => {
  let nextId = 40;
  const touch = (x: number, y: number) => {
    const id = nextId++;
    const ev = (type: string, cx: number, cy: number) =>
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        pointerId: id,
        isPrimary: true,
        pointerType: "touch",
        button: type === "pointermove" ? -1 : 0,
        buttons: type === "pointerup" ? 0 : 1,
        clientX: cx,
        clientY: cy,
      });
    (document.elementFromPoint(x, y) ?? document.body).dispatchEvent(ev("pointerdown", x, y));
    let cx = x;
    let cy = y;
    return {
      async to(nx: number, ny: number) {
        cx = nx;
        cy = ny;
        document.body.dispatchEvent(ev("pointermove", nx, ny));
        await frames(2);
      },
      up: () => document.body.dispatchEvent(ev("pointerup", cx, cy)),
    };
  };

  it("a lifted card dragged by a new touch opens the night after the hold counted from that drag, not from the lift", async () => {
    const d = home() + 2;
    const m = await mountNight([timed("t1", d, 600, 60)]);
    const c = center(m.button("t1"));
    const lift = touch(c.x, c.y);
    await wait(350); // the touch hold lifts it
    lift.up();
    await frames(2);
    expect(m.button("t1").closest("[data-task-item]")!.classList.contains("lifted")).toBe(true);
    const g = grabOf(m, "t1");
    const t = touch(g.x, g.y);
    await t.to(g.x, g.y + 10);
    await t.to(stripOf(d).x, stripOf(d).y);
    await wait(NIGHT_HOLD_MS - 150);
    expect(collapsed()).toBe(true);
    await wait(250);
    await frames(2);
    expect(collapsed()).toBe(false);
    const at3 = slotOn(OPEN, d, 180);
    await t.to(at3.x, at3.y + g.dy);
    t.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(d, 180, 240)));
    await frames(2);
    expect(collapsed()).toBe(true);
  });

  it("a synced range change mid-drag commits on the old axis", async () => {
    const d = home() + 2;
    const m = await mountNight([timed("t1", d, 600, 60)]);
    const g = grabOf(m, "t1");
    const p = press(g.x, g.y);
    await p.to(g.x, g.y + 10);
    // Another device hides 00:00–10:00 instead.
    m.engine.settings.set("s1", settings("s1", "u1", { ...NIGHT, nightStartMin: 0, nightEndMin: 600 }));
    await frames(2);
    const at = slotOn(SHUT, d, 480);
    await p.to(at.x, at.y + g.dy);
    expectGhost(SHUT, 480, 540);
    p.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(d, 480, 540)));
    await frames(2);
    // The new range shows once the gesture is over.
    const now = axisOf({ hidden: true, start: 0, end: 600 }, false);
    expect(Math.abs(rect(document.querySelector("[data-night-strip]")!).height - STRIP_PX)).toBeLessThanOrEqual(1);
    expect(Math.abs(rect(body()).height - (yAt(now, 1440, px())))).toBeLessThanOrEqual(1);
  });
});

describe("gestures across the night: a card across a collapsed piece (owner 2026-11-30: only a hold opens the night)", () => {
  // The owner's example: the night 00:00–09:00 collapsed, a card 04:15–11:45 — its top on the strip, its body below it.
  // Dragging it never opens the night (the owner's 2026-11-30 decision, superseding the open at the drag's start): its
  // ghost's strip part is drawn compressed (the accepted trade-off), its duration is always kept.
  const DEEP: Partial<UserSettings> = { nightHidden: true, nightStartMin: 0, nightEndMin: 540 };
  const SHUT9 = axisOf({ hidden: true, start: 0, end: 540 }, false);
  async function mountDeep(tasks: Task[], o: { selection?: boolean } = {}) {
    const m = await mount(tasks, {}, { ...o, night: DEEP });
    m.el.scrollTop = 0;
    await m.untilQuiet();
    stopClock();
    return m;
  }
  /** A point on the card of `id`, `below` px under its top (clear of the grid's top auto-scroll zone). */
  const onCard = (m: Mounted, id: string, below: number) => {
    const r = rect(m.button(id).closest("[data-task-item]")!);
    return { x: r.left + r.width / 2, y: r.top + below };
  };
  const zoneOf = (m: Mounted, id: string, part: "top" | "bottom") => center(m.button(id).closest("[data-task-item]")!.querySelector(`[data-part="${part}"]`)!);

  for (const [dir, start, end] of [
    [1, 315, 765],
    [-1, 195, 645],
  ] as const) {
    it(`its body dragged ${dir > 0 ? "down" : "up"} 60 minutes keeps the night collapsed and commits ${start}–${end}, its duration kept`, async () => {
      const d = home() + 2;
      const m = await mountDeep([timed("t1", d, 255, 450)]);
      // Drawn across the strip: its top inside it, proportionally.
      const item = rect(m.button("t1").closest("[data-task-item]")!);
      expect(Math.abs(item.top - SLOT_START - (rect(body()).top + yAt(SHUT9, 255, px())))).toBeLessThanOrEqual(1);
      const g = onCard(m, "t1", 150);
      const p = press(g.x, g.y);
      await p.to(g.x, g.y + dir * 5); // past the drag's threshold, short of a 15-minute step
      expect(collapsed()).toBe(true);
      expect(m.view.nightOpen).toBe(false);
      await p.to(g.x, g.y + dir * 60 * px());
      expect(collapsed()).toBe(true);
      expectGhost(SHUT9, start, end);
      p.up();
      expect(m.engine.calls).toHaveLength(1);
      expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(d, start, end)));
      await frames(2);
      expect(collapsed()).toBe(true);
      expect(m.view.nightOpen).toBe(false);
    });
  }

  it("its bottom edge resized down 30 minutes: 04:15–12:15, the night collapsed throughout", async () => {
    const d = home() + 2;
    const m = await mountDeep([timed("t1", d, 255, 450)]);
    const b = zoneOf(m, "t1", "bottom");
    const p = press(b.x, b.y);
    await p.to(b.x, b.y + 10);
    expect(collapsed()).toBe(true);
    await p.to(b.x, b.y + 30 * px());
    expectGhost(SHUT9, 255, 735);
    p.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(d, 255, 735)));
    await frames(2);
    expect(collapsed()).toBe(true);
  });

  it("a click on it, without a drag, opens no night", async () => {
    const d = home() + 2;
    const m = await mountDeep([timed("t1", d, 255, 450)]);
    const g = onCard(m, "t1", 150);
    const p = press(g.x, g.y);
    await frames(2);
    p.up();
    await frames(2);
    expect(collapsed()).toBe(true);
    expect(m.view.nightOpen).toBe(false);
    expect(m.engine.calls).toHaveLength(0);
  });

  it("a card wholly outside the night drags as before: the night stays collapsed", async () => {
    const d = home() + 2;
    const m = await mountDeep([timed("t1", d, 600, 60)]);
    const g = onCard(m, "t1", 30);
    const p = press(g.x, g.y);
    await p.to(g.x, g.y + 10);
    await p.to(g.x, g.y + 60 * px());
    expect(collapsed()).toBe(true);
    expectGhost(SHUT9, 660, 720);
    p.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(d, 660, 720)));
    await frames(2);
    expect(collapsed()).toBe(true);
    expect(m.view.nightOpen).toBe(false);
  });

  it("a group with one member across the strip keeps the night collapsed and moves every member by the same minutes", async () => {
    const d = home() + 2;
    const m = await mountDeep([timed("a", d, 255, 450), timed("b", d + 1, 600, 60)], { selection: true });
    m.selection!.selection.selectMany(
      ["a", "b"].map((id) => ({ id, surface: "calendar" as const })),
      { add: false },
    );
    const g = onCard(m, "b", 30);
    const p = press(g.x, g.y);
    await p.to(g.x, g.y + 10);
    expect(collapsed()).toBe(true);
    await p.to(g.x, g.y + 60 * px());
    expect(collapsed()).toBe(true);
    p.up();
    expect(m.engine.calls).toHaveLength(1);
    expect(["a", "b"].map((id) => scheduleNow(m.engine, id))).toEqual([text(timedOn(d, 315, 765)), text(timedOn(d + 1, 660, 720))]);
    await frames(2);
    expect(collapsed()).toBe(true);
  });

  it("touch: a lifted card across the strip dragged by a new touch keeps the night collapsed", async () => {
    const d = home() + 2;
    const m = await mountDeep([timed("t1", d, 255, 450)]);
    const touchAt = (x: number, y: number, id: number) => {
      const ev = (type: string, cx: number, cy: number) =>
        new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: id, isPrimary: true, pointerType: "touch", button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, clientX: cx, clientY: cy });
      (document.elementFromPoint(x, y) ?? document.body).dispatchEvent(ev("pointerdown", x, y));
      let cx = x;
      let cy = y;
      return {
        async to(nx: number, ny: number) {
          cx = nx;
          cy = ny;
          document.body.dispatchEvent(ev("pointermove", nx, ny));
          await frames(2);
        },
        up: () => document.body.dispatchEvent(ev("pointerup", cx, cy)),
      };
    };
    const g = onCard(m, "t1", 150);
    const lift = touchAt(g.x, g.y, 90);
    await wait(350); // the touch hold lifts it
    lift.up();
    await frames(2);
    expect(collapsed()).toBe(true);
    const t = touchAt(g.x, g.y, 91);
    await t.to(g.x, g.y + 10);
    expect(collapsed()).toBe(true);
    await t.to(g.x, g.y + 60 * px());
    expect(collapsed()).toBe(true);
    t.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(d, 315, 765)));
    await frames(2);
    expect(collapsed()).toBe(true);
  });
});

describe("gestures across the night: a cancel or an unchanged drop after a hold returns the view it started from", () => {
  // The night 01:00–07:00 at 1.5 px a minute, the grid scrolled down 30 px: the strip near the grid's top (clear of its
  // edge auto-scroll zone). The hold opens the night anchored at the strip's top; a cancel, or a drop that changes
  // nothing, collapses it around that same minute, so everything is where it was.
  const PX = 1.5;
  async function mountTop(tasks: Task[]) {
    const m = await mount(tasks, { pxPerMin: PX }, { night: NIGHT });
    m.el.scrollTop = 30;
    await m.untilQuiet();
    stopClock();
    return m;
  }
  const itemOf = (m: Mounted, id: string) => rect(m.button(id).closest("[data-task-item]")!);
  const esc = () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  function expectSame(a: DOMRect, b: DOMRect) {
    expect(Math.abs(a.top - b.top)).toBeLessThanOrEqual(1);
    expect(Math.abs(a.bottom - b.bottom)).toBeLessThanOrEqual(1);
  }
  /** Presses the card of `id`, rests on the strip until the night opens. */
  async function holdOpen(m: Mounted, id: string, d: number) {
    const g = grabOf(m, id);
    const p = press(g.x, g.y);
    await p.to(g.x, g.y + 10);
    await p.to(stripOf(d).x, stripOf(d).y);
    await wait(HOLD);
    await frames(2);
    expect(collapsed()).toBe(false);
    return { g, p };
  }

  it("held open, dragged into the night, then Esc: the card is where it was", async () => {
    const d = home() + 2;
    const m = await mountTop([timed("t1", d, 540, 60)]);
    const before = itemOf(m, "t1");
    const { g, p } = await holdOpen(m, "t1", d);
    const at3 = slotOn(OPEN, d, 180);
    await p.to(at3.x, at3.y + g.dy);
    esc();
    p.up();
    await frames(2);
    expect(collapsed()).toBe(true);
    expect(m.view.nightOpen).toBe(false);
    expect(m.engine.calls).toHaveLength(0);
    expectSame(itemOf(m, "t1"), before);
  });

  it("held open, dropped back where it was: nothing written, the card is where it was", async () => {
    const d = home() + 2;
    // 07:30–08:00: still in view once the night above it is open.
    const m = await mountTop([timed("t1", d, 450, 30)]);
    const before = itemOf(m, "t1");
    const { g, p } = await holdOpen(m, "t1", d);
    // Back onto its own place on the open axis (the source stays drawn there, dimmed).
    const own = itemOf(m, "t1");
    await p.to(g.x, own.top + g.dy);
    p.up();
    await frames(2);
    expect(collapsed()).toBe(true);
    expect(m.engine.calls).toHaveLength(0);
    expectSame(itemOf(m, "t1"), before);
  });
});

describe("gestures across the night: only a hold opens it (owner 2026-11-30)", () => {
  afterEach(async () => {
    if (server.browser === "chromium") await cdp().send("Emulation.setEmulatedMedia", { features: [] });
  });
  const holding = () => document.querySelector("[data-night-strip][data-holding]");
  const fill = () => document.querySelector<HTMLElement>("[data-night-strip][data-holding] [data-night-hold-fill]");

  it("a card lifted over the strip into the all-day header never opens the night; it becomes all-day", async () => {
    const d = home() + 2;
    const m = await mountNight([timed("t1", d, 600, 60)]);
    const g = grabOf(m, "t1");
    const p = press(g.x, g.y);
    await p.to(g.x, g.y - 10);
    // Over the strip, then above it (the proposal 00:15–01:15 crosses into it), then the header: no rest anywhere,
    // and passing straight across the strip never flashes its hold highlight either.
    await p.to(stripOf(d).x, stripOf(d).y);
    expect(holding()).toBeNull();
    expect(collapsed()).toBe(true);
    const above = slotOn(SHUT, d, 50);
    await p.to(above.x, above.y);
    expect(collapsed()).toBe(true);
    const box = rect(m.headerBox());
    await p.to(above.x, box.top + box.height / 2);
    expect(ghostEl()!.classList.contains("bar")).toBe(true);
    expect(collapsed()).toBe(true);
    expect(m.view.nightOpen).toBe(false);
    p.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(allDayOn(d, d)));
    await frames(2);
    expect(collapsed()).toBe(true);
    expect(m.view.nightOpen).toBe(false);
  });

  it("a 2 h card at 08:00 moved up through the strip's edge (06:30–08:30) without resting: the night stays collapsed, the ghost crosses it and the drop commits what it shows", async () => {
    const d = home() + 2;
    const m = await mountNight([timed("t1", d, 480, 120)]);
    const g = grabOf(m, "t1");
    const p = press(g.x, g.y);
    await p.to(g.x, g.y - 5);
    // The grab is an hour below the card's top: the pointer at 07:30 proposes 06:30–08:30.
    const at = slotOn(SHUT, d, 450);
    await p.to(g.x, at.y + g.dy - 60 * px());
    expect(collapsed()).toBe(true);
    expect(m.view.nightOpen).toBe(false);
    // Drawn on the collapsed axis: its strip part compressed (the accepted trade-off).
    expectGhost(SHUT, 390, 510);
    p.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(d, 390, 510)));
    await frames(2);
    expect(collapsed()).toBe(true);
    expect(m.view.nightOpen).toBe(false);
  });

  it("dragged up only until it touches the strip (07:00–09:00): the night stays collapsed", async () => {
    const d = home() + 2;
    const m = await mountNight([timed("t1", d, 480, 120)]);
    const g = grabOf(m, "t1");
    const p = press(g.x, g.y);
    await p.to(g.x, g.y - 5);
    const at = slotOn(SHUT, d, 480);
    await p.to(g.x, at.y + g.dy - 60 * px());
    expect(collapsed()).toBe(true);
    expectGhost(SHUT, 420, 540);
    p.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(d, 420, 540)));
    await frames(2);
    expect(collapsed()).toBe(true);
  });

  it("a sidebar task whose proposal crosses the strip (00:30–01:30) leaves the night collapsed; the drop commits it", async () => {
    const d = home() + 2;
    const m = await mountNight([task("s1", { title: "s1", listId: "work", status: TaskStatus.TODO })]);
    const scroller = document.createElement("div");
    scroller.style.cssText = "position:fixed;left:1300px;top:0;width:100px;height:200px;z-index:50;background:#ccc";
    const row = document.createElement("div");
    row.style.cssText = "height:32px";
    scroller.append(row);
    document.body.append(scroller);
    const drag = createDrag<DragItem, DropTarget>({ scroller: () => scroller, zones: m.zones, resolve: () => ({ target: { kind: "none" }, indicator: { kind: "line", beforeRow: 1, depth: 0 } }), drop: () => {} });
    const action = drag.source(row, { item: { kind: "task", id: "s1" }, enabled: true });
    try {
      const from = rect(row);
      const p = press(from.left + 20, from.top + 16);
      await p.to(from.left + 20, from.top + 26);
      const at = slotOn(SHUT, d, 30);
      await p.to(at.x, at.y + 2);
      expect(collapsed()).toBe(true);
      expectGhost(SHUT, 30, 90);
      p.up();
      expect(scheduleNow(m.engine, "s1")).toBe(text(timedOn(d, 30, 90)));
      await frames(2);
      expect(collapsed()).toBe(true);
    } finally {
      action?.destroy?.();
      drag.dispose();
      scroller.remove();
    }
  });

  it("resting on the strip: the hold's fill waits NIGHT_HOLD_DELAY_MS before showing, clears on leaving, and opens only after NIGHT_HOLD_MS", async () => {
    const d = home() + 2;
    const m = await mountNight([timed("t1", d, 600, 60)]);
    const g = grabOf(m, "t1");
    const p = press(g.x, g.y);
    await p.to(g.x, g.y + 10);
    expect(holding()).toBeNull();
    await p.to(stripOf(d).x, stripOf(d).y);
    // Passing straight across the strip never flashes the hold highlight.
    expect(holding()).toBeNull();
    expect(fill()).toBeNull();
    await wait(NIGHT_HOLD_DELAY_MS + 40);
    await frames(2);
    expect(holding()).not.toBeNull();
    expect(fill()).not.toBeNull();
    expect(collapsed()).toBe(true);
    // Off the strip: the fill goes at once, and the rest so far counts for nothing.
    const below = slotOn(SHUT, d, 540);
    await p.to(below.x, below.y + g.dy);
    expect(holding()).toBeNull();
    expect(fill()).toBeNull();
    await p.to(stripOf(d).x, stripOf(d).y);
    expect(fill()).toBeNull();
    await wait(NIGHT_HOLD_DELAY_MS + 40);
    await frames(2);
    expect(fill()).not.toBeNull();
    expect(collapsed()).toBe(true);
    await wait(NIGHT_HOLD_MS - NIGHT_HOLD_DELAY_MS + 100);
    await frames(2);
    expect(collapsed()).toBe(false);
    expect(m.view.nightOpen).toBe(true);
    expect(holding()).toBeNull();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    p.up();
    await frames(2);
    expect(collapsed()).toBe(true);
    expect(m.engine.calls).toHaveLength(0);
  });

  it("the drop clears the hold's fill", async () => {
    const d = home() + 2;
    const m = await mountNight([timed("t1", d, 600, 60)]);
    const g = grabOf(m, "t1");
    const p = press(g.x, g.y);
    await p.to(g.x, g.y + 10);
    await p.to(stripOf(d).x, stripOf(d).y);
    await wait(NIGHT_HOLD_DELAY_MS + 40);
    await frames(2);
    expect(fill()).not.toBeNull();
    p.up();
    await frames(2);
    expect(holding()).toBeNull();
    expect(fill()).toBeNull();
    expect(collapsed()).toBe(true);
    // Nothing opens later either: the hold ended with the drag.
    await wait(HOLD);
    expect(collapsed()).toBe(true);
    expect(m.view.nightOpen).toBe(false);
  });

  it("under reduced motion the strip is marked with no growing fill, and the night still opens after the hold", async ({ skip }) => {
    if (server.browser !== "chromium") skip(); // media emulation through CDP; the stylesheet test is NightStrip's
    await cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    const d = home() + 2;
    const m = await mountNight([timed("t1", d, 600, 60)]);
    const g = grabOf(m, "t1");
    const p = press(g.x, g.y);
    await p.to(g.x, g.y + 10);
    await p.to(stripOf(d).x, stripOf(d).y);
    await wait(NIGHT_HOLD_DELAY_MS + 40);
    await frames(2);
    expect(holding()).not.toBeNull();
    expect(fill()!.getAnimations()).toHaveLength(0);
    await wait(HOLD);
    await frames(2);
    expect(collapsed()).toBe(false);
    expect(m.view.nightOpen).toBe(true);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    p.up();
  });
});
