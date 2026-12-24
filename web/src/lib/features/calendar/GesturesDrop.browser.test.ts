import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import "../../ui/tokens.css";
import { RepeatMode, ScheduleKind, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { atWallTime, dateOfEpochDay, timestampOf } from "../../core/time";
import { loadDuplicate } from "../../commands";
import type { DragItem, DropTarget } from "../../model/drop";
import { scheduleOf, type Schedule } from "../../model/schedule";
import type { Task } from "../../sync";
import { createDrag } from "../../widgets";
import { colWOf, isoOf, timed, today, ZONE } from "../../../../test/calendar-harness";
import type { FakeEngine } from "../../../../test/commands-fixtures";
import { task } from "../../../../test/sync-fixtures";
import { allDay, allDayOn, at, center, frames, ghostEl, ghostSlot, home, mount, pointer, press, rect, scheduleNow, text, timedOn, useGestureHooks } from "../../../../test/gestures-harness";

// The calendar's gesture controller (M3b spec §5.2, Task 5) on the real calendar over real commands: the drop zone (the sidebar's drag), occurrences, off the calendar.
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

describe("calendar gestures: the drop zone (the sidebar's drag)", () => {
  /**
   * A stand-in for the sidebar: a small fixed scroller with one source row, over the calendar's top
   * right corner, whose `createDrag` takes the calendar's registered zone. Its `resolve` always
   * answers a row line (so "the row indicator returns" is `indicator.kind`) and `target` (a `none`
   * one by default); `ys` records the content y of every `resolve`. With `copies`, ⌥ makes its mouse drag a copy (as the sidebar's).
   */
  function sidebarDrag(m: Awaited<ReturnType<typeof mount>>, target: DropTarget = { kind: "none" }, copies = false) {
    const scroller = document.createElement("div");
    scroller.style.cssText = "position:fixed;left:1300px;top:0;width:100px;height:200px;z-index:50;background:#ccc";
    const row = document.createElement("div");
    row.style.cssText = "height:32px";
    scroller.append(row);
    document.body.append(scroller);
    const dropped: unknown[] = [];
    const ys: number[] = [];
    const drag = createDrag<DragItem, DropTarget>({
      scroller: () => scroller,
      zones: m.zones,
      resolve: (_, y) => {
        ys.push(y);
        return { target, indicator: { kind: "line", beforeRow: 1, depth: 0 } };
      },
      drop: (item, target) => dropped.push([item, target]),
      copies: () => copies,
    });
    const action = drag.source(row, { item: { kind: "task", id: "s1" }, enabled: true });
    const grab = (item: DragItem) => action?.update?.({ item, enabled: true });
    const from = rect(row);
    const remove = () => {
      action?.destroy?.();
      drag.dispose();
      scroller.remove();
    };
    cleanups.push(remove);
    return { drag, dropped, ys, grab, start: { x: from.left + 20, y: from.top + 16 }, row, scroller };
  }
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    for (const fn of cleanups.splice(0)) fn();
  });

  const slotOf = (day: number, minute: number) => {
    const r = rect(document.querySelector(`.ribbon .day[data-date="${isoOf(day)}"]`)!);
    return { x: r.left + r.width / 2, y: r.top + minute };
  };
  const headerOf = (day: number) => {
    const col = rect(document.querySelector(`.ribbon .date-cell[data-date="${isoOf(day)}"]`)!);
    const box = rect(document.querySelector("[data-header-box]")!);
    return { x: col.left + col.width / 2, y: box.top + 12 }; // the free lane of an empty header
  };
  const unscheduled = (id: string, over: Partial<Task> = {}) => task(id, { title: id, listId: "work", status: TaskStatus.TODO, ...over });

  it("a task dropped on the all-day lanes scrolled to their last lane is all-day on the day under the pointer", async () => {
    const h = home();
    const m = await mount([unscheduled("s1"), allDay("a1", h, h + 4), allDay("a2", h, h + 4), allDay("a3", h, h + 4), allDay("a4", h, h + 4)]);
    const lanes = m.headerBox();
    lanes.scrollTop = 1000;
    await expect.poll(() => lanes.scrollTop).toBe(56);
    const s = sidebarDrag(m);
    const p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    // Over the bottom lane (a4's, scrolled into view) on day h + 2.
    const col = rect(document.querySelector(`.ribbon .date-cell[data-date="${isoOf(h + 2)}"]`)!);
    const box = rect(lanes);
    await p.to(col.left + col.width / 2, box.bottom - 10);
    expect(at(col.left + col.width / 2, box.bottom - 10).closest("[data-key]")?.getAttribute("data-key")).toBe("a4");
    expect(ghostEl()!.classList.contains("bar")).toBe(true);
    p.up();
    expect(m.engine.calls).toHaveLength(1);
    expect(scheduleNow(m.engine, "s1")).toBe(text(allDayOn(h + 2, h + 2)));
    expect(lanes.scrollTop).toBe(56);
  });

  it("a task dropped on the grid at 10:10 is one task.setSchedule 10:00 to 11:00; the sidebar's own ghost and indicator are gone meanwhile; one undo restores it", async () => {
    const h = home();
    const m = await mount([unscheduled("s1")]);
    const s = sidebarDrag(m);
    const p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    expect(s.drag.active).toEqual({ kind: "task", id: "s1" });
    expect(s.drag.overZone).toBe(false);
    expect(s.drag.indicator.kind).toBe("line"); // over its own scroller
    const at = slotOf(h + 2, 610);
    await p.to(at.x, at.y);
    expect(s.drag.overZone).toBe(true);
    expect(s.drag.indicator.kind).toBe("none");
    expect(ghostEl()).not.toBeNull();
    expect(ghostEl()!.textContent).toContain("10:00");
    expect(ghostEl()!.textContent).toContain("11:00");
    expect(ghostEl()!.classList.contains("blocked")).toBe(false);
    expect(m.engine.calls).toHaveLength(0);
    p.up();
    expect(m.engine.calls).toHaveLength(1);
    expect(scheduleNow(m.engine, "s1")).toBe(text(timedOn(h + 2, 600, 660)));
    expect(s.dropped).toEqual([]); // the sidebar's own drop did not run
    expect(s.drag.overZone).toBe(false);
    await frames(1);
    expect(ghostEl()).toBeNull();
    m.commands.undo();
    expect(m.engine.tasks.get("s1")!.scheduleKind).not.toBe(ScheduleKind.TIMED);
  });

  it("a quick release over the calendar drops where the button went up, not at the last frame's point", async () => {
    const h = home();
    const m = await mount([unscheduled("s1")]);
    const s = sidebarDrag(m);
    const p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    await p.to(slotOf(h + 2, 610).x, slotOf(h + 2, 610).y);
    const there = slotOf(h + 3, 730);
    p.up(there.x, there.y);
    expect(scheduleNow(m.engine, "s1")).toBe(text(timedOn(h + 3, 720, 780)));
  });

  it("a task dropped on the header becomes all-day on that day", async () => {
    const h = home();
    const m = await mount([unscheduled("s1")]);
    const s = sidebarDrag(m);
    const p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    const at = headerOf(h + 3);
    await p.to(at.x, at.y);
    expect(ghostEl()!.classList.contains("bar")).toBe(true);
    p.up();
    expect(m.engine.calls).toHaveLength(1);
    expect(scheduleNow(m.engine, "s1")).toBe(text(allDayOn(h + 3, h + 3)));
  });

  it("a task dropped on the header between two bars lands there (header order, ADR 0021)", async () => {
    const h = home();
    const m = await mount([unscheduled("s1"), allDay("a", h + 3, h + 3), allDay("b", h + 3, h + 3)], { headerLanes: 4 });
    const rb = rect(m.button("b"));
    const s = sidebarDrag(m);
    const p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    await p.to(rb.left + m.colW / 2, rb.top + 2);
    expect(m.button("b").closest<HTMLElement>("[data-task-item]")!.style.translate).toBe("0px 28px");
    p.up();
    await frames(2);
    expect(m.engine.calls).toHaveLength(1);
    expect(scheduleNow(m.engine, "s1")).toBe(text(allDayOn(h + 3, h + 3)));
    const tops = ["a", "s1", "b"].map((id) => rect(m.button(id)).top);
    expect([...tops].sort((x, y) => x - y)).toEqual(tops);
  });

  it("a backlog task dropped on the grid becomes scheduled and leaves the backlog", async () => {
    const h = home();
    const m = await mount([unscheduled("s1", { status: TaskStatus.BACKLOG })]);
    const s = sidebarDrag(m);
    const p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    const at = slotOf(h + 1, 540);
    await p.to(at.x, at.y);
    p.up();
    expect(scheduleNow(m.engine, "s1")).toBe(text(timedOn(h + 1, 540, 600)));
    expect(m.engine.tasks.get("s1")!.status).toBe(TaskStatus.TODO);
    m.commands.undo();
    expect(m.engine.tasks.get("s1")!.status).toBe(TaskStatus.BACKLOG);
  });

  it("moving back over the sidebar leaves the zone: the ghost goes, the row indicator returns, and a drop there is the sidebar's own", async () => {
    const h = home();
    const m = await mount([unscheduled("s1")]);
    const s = sidebarDrag(m);
    const p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    const at = slotOf(h + 1, 600);
    await p.to(at.x, at.y);
    expect(ghostEl()).not.toBeNull();
    // Held while over the zone: a zoom waits.
    m.view.setPxPerMin(2);
    await frames(2);
    expect(m.px()).toBe("1");
    await p.to(s.start.x, s.start.y + 20);
    expect(s.drag.overZone).toBe(false);
    expect(s.drag.indicator.kind).toBe("line");
    expect(ghostEl()).toBeNull();
    await expect.poll(m.px).toBe("2"); // the hold ended with the zone
    p.up();
    expect(m.engine.calls).toHaveLength(0);
  });

  it("a list dragged over the calendar is not accepted: no ghost, no zone, nothing dropped", async () => {
    const h = home();
    const m = await mount([unscheduled("s1")]);
    const s = sidebarDrag(m);
    s.grab({ kind: "list", id: "work" });
    const p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    expect(s.drag.active).toEqual({ kind: "list", id: "work" });
    const at = slotOf(h + 2, 610);
    await p.to(at.x, at.y);
    expect(s.drag.overZone).toBe(false);
    expect(ghostEl()).toBeNull();
    p.up();
    expect(m.engine.calls).toHaveLength(0);
  });

  it("a task in the trash is not accepted either", async () => {
    const h = home();
    const m = await mount([unscheduled("s1", { deletedAt: timestampOf(atWallTime(dateOfEpochDay(h), 0, ZONE)) })]);
    const s = sidebarDrag(m);
    const p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    const at = slotOf(h + 2, 610);
    await p.to(at.x, at.y);
    expect(s.drag.overZone).toBe(false);
    expect(ghostEl()).toBeNull();
    p.up();
    expect(m.engine.calls).toHaveLength(0);
  });

  it("a note dragged from the sidebar finds no drop zone over the calendar: no ghost, nothing written (notes spec §5.2)", async () => {
    const h = home();
    const m = await mount([unscheduled("n1", { status: TaskStatus.NOTE })]);
    const s = sidebarDrag(m);
    s.grab({ kind: "task", id: "n1" });
    const p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    const over = slotOf(h + 2, 610);
    await p.to(over.x, over.y);
    expect(s.drag.overZone).toBe(false);
    expect(ghostEl()).toBeNull();
    // the header is no zone for it either
    const head = headerOf(h + 2);
    await p.to(head.x, head.y);
    expect(s.drag.overZone).toBe(false);
    p.up();
    expect(m.engine.calls).toHaveLength(0);
    expect(m.engine.tasks.get("n1")!.status).toBe(TaskStatus.NOTE);
  });

  it("a set of a note alone is no drop either, and a set of a task and a note schedules only the task (one task.setSchedule, the note untouched)", async () => {
    const h = home();
    const m = await mount([unscheduled("s1"), unscheduled("n1", { status: TaskStatus.NOTE }), unscheduled("n2", { status: TaskStatus.NOTE })]);
    const run = vi.spyOn(m.commands, "run");
    const s = sidebarDrag(m);
    s.grab({ kind: "task", id: "n1", group: [{ id: "n1" }, { id: "n2" }] });
    let p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    const at = slotOf(h + 2, 610);
    await p.to(at.x, at.y);
    expect(s.drag.overZone).toBe(false);
    expect(ghostEl()).toBeNull();
    p.up();
    expect(m.engine.calls).toHaveLength(0);
    await frames(1);

    s.grab({ kind: "task", id: "s1", group: [{ id: "s1" }, { id: "n1" }] });
    p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    await p.to(at.x, at.y);
    expect(s.drag.overZone).toBe(true);
    expect(ghostEl()!.querySelector("[data-ghost-count]")).toBeNull(); // one live member: no badge
    p.up();
    const calls = run.mock.calls.filter(([c]) => c === "task.setSchedule").map(([, a]) => a) as { items: { id: string }[] }[];
    expect(calls).toHaveLength(1);
    expect(calls[0]!.items.map((i) => i.id)).toEqual(["s1"]);
    expect(m.engine.calls).toHaveLength(1);
    expect(scheduleNow(m.engine, "s1")).toBe(text(timedOn(h + 2, 600, 660)));
    expect(scheduleOf(m.engine.tasks.get("n1")!).kind).toBe("none");
    expect(m.engine.tasks.get("n1")!.status).toBe(TaskStatus.NOTE);
  });

  it("a drop that would change nothing shows the ghost as not allowed and does nothing", async () => {
    const h = home();
    const m = await mount([timed("s1", h + 2, 600, 60)]);
    const s = sidebarDrag(m);
    s.grab({ kind: "task", id: "s1" });
    const p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    const at = slotOf(h + 2, 610); // 10:10 floors to 10:00, the task's own place
    await p.to(at.x, at.y);
    expect(s.drag.overZone).toBe(true);
    expect(ghostEl()!.classList.contains("blocked")).toBe(true);
    p.up();
    expect(m.engine.calls).toHaveLength(0);
    expect(s.dropped).toEqual([]);
  });

  it("Esc over the zone changes nothing, removes the ghost and the release after it clicks nothing", async () => {
    const h = home();
    const m = await mount([unscheduled("s1")]);
    const s = sidebarDrag(m);
    const p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    const at = slotOf(h + 2, 610);
    await p.to(at.x, at.y);
    expect(ghostEl()).not.toBeNull();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await frames(1);
    expect(ghostEl()).toBeNull();
    expect(s.drag.active).toBeUndefined();
    expect(s.drag.overZone).toBe(false);
    p.up();
    expect(m.engine.calls).toHaveLength(0);
    expect(s.dropped).toEqual([]);
  });

  it("near the grid's bottom edge the zone auto-scrolls the ribbon and the ghost follows", async () => {
    const h = home();
    const m = await mount([unscheduled("s1")]);
    const s = sidebarDrag(m);
    const p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    const box = rect(m.el);
    const col = slotOf(h + 2, 600);
    const top = m.el.scrollTop;
    await p.to(col.x, box.bottom - 10);
    await frames(6);
    expect(m.el.scrollTop).toBeGreaterThan(top);
    p.up();
    expect(m.engine.calls).toHaveLength(1);
  });

  it("crossing the calendar's side strip on the way in moves no day: at a walk of 5 px every two frames, and the drop lands under the pointer", async () => {
    const h = home();
    const m = await mount([unscheduled("s1")]);
    const s = sidebarDrag(m);
    const p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    const right = rect(m.el).left + m.el.clientLeft + m.el.clientWidth;
    const left = m.el.scrollLeft;
    const to = slotOf(h + 3, 600);
    for (let x = right - 1; x > right - 60; x -= 5) {
      await p.to(x, to.y);
      await frames(2);
    }
    expect(m.el.scrollLeft).toBe(left);
    await p.to(to.x, to.y);
    await frames(4);
    expect(m.el.scrollLeft).toBe(left);
    p.up();
    expect(scheduleNow(m.engine, "s1")).toBe(text(timedOn(h + 3, 600, 660)));
  });

  it("resting in the calendar's side strip scrolls the days; out of the strip they glide onto a day's edge while the task is still held", async () => {
    const h = home();
    const m = await mount([unscheduled("s1")]);
    const s = sidebarDrag(m);
    const p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    const right = rect(m.el).left + m.el.clientLeft + m.el.clientWidth;
    const left = m.el.scrollLeft;
    const y = slotOf(h + 3, 600).y;
    await p.to(right - 10, y);
    await expect.poll(() => m.el.scrollLeft, { timeout: 3000, interval: 16 }).toBeGreaterThan(left + 0.1 * m.colW);
    await p.to(right - 3 * m.colW, y);
    const off = () => Math.abs(m.el.scrollLeft - Math.round(m.el.scrollLeft / m.colW) * m.colW);
    await expect.poll(off, { timeout: 3000, interval: 16 }).toBeLessThanOrEqual(1);
    await frames(10);
    expect(off()).toBeLessThanOrEqual(1);
    expect(ghostEl()).not.toBeNull(); // still held
    const at = ghostSlot();
    p.up();
    expect(scheduleNow(m.engine, "s1")).toBe(text(timedOn(at.day, at.start, at.end)));
  });

  it("a lost capture over the calendar is not a cancel: frozen at the grid's bottom edge (nothing scrolls, the ghost stays), a move with no button drops where the ghost was", async () => {
    const h = home();
    const m = await mount([unscheduled("s1")]);
    const s = sidebarDrag(m);
    const p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    const box = rect(m.el);
    const col = slotOf(h + 2, 600);
    await p.to(col.x, box.bottom - 10);
    s.scroller.dispatchEvent(pointer("lostpointercapture", col.x, box.bottom - 10));
    const top = m.el.scrollTop;
    const where = ghostSlot();
    await frames(6);
    expect(m.el.scrollTop).toBe(top);
    expect(ghostEl()).not.toBeNull();
    expect(s.drag.active).toEqual({ kind: "task", id: "s1" });
    expect(m.engine.calls).toHaveLength(0);
    document.body.dispatchEvent(pointer("pointermove", col.x, box.bottom - 10, { buttons: 0 }));
    expect(scheduleNow(m.engine, "s1")).toBe(text(timedOn(where.day, where.start, where.end)));
    expect(s.drag.active).toBeUndefined();
    await frames(1);
    expect(ghostEl()).toBeNull();
  });

  it("a lost capture in the sidebar: a move with the button down goes on; a press anywhere then drops at the last point, in the sidebar", async () => {
    const m = await mount([unscheduled("s1")]);
    const s = sidebarDrag(m, { kind: "task-priority", priority: 1 });
    const p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    s.scroller.dispatchEvent(pointer("lostpointercapture", s.start.x, s.start.y + 10));
    await p.to(s.start.x, s.start.y + 40); // the button still down: re-captured, the drag goes on
    expect(s.drag.active).toEqual({ kind: "task", id: "s1" });
    s.scroller.dispatchEvent(pointer("lostpointercapture", s.start.x, s.start.y + 40));
    await frames(2);
    expect(s.dropped).toEqual([]);
    const toolbar = center(document.querySelector(".calendar .toolbar")!);
    at(toolbar.x, toolbar.y).dispatchEvent(pointer("pointerdown", toolbar.x, toolbar.y, { pointerId: 2, pointerType: "pen" }));
    expect(s.dropped).toEqual([[{ kind: "task", id: "s1" }, { kind: "task-priority", priority: 1 }]]);
    expect(s.ys.at(-1)).toBe(s.start.y + 40 - rect(s.scroller).top);
    expect(s.drag.active).toBeUndefined();
    document.body.dispatchEvent(pointer("pointerup", toolbar.x, toolbar.y, { pointerId: 2, pointerType: "pen" }));
  });

  it("Esc after a lost capture cancels without swallowing the next click; a touch's lost capture cancels", async () => {
    const m = await mount([unscheduled("s1")]);
    const s = sidebarDrag(m, { kind: "task-priority", priority: 1 });
    const p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    s.scroller.dispatchEvent(pointer("lostpointercapture", s.start.x, s.start.y + 10));
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(s.drag.active).toBeUndefined();
    await frames(1);
    const probe = document.createElement("button");
    document.body.append(probe);
    let clicks = 0;
    probe.addEventListener("click", () => clicks++);
    try {
      document.body.dispatchEvent(pointer("pointerdown", 5, 5));
      document.body.dispatchEvent(pointer("pointerup", 5, 5));
      probe.click(); // the click of that press, in the same task as its release
      expect(clicks).toBe(1);
    } finally {
      probe.remove();
    }

    const finger = { pointerId: 9, pointerType: "touch" };
    s.row.dispatchEvent(pointer("pointerdown", s.start.x, s.start.y, finger));
    await new Promise((r) => setTimeout(r, 350)); // the touch hold
    expect(s.drag.active).toEqual({ kind: "task", id: "s1" });
    s.scroller.dispatchEvent(pointer("lostpointercapture", s.start.x, s.start.y, finger));
    expect(s.drag.active).toBeUndefined();
    document.body.dispatchEvent(pointer("pointerup", s.start.x, s.start.y, finger));
    expect(s.dropped).toEqual([]);
  });

  it("a window blur cancels a sidebar drag over the calendar: the zone's ghost and hold go, nothing is dropped", async () => {
    const h = home();
    const m = await mount([unscheduled("s1")]);
    const s = sidebarDrag(m);
    const p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    const at = slotOf(h + 2, 610);
    await p.to(at.x, at.y);
    expect(ghostEl()).not.toBeNull();
    m.view.setPxPerMin(2); // held: the zoom waits for the release
    await frames(2);
    expect(m.px()).toBe("1");
    window.dispatchEvent(new FocusEvent("blur"));
    expect(s.drag.active).toBeUndefined();
    expect(s.drag.overZone).toBe(false);
    await frames(1);
    expect(ghostEl()).toBeNull();
    await expect.poll(m.px).toBe("2");
    p.up();
    expect(m.engine.calls).toHaveLength(0);
    expect(s.dropped).toEqual([]);
  });

  it("starting a sidebar drag with a titled draft open creates the draft first (the draft's outside-press rule)", async () => {
    const h = home();
    const m = await mount([unscheduled("s1")]);
    const from = slotOf(h + 1, 601);
    const dp = press(from.x, from.y);
    await dp.to(from.x + 2, from.y + 20);
    await dp.to(from.x, slotOf(h + 1, 689).y);
    dp.up();
    await expect.poll(() => document.querySelector(".ribbon .draft input")).not.toBeNull();
    await userEvent.keyboard("Call");
    const s = sidebarDrag(m);
    const p = press(s.start.x, s.start.y);
    await p.to(s.start.x, s.start.y + 10);
    expect(document.querySelector(".ribbon .draft")).toBeNull();
    expect(m.engine.calls).toHaveLength(1); // the create; the sidebar's drag has not dropped anything
    const at = slotOf(h + 2, 610);
    await p.to(at.x, at.y);
    p.up();
    expect(m.engine.calls).toHaveLength(2);
  });

  // Duplicate tasks spec §6.4: ⌥ held over the zone (the drag passes `copy` to `over` and `drop`) copies instead of scheduling.
  describe("⌥ copies (duplicate tasks spec §6.4)", () => {
    beforeAll(async () => {
      await loadDuplicate();
    });
    const ALT = { altKey: true };
    const set = (...ids: string[]): DragItem => ({ kind: "task", id: ids[0]!, group: ids.map((id) => ({ id })) });
    const runsOf = (run: { mock: { calls: unknown[][] } }, id: string) => run.mock.calls.filter(([c]) => c === id).map(([, a]) => a);
    const copies = (m: { engine: FakeEngine }, of: string[]) => [...m.engine.tasks.values()].filter((t) => !of.includes(t.id));
    const badge = () => ghostEl()?.querySelector("[data-ghost-count]")?.textContent ?? null;
    const copying = (m: { el: HTMLElement }) => m.el.closest(".ribbon-box")!.classList.contains("copying");
    /** The week's Wednesday (the week starts on the locale's day). */
    const wednesday = (h: number) => h + ((10 - dateOfEpochDay(h).dayOfWeek) % 7);

    it("a sidebar task dropped with ⌥ on Wednesday 10:00 is copied there; the original stays unscheduled in its list", async () => {
      const wed = wednesday(home());
      const m = await mount([unscheduled("s1")]);
      const run = vi.spyOn(m.commands, "run");
      const s = sidebarDrag(m, { kind: "none" }, true);
      const p = press(s.start.x, s.start.y, ALT);
      await p.to(s.start.x, s.start.y + 10, ALT);
      expect(s.drag.copy).toBe(true);
      const at = slotOf(wed, 610);
      await p.to(at.x, at.y, ALT);
      expect(ghostSlot()).toEqual({ day: wed, start: 600, end: 660 });
      expect(badge()).toBeNull();
      expect(copying(m)).toBe(true);
      p.up(at.x, at.y, ALT);
      expect(runsOf(run, "task.setSchedule")).toEqual([]);
      const calls = runsOf(run, "task.duplicate") as { items: { id: string; schedule: Schedule }[]; to: unknown }[];
      expect(calls).toEqual([{ items: [expect.objectContaining({ id: "s1" })], to: { kind: "calendar" } }]);
      expect(text(calls[0]!.items[0]!.schedule)).toBe(text(timedOn(wed, 600, 660)));
      await expect.poll(() => copies(m, ["s1"]).length).toBe(1);
      expect(m.engine.calls).toHaveLength(1);
      expect(text(scheduleOf(copies(m, ["s1"])[0]!))).toBe(text(timedOn(wed, 600, 660)));
      const original = m.engine.tasks.get("s1")!;
      expect([scheduleOf(original).kind, original.listId, original.status]).toEqual(["none", "work", TaskStatus.TODO]);
      expect(copying(m)).toBe(false);
      m.commands.undo();
      expect(m.engine.tasks.size).toBe(1);
    });

    it("a set dropped with ⌥ on the header copies each member as all-day that day", async () => {
      const h = home();
      // s3 is already all-day that day: a copy is made of it too (a move would leave it out).
      const m = await mount([unscheduled("s1"), unscheduled("s2"), allDay("s3", h + 2, h + 2)]);
      const run = vi.spyOn(m.commands, "run");
      const s = sidebarDrag(m, { kind: "none" }, true);
      s.grab(set("s1", "s2", "s3"));
      const p = press(s.start.x, s.start.y, ALT);
      await p.to(s.start.x, s.start.y + 10, ALT);
      const at = headerOf(h + 2);
      await p.to(at.x, at.y, ALT);
      expect(badge()).toBe("3");
      p.up(at.x, at.y, ALT);
      expect(runsOf(run, "task.setSchedule")).toEqual([]);
      expect(runsOf(run, "task.headerMove")).toEqual([]);
      const calls = runsOf(run, "task.duplicate") as { items: { id: string; schedule: Schedule }[]; to: unknown; skipped?: number }[];
      expect(calls).toEqual([{ items: expect.any(Array), to: { kind: "calendar" }, skipped: 0, session: expect.any(String) }]); // `session`: the move's arguments reused, ignored
      expect(calls[0]!.items.map((i) => [i.id, text(i.schedule)])).toEqual(["s1", "s2", "s3"].map((id) => [id, text(allDayOn(h + 2, h + 2))]));
      await expect.poll(() => copies(m, ["s1", "s2", "s3"]).length).toBe(3);
      expect(m.engine.calls).toHaveLength(1);
      for (const c of copies(m, ["s1", "s2", "s3"])) expect(text(scheduleOf(c))).toBe(text(allDayOn(h + 2, h + 2)));
      expect(["s1", "s2"].map((id) => scheduleOf(m.engine.tasks.get(id)!).kind)).toEqual(["none", "none"]);
      expect(scheduleNow(m.engine, "s3")).toBe(text(allDayOn(h + 2, h + 2)));
      m.commands.undo(); // one step for the whole set
      expect(m.engine.tasks.size).toBe(3);
    });

    it("a backlog task copied onto a slot: the copy is to-do, the original stays in the backlog", async () => {
      const h = home();
      const m = await mount([unscheduled("s1", { status: TaskStatus.BACKLOG })]);
      const s = sidebarDrag(m, { kind: "none" }, true);
      const p = press(s.start.x, s.start.y, ALT);
      await p.to(s.start.x, s.start.y + 10, ALT);
      const at = slotOf(h + 1, 540);
      await p.to(at.x, at.y, ALT);
      p.up(at.x, at.y, ALT);
      await expect.poll(() => copies(m, ["s1"]).length).toBe(1);
      const copy = copies(m, ["s1"])[0]!;
      expect([text(scheduleOf(copy)), copy.status]).toEqual([text(timedOn(h + 1, 540, 600)), TaskStatus.TODO]);
      const original = m.engine.tasks.get("s1")!;
      expect([scheduleOf(original).kind, original.status]).toEqual(["none", TaskStatus.BACKLOG]);
    });

    it("releasing ⌥ over the calendar makes the drop a move again", async () => {
      const h = home();
      const m = await mount([unscheduled("s1")]);
      const run = vi.spyOn(m.commands, "run");
      const s = sidebarDrag(m, { kind: "none" }, true);
      const p = press(s.start.x, s.start.y, ALT);
      await p.to(s.start.x, s.start.y + 10, ALT);
      const at = slotOf(h + 1, 600);
      await p.to(at.x, at.y, ALT);
      expect(badge()).toBeNull();
      document.body.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt", bubbles: true, cancelable: true }));
      await frames(2);
      expect([badge(), copying(m)]).toEqual([null, false]);
      p.up(at.x, at.y);
      expect(runsOf(run, "task.duplicate")).toEqual([]);
      expect(scheduleNow(m.engine, "s1")).toBe(text(timedOn(h + 1, 600, 660)));
      expect(m.engine.tasks.size).toBe(1);
    });
  });

  // Multi-selection spec §7, D8, pre-flight F5: a set dragged from the sidebar is scheduled at the drop slot, one step.
  describe("a selected set (multi-selection §7)", () => {
    const set = (...ids: string[]): DragItem => ({ kind: "task", id: ids[0]!, group: ids.map((id) => ({ id })) });
    const unscheduledSet = () => [unscheduled("s1"), unscheduled("s2"), unscheduled("s3")];

    it("dropped on 10:00 Wednesday schedules all three at 10:00 with their default durations in one task.setSchedule {items}; they pack side by side; one undo restores all", async () => {
      const h = home();
      const m = await mount(unscheduledSet());
      const run = vi.spyOn(m.commands, "run");
      const s = sidebarDrag(m);
      s.grab(set("s1", "s2", "s3"));
      const p = press(s.start.x, s.start.y);
      await p.to(s.start.x, s.start.y + 10);
      const at = slotOf(h + 3, 600);
      await p.to(at.x, at.y);
      expect(m.engine.calls).toHaveLength(0);
      p.up();
      expect(m.engine.calls).toHaveLength(1);
      const calls = run.mock.calls.filter(([id]) => id === "task.setSchedule").map(([, a]) => a as { items: { id: string }[]; session: string; skipped?: number });
      expect(calls).toHaveLength(1);
      expect(calls[0]!.items.map((i) => i.id)).toEqual(["s1", "s2", "s3"]);
      for (const id of ["s1", "s2", "s3"]) expect(scheduleNow(m.engine, id)).toBe(text(timedOn(h + 3, 600, 660)));
      // Side by side: three cards on one day column, none over another.
      await frames(2);
      const lefts = ["s1", "s2", "s3"].map((id) => rect(m.button(id).closest(".card")!).left);
      expect(new Set(lefts.map(Math.round)).size).toBe(3);
      m.commands.undo();
      for (const id of ["s1", "s2", "s3"]) expect(m.engine.tasks.get(id)!.scheduleKind).not.toBe(ScheduleKind.TIMED);
    });

    it("after the way in scrolled the ribbon (the grid's top edge zone), the set lands at the slot under the pointer, floored as a lone drop: 10:10 → 10:00 (D8)", async () => {
      const h = home();
      const m = await mount(unscheduledSet());
      const s = sidebarDrag(m);
      s.grab(set("s1", "s2", "s3"));
      const p = press(s.start.x, s.start.y);
      await p.to(s.start.x, s.start.y + 10);
      const top = m.el.scrollTop;
      // Through the top edge zone (just below the header): the zone scrolls the ribbon up while the pointer is there.
      await p.to(slotOf(h + 3, 0).x, rect(m.headerBox()).bottom + 8);
      await frames(4);
      expect(m.el.scrollTop).toBeLessThan(top);
      // The slot measured where the grid is now: 10:10 floors to 10:00, as a lone drop there would.
      const at = slotOf(h + 3, 610);
      await p.to(at.x, at.y);
      expect(ghostSlot()).toEqual({ day: h + 3, start: 600, end: 660 });
      p.up();
      for (const id of ["s1", "s2", "s3"]) expect(scheduleNow(m.engine, id)).toBe(text(timedOn(h + 3, 600, 660)));
    });

    it("dropped on the header makes all three all-day on that day, one step (no header place)", async () => {
      const h = home();
      const m = await mount(unscheduledSet());
      const run = vi.spyOn(m.commands, "run");
      const s = sidebarDrag(m);
      s.grab(set("s1", "s2", "s3"));
      const p = press(s.start.x, s.start.y);
      await p.to(s.start.x, s.start.y + 10);
      const at = headerOf(h + 2);
      await p.to(at.x, at.y);
      p.up();
      expect(m.engine.calls).toHaveLength(1);
      expect(run.mock.calls.filter(([id]) => id === "task.headerMove")).toEqual([]);
      for (const id of ["s1", "s2", "s3"]) expect(scheduleNow(m.engine, id)).toBe(text(allDayOn(h + 2, h + 2)));
      m.commands.undo();
      for (const id of ["s1", "s2", "s3"]) expect(m.engine.tasks.get(id)!.scheduleKind).not.toBe(ScheduleKind.ALL_DAY);
    });

    it("the zone ghost shows the badge 3 for a set and none for a single task", async () => {
      const h = home();
      const m = await mount(unscheduledSet());
      const s = sidebarDrag(m);
      s.grab(set("s1", "s2", "s3"));
      const p = press(s.start.x, s.start.y);
      await p.to(s.start.x, s.start.y + 10);
      const at = slotOf(h + 2, 610);
      await p.to(at.x, at.y);
      expect(ghostEl()!.querySelector("[data-ghost-count]")?.textContent).toBe("3");
      p.up();
      await frames(1);
      s.grab({ kind: "task", id: "s1" });
      const q = press(s.start.x, s.start.y);
      await q.to(s.start.x, s.start.y + 10);
      await q.to(at.x, at.y);
      expect(ghostEl()).not.toBeNull();
      expect(ghostEl()!.querySelector("[data-ghost-count]")).toBeNull();
      await q.to(at.x, at.y + 30);
      q.up();
    });

    it("a member already at the slot is left out and counted by skipped; a trashed one is no member", async () => {
      const h = home();
      const m = await mount([unscheduled("s1"), timed("s2", h + 3, 600, 60), unscheduled("s3", { deletedAt: timestampOf(atWallTime(dateOfEpochDay(h), 0, ZONE)) })]);
      const run = vi.spyOn(m.commands, "run");
      const s = sidebarDrag(m);
      s.grab(set("s1", "s2", "s3"));
      const p = press(s.start.x, s.start.y);
      await p.to(s.start.x, s.start.y + 10);
      const at = slotOf(h + 3, 600);
      await p.to(at.x, at.y);
      p.up();
      const calls = run.mock.calls.filter(([id]) => id === "task.setSchedule").map(([, a]) => a as { items: { id: string }[]; skipped?: number });
      expect(calls).toHaveLength(1);
      expect(calls[0]!.items.map((i) => i.id)).toEqual(["s1"]);
      expect(calls[0]!.skipped).toBe(1);
      expect(scheduleNow(m.engine, "s1")).toBe(text(timedOn(h + 3, 600, 660)));
    });

    it("with the grabbed member already at the slot and another not, the ghost is allowed and the drop schedules the other; with all already there it is blocked and the drop runs nothing", async () => {
      const h = home();
      const m = await mount([allDay("s1", h + 2, h + 2), unscheduled("s2")]);
      const run = vi.spyOn(m.commands, "run");
      const s = sidebarDrag(m);
      s.grab(set("s1", "s2"));
      const p = press(s.start.x, s.start.y);
      await p.to(s.start.x, s.start.y + 10);
      const at = headerOf(h + 2);
      await p.to(at.x, at.y);
      expect(ghostEl()).not.toBeNull();
      expect(ghostEl()!.classList.contains("blocked")).toBe(false);
      p.up();
      expect(run.mock.calls.filter(([id]) => id === "task.setSchedule").map(([, a]) => (a as { items: { id: string }[] }).items.map((i) => i.id))).toEqual([["s2"]]);
      expect(scheduleNow(m.engine, "s2")).toBe(text(allDayOn(h + 2, h + 2)));
      await frames(1);
      // Both already there: blocked, and nothing runs.
      const calls = m.engine.calls.length;
      s.grab(set("s1", "s2"));
      const q = press(s.start.x, s.start.y);
      await q.to(s.start.x, s.start.y + 10);
      await q.to(at.x, at.y);
      expect(ghostEl()!.classList.contains("blocked")).toBe(true);
      q.up();
      expect(m.engine.calls).toHaveLength(calls);
    });

    it("a series row in the set detaches its current occurrence at the slot (R4); one undo restores both", async () => {
      const now = today();
      const t1 = timed("t1", now, 600, 60, { rrule: "FREQ=DAILY;COUNT=3", repeatMode: RepeatMode.DUE });
      const m = await mount([unscheduled("s1"), t1], { view: "days", days: 4 });
      const s = sidebarDrag(m);
      s.grab(set("s1", "t1"));
      const p = press(s.start.x, s.start.y);
      await p.to(s.start.x, s.start.y + 10);
      const at = slotOf(now + 2, 720);
      await p.to(at.x, at.y);
      p.up();
      expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(now + 1, 600, 660))); // the series advanced
      const copy = [...m.engine.tasks.values()].find((t) => t.id !== "t1" && t.id !== "s1")!;
      expect(text(scheduleOf(copy))).toBe(text(timedOn(now + 2, 720, 780)));
      expect(scheduleNow(m.engine, "s1")).toBe(text(timedOn(now + 2, 720, 780)));
      m.commands.undo();
      expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(now, 600, 660)));
      expect(m.engine.tasks.has(copy.id)).toBe(false);
      expect(m.engine.tasks.get("s1")!.scheduleKind).not.toBe(ScheduleKind.TIMED);
    });

    it("a calendar-picked occurrence in the set detaches a copy at the slot (F5); the series stays", async () => {
      const now = today();
      const t1 = timed("t1", now, 600, 60, { rrule: "FREQ=DAILY;COUNT=3", repeatMode: RepeatMode.DUE });
      const m = await mount([unscheduled("s1"), t1], { view: "days", days: 4 });
      const s = sidebarDrag(m);
      s.grab({ kind: "task", id: "s1", group: [{ id: "s1" }, { id: "t1", occurrence: isoOf(now + 1) }] });
      const p = press(s.start.x, s.start.y);
      await p.to(s.start.x, s.start.y + 10);
      const at = slotOf(now + 2, 720);
      await p.to(at.x, at.y);
      p.up();
      expect(m.engine.tasks.get("t1")!.exdates).toEqual([isoOf(now + 1)]);
      expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(now, 600, 660)));
      expect(scheduleNow(m.engine, "s1")).toBe(text(timedOn(now + 2, 720, 780)));
      const copy = [...m.engine.tasks.values()].find((t) => t.id !== "t1" && t.id !== "s1")!;
      expect(text(scheduleOf(copy))).toBe(text(timedOn(now + 2, 720, 780)));
      m.commands.undo();
      expect(m.engine.tasks.get("t1")!.exdates).toEqual([]);
      expect(m.engine.tasks.has(copy.id)).toBe(false);
      expect(m.engine.tasks.get("s1")!.scheduleKind).not.toBe(ScheduleKind.TIMED);
    });
  });
});

// M5b spec §6.1 (A13, A14): a card is an occurrence. A gesture on an upcoming one starts from that
// occurrence and detaches it (a to-do copy at the drop, its date exdated); on the current one it
// detaches too (the series moves on); a completion-mode series' card carries no occurrence and moves
// the series. N days from today, so the upcoming cards are on screen.
describe("calendar gestures on occurrences (M5b)", () => {
  const series = (now: number, over: Partial<Task> = {}) => timed("t1", now, 600, 60, { rrule: "FREQ=DAILY;COUNT=3", repeatMode: RepeatMode.DUE, ...over });
  const openOf = (m: { el: HTMLElement }, key: string) => m.el.querySelector<HTMLElement>(`[data-task-item][data-key="${CSS.escape(key)}"] [data-task-open]`)!;
  const setSchedules = (run: { mock: { calls: unknown[][] } }) =>
    run.mock.calls.filter(([id]) => id === "task.setSchedule").map(([, a]) => a as { id: string; schedule: Schedule; session: string; occurrence?: string });

  it("dragging an upcoming card starts the ghost at that occurrence and drops one task.setSchedule with its date: a copy there, the series untouched", async () => {
    const now = today();
    const m = await mount([series(now)], { view: "days", days: 4 });
    const run = vi.spyOn(m.commands, "run");
    const c = center(openOf(m, `t1/${isoOf(now + 1)}`));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    expect(ghostSlot()).toEqual({ day: now + 1, start: 600, end: 660 });
    expect(openOf(m, `t1/${isoOf(now + 1)}`).closest(".card")!.classList.contains("source")).toBe(true);
    expect(openOf(m, "t1").closest(".card")!.classList.contains("source")).toBe(false);
    await p.to(c.x + m.colW, c.y + 60);
    p.up();
    const calls = setSchedules(run);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({ id: "t1", schedule: expect.anything(), session: expect.any(String), occurrence: isoOf(now + 1) });
    expect(text(calls[0]!.schedule)).toBe(text(timedOn(now + 2, 660, 720)));
    expect(m.engine.tasks.get("t1")!.exdates).toEqual([isoOf(now + 1)]);
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(now, 600, 660)));
    const copy = [...m.engine.tasks.values()].find((t) => t.id !== "t1")!;
    expect(text(scheduleOf(copy))).toBe(text(timedOn(now + 2, 660, 720)));
    expect(copy.rrule).toBe("");
    // One undo step puts both back.
    m.commands.undo();
    expect(m.engine.tasks.get("t1")!.exdates).toEqual([]);
    expect(m.engine.tasks.has(copy.id)).toBe(false);
  });

  it("dragging the current card passes its own date: a copy at the drop, the series on to its next occurrence", async () => {
    const now = today();
    const m = await mount([series(now)], { view: "days", days: 4 });
    const run = vi.spyOn(m.commands, "run");
    const c = center(openOf(m, "t1"));
    const p = press(c.x, c.y);
    await p.to(c.x, c.y + 10);
    await p.to(c.x, c.y + 60);
    p.up();
    const calls = setSchedules(run);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.occurrence).toBe(isoOf(now));
    expect(text(calls[0]!.schedule)).toBe(text(timedOn(now, 660, 720)));
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(now + 1, 600, 660)));
    const copy = [...m.engine.tasks.values()].find((t) => t.id !== "t1")!;
    expect(text(scheduleOf(copy))).toBe(text(timedOn(now, 660, 720)));
  });

  it("a completion-mode series' card carries no occurrence: the drag moves the series", async () => {
    const now = today();
    const m = await mount([series(now, { rrule: "FREQ=DAILY", repeatMode: RepeatMode.COMPLETION })], { view: "days", days: 4 });
    expect(m.el.querySelectorAll('[data-task-id="t1"]')).toHaveLength(1);
    expect(openOf(m, "t1").dataset.occurrence).toBeUndefined();
    const run = vi.spyOn(m.commands, "run");
    const c = center(openOf(m, "t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(c.x + m.colW, c.y);
    p.up();
    const calls = setSchedules(run);
    expect(calls).toHaveLength(1);
    expect("occurrence" in calls[0]!).toBe(false);
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(now + 1, 600, 660)));
    expect(m.engine.tasks.size).toBe(1);
  });
});

describe("calendar gestures: off the calendar (calendar-to-sidebar spec)", () => {
  /**
   * The calendar narrowed to 1100 px and a stand-in for the sidebar's outside zone right of it
   * (`ghost: "source"`, as the sidebar's), registered in the calendar's own registry.
   */
  async function offSetup(tasks: Task[], o: { selection?: boolean } = {}) {
    const m = await mount(tasks, {}, o);
    let box = m.el.parentElement!;
    while (getComputedStyle(box).position !== "fixed") box = box.parentElement!;
    box.style.width = "1100px";
    await frames(2);
    await m.untilQuiet();
    const el = document.createElement("div");
    el.style.cssText = "position:fixed;left:1150px;top:0;width:250px;height:900px;background:#ccc";
    document.body.append(el);
    let allowed = true;
    const zone = {
      ghost: "source" as const,
      element: () => el,
      accepts: vi.fn<(item: DragItem) => boolean>(() => true),
      over: vi.fn<(item: DragItem, x: number, y: number) => { allowed: boolean }>(() => ({ allowed })),
      leave: vi.fn(),
      drop: vi.fn<(item: DragItem, x: number, y: number) => void>(),
    };
    const unregister = m.zones.register(zone);
    cleanups.push(() => {
      unregister();
      el.remove();
    });
    const colW = rect(m.el.querySelector(".date-cell")!).width;
    return { ...m, colW, zone, setAllowed: (a: boolean) => (allowed = a) };
  }
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    for (const fn of cleanups.splice(0)) fn();
  });
  const floating = () => document.querySelector<HTMLElement>("[data-drag-ghost]");

  it("a card's body moved over another zone hands it over: no edge scroll, the zone's over and drop, no setSchedule", async () => {
    const h = home();
    const m = await offSetup([timed("t1", h + 1, 600, 60)]);
    const left = m.el.scrollLeft;
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    expect(ghostEl()).not.toBeNull();
    await p.to(1250, c.y);
    await frames(10);
    expect(m.el.scrollLeft).toBe(left); // no edge scroll
    expect(m.zone.over).toHaveBeenLastCalledWith({ kind: "task", id: "t1", offCalendar: true }, 1250, c.y, false);
    expect(ghostEl()).toBeNull(); // the calendar's ghost hides; the source stays dimmed
    expect(m.el.querySelector(`[data-key="t1"].source`)).not.toBeNull();
    expect(floating()).not.toBeNull(); // the zone asked for the source's ghost
    p.up(1260, c.y + 5);
    expect(m.zone.drop).toHaveBeenCalledExactlyOnceWith({ kind: "task", id: "t1", offCalendar: true }, 1260, c.y + 5, false);
    expect(m.zone.leave).not.toHaveBeenCalled(); // its drop ends its state
    expect(m.engine.calls).toHaveLength(0);
    await frames(1);
    expect(floating()).toBeNull();
  });

  it("a card that scrolled the days from the side strip and goes on to another zone leaves them on a day's edge", async () => {
    const h = home();
    const m = await offSetup([timed("t1", h + 1, 600, 60)]);
    const right = rect(m.el).left + m.el.clientLeft + m.el.clientWidth;
    const left = m.el.scrollLeft;
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(right - 10, c.y);
    await expect.poll(() => m.el.scrollLeft, { timeout: 3000, interval: 16 }).toBeGreaterThan(left + 0.1 * m.colW);
    await p.to(1250, c.y);
    expect(m.zone.over).toHaveBeenCalled();
    const colW = colWOf(m.el); // exact: a cell's rect rounds, and the error adds up over the canvas
    const off = () => Math.abs(m.el.scrollLeft - Math.round(m.el.scrollLeft / colW) * colW);
    await expect.poll(off, { timeout: 3000, interval: 16 }).toBeLessThanOrEqual(1);
    await frames(10);
    expect(off()).toBeLessThanOrEqual(1);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    p.up();
  });

  it("back over the calendar the zone is left and the calendar's ghost is back; the drop there schedules", async () => {
    const h = home();
    const m = await offSetup([timed("t1", h + 1, 600, 60)]);
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(1250, c.y);
    expect(m.zone.over).toHaveBeenCalled();
    await p.to(c.x + m.colW, c.y);
    expect(m.zone.leave).toHaveBeenCalledOnce();
    expect(ghostEl()).not.toBeNull();
    expect(floating()).toBeNull();
    p.up();
    expect(m.zone.drop).not.toHaveBeenCalled();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 2, 600, 660)));
  });

  it("a resize never hands over; Esc over the zone leaves it and drops nothing", async () => {
    const h = home();
    const m = await offSetup([timed("t1", h + 1, 600, 60)]);
    const r = rect(m.button("t1"));
    const x = r.left + r.width / 2;
    const resize = press(x, r.bottom - 2);
    await resize.to(x, r.bottom + 20); // a resize, decided by the first movement
    await resize.to(1250, r.bottom + 20);
    expect(m.zone.over).not.toHaveBeenCalled();
    resize.up();
    m.engine.calls.length = 0;

    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(1250, c.y);
    expect(m.zone.over).toHaveBeenCalled();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(m.zone.leave).toHaveBeenCalledOnce();
    p.up();
    expect(m.zone.drop).not.toHaveBeenCalled();
    expect(m.engine.calls).toHaveLength(0);
  });

  it("a zone that does not accept the task is no zone: beyond the calendar's edge nothing scrolls sideways", async () => {
    const h = home();
    const m = await offSetup([timed("t1", h + 1, 600, 60)]);
    m.zone.accepts.mockReturnValue(false);
    const left = m.el.scrollLeft;
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(1250, c.y);
    await frames(10);
    expect(m.el.scrollLeft).toBe(left);
    expect(m.zone.over).not.toHaveBeenCalled();
    expect(ghostEl()).not.toBeNull();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    p.up();
  });
  it("a group drag over a foreign zone hands over the grabbed card alone: the set's ghosts hide, only it stays dimmed, the set is kept", async () => {
    // The merge of main's calendar-to-sidebar drag into multi-selection: `task.unscheduleTo` has no set form, so
    // a member of a multi-set dragged onto the sidebar goes alone (one drop = one command); back over the ribbon
    // the drop is the group's `task.setSchedule {items}` as before.
    await bandChunk.loadBand();
    const h = home();
    const m = await offSetup([timed("t1", h + 1, 600, 60), timed("t2", h + 1, 720, 30), timed("t3", h + 2, 540, 45)], { selection: true });
    m.selection!.selection.selectMany(
      ["t1", "t2", "t3"].map((id) => ({ id, surface: "calendar" as const })),
      { add: false },
    );
    const boxes = () => document.querySelectorAll(".ribbon [data-group-ghost] .ghost");
    const dimmed = () => ["t1", "t2", "t3"].map((id) => m.el.querySelector(`[data-task-item][data-key="${id}"]`)!.classList.contains("source"));
    const before = ["t1", "t2", "t3"].map((id) => scheduleNow(m.engine, id));
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    expect(boxes()).toHaveLength(3); // a group drag
    expect(dimmed()).toEqual([true, true, true]);
    await p.to(1250, c.y);
    await frames(2);
    // Handed over as the grabbed task alone: no `group` on the item.
    expect(m.zone.over).toHaveBeenLastCalledWith({ kind: "task", id: "t1", offCalendar: true }, 1250, c.y, false);
    expect(boxes()).toHaveLength(0);
    expect(ghostEl()).toBeNull();
    expect(dimmed()).toEqual([true, false, false]);
    expect(floating()).not.toBeNull();
    // Back over the ribbon: the set's ghosts and dimming return.
    await p.to(c.x + 10, c.y);
    expect(m.zone.leave).toHaveBeenCalledOnce();
    expect(boxes()).toHaveLength(3);
    expect(dimmed()).toEqual([true, true, true]);
    await p.to(1250, c.y);
    p.up(1260, c.y);
    expect(m.zone.drop).toHaveBeenCalledExactlyOnceWith({ kind: "task", id: "t1", offCalendar: true }, 1260, c.y, false);
    expect(m.engine.calls).toHaveLength(0); // the zone's one command is its own; the calendar moved nothing
    expect(["t1", "t2", "t3"].map((id) => scheduleNow(m.engine, id))).toEqual(before);
    m.el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, detail: 1 })); // swallowed
    await frames(1);
    expect(m.selection!.ids().map((i) => i.replace("*", "")).sort()).toEqual(["t1", "t2", "t3"]);
    expect(dimmed()).toEqual([false, false, false]);
  });

  // Duplicate tasks spec §6.4: the ⌥ state crosses with the pointer; the calendar's copy look follows what the zone is told.
  it("a card dragged off the calendar with ⌥ passes copy to the zone's over and drop; releasing ⌥ over the sidebar passes false", async () => {
    const ALT = { altKey: true };
    const h = home();
    const m = await offSetup([timed("t1", h + 1, 600, 60)]);
    const item = { kind: "task", id: "t1", offCalendar: true };
    const badge = () => floating()?.querySelector("[data-drag-count]")?.textContent ?? null;
    const look = () => [badge(), m.el.querySelector(`[data-key="t1"].source`) !== null, m.el.closest(".ribbon-box")!.classList.contains("copying")];
    const c = center(m.button("t1"));
    let p = press(c.x, c.y, ALT);
    await p.to(c.x + 10, c.y, ALT);
    await p.to(1250, c.y, ALT);
    expect(m.zone.over).toHaveBeenLastCalledWith(item, 1250, c.y, true);
    expect(look()).toEqual([null, false, true]);
    p.up(1260, c.y);
    expect(m.zone.drop).toHaveBeenCalledExactlyOnceWith(item, 1260, c.y, true);
    expect(m.engine.calls).toHaveLength(0);
    await frames(1);

    m.zone.over.mockClear();
    m.zone.drop.mockClear();
    p = press(c.x, c.y, ALT);
    await p.to(c.x + 10, c.y, ALT);
    await p.to(1250, c.y, ALT);
    expect(m.zone.over).toHaveBeenLastCalledWith(item, 1250, c.y, true);
    const up = new KeyboardEvent("keyup", { key: "Alt", bubbles: true, cancelable: true });
    document.body.dispatchEvent(up);
    expect(up.defaultPrevented).toBe(true);
    await frames(2);
    expect(m.zone.over).toHaveBeenLastCalledWith(item, 1250, c.y, false);
    expect(look()).toEqual([null, true, false]);
    p.up(1260, c.y);
    expect(m.zone.drop).toHaveBeenCalledExactlyOnceWith(item, 1260, c.y, false);
    expect(m.engine.calls).toHaveLength(0);
  });
});
