import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import "../../ui/tokens.css";
import { atWallTime, dateOfEpochDay, timestampOf } from "../../core/time";
import { isApplePlatform, loadDuplicate, selecting } from "../../commands";
import { HEADER_HOLD_MS } from "../../model/gesture";
import { scheduleOf, type Schedule } from "../../model/schedule";
import { isoOf, timed, ZONE } from "../../../../test/calendar-harness";
import { loadDraft } from "./draft-chunk";
import { fakeAccess } from "../../../../test/commands-fixtures";
import { allDay, allDayOn, at, center, frames, ghostEl, ghostSlot, home, mount, mounted, pointer, press, rect, restOnHeader, scheduleNow, text, timedOn, translate, useGestureHooks } from "../../../../test/gestures-harness";

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// The calendar's gesture controller (M3b spec §5.2, Task 5) on the real calendar over real commands: move and resize, header order, cancel and edge cases.
// The harness and the other groups: `test/gestures-harness.ts`. Chromium and WebKit (`browser-webkit` takes every
// calendar browser test).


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

describe("calendar gestures: move and resize", () => {
  it("moves a card 2 days right and 3 hours down with one task.setSchedule on the drop; one undo restores it", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const before = scheduleNow(m.engine, "t1");
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(c.x + 2 * m.colW, c.y + 180);
    expect(m.engine.calls).toHaveLength(0);
    expect(ghostEl()).not.toBeNull();
    p.up();
    expect(m.engine.calls).toHaveLength(1);
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 3, 780, 840)));
    await frames(1);
    expect(ghostEl()).toBeNull();
    m.commands.undo();
    expect(scheduleNow(m.engine, "t1")).toBe(before);
  });

  it("the ghost lifts by a scale inside its placing transform; the moved card settles after the drop, briefly; a new press clears it (UX polish 2026-11-19)", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 3, 660, 60)]); // t2 off t1's path (a cascade would cover it)
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(c.x + m.colW, c.y + 60);
    // The scale is inside the transform, after the translate: it never moves the ghost off its place.
    expect(ghostEl()!.style.transform).toMatch(/^translate\([^)]*\) scale\(var\(--lift\)\)$/);
    p.up();
    const card = () => m.button("t1").closest(".card")!;
    await expect.poll(() => card().classList.contains("settled")).toBe(true);
    expect(m.button("t2").closest(".card")!.classList.contains("settled")).toBe(false);
    await expect.poll(() => card().classList.contains("settled"), { timeout: 2000 }).toBe(false);

    // A press clears a settle at once.
    const c1 = center(m.button("t1"));
    const q = press(c1.x, c1.y);
    await q.to(c1.x + 10, c1.y);
    await q.to(c1.x, c1.y + 60);
    q.up();
    await expect.poll(() => card().classList.contains("settled")).toBe(true);
    const c2 = center(m.button("t2"));
    press(c2.x, c2.y).up();
    await frames(1); // one frame, well inside SETTLE_MS: the press cleared it, not the timer
    expect(card().classList.contains("settled")).toBe(false);
  });

  it("a modifier press on a card or a bar (⌘, Ctrl or Shift) never starts a drag: 40 px of movement shows no ghost and runs no task.setSchedule", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), allDay("w", h + 2, h + 2)]);
    const run = vi.spyOn(m.commands, "run");
    // The selection's modifiers on this platform (ADR 0023): ⌘, Ctrl and Shift on Apple; Ctrl and Shift elsewhere,
    // where the Windows key is no click modifier (a Win+press is a plain press, and drags).
    const plain = { metaKey: false, ctrlKey: false, shiftKey: false };
    const selectingMods = [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }].filter((mods) => selecting({ ...plain, ...mods }));
    expect(selectingMods.length).toBe(isApplePlatform() ? 3 : 2);
    for (const id of ["t1", "w"]) {
      const c = center(m.button(id));
      for (const mods of selectingMods) {
        const p = press(c.x, c.y, mods);
        await p.to(c.x + 40, c.y, mods);
        await p.to(c.x + 40, c.y + 40, mods);
        expect([id, Object.keys(mods)[0], ghostEl()]).toEqual([id, Object.keys(mods)[0], null]);
        p.up();
        await frames(1);
      }
    }
    expect(m.engine.calls).toHaveLength(0);
    expect(run.mock.calls.filter((c) => c[0] === "task.setSchedule")).toEqual([]);
    // The same press without a modifier does drag.
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 40, c.y);
    expect(ghostEl()).not.toBeNull();
    await p.to(c.x, c.y);
    p.up();
  });

  it("without access (billing spec §5.4) a card starts no gesture, a drag on empty space draws nothing, a click there opens the paywall", async () => {
    const h = home();
    const access = fakeAccess({ canEdit: false, billing: true });
    const m = await mount([timed("t1", h + 1, 600, 60)], {}, { access });
    const run = vi.spyOn(m.commands, "run");
    const c = center(m.button("t1"));
    const card = press(c.x, c.y);
    await card.to(c.x + 40, c.y);
    await card.to(c.x + 40, c.y + 40);
    expect(ghostEl()).toBeNull();
    card.up();
    await frames(1);
    // Empty space two hours below the card: a drag draws no create ghost, a click opens no draft.
    const empty = press(c.x, c.y + 120);
    await empty.to(c.x, c.y + 180);
    expect(ghostEl()).toBeNull();
    empty.up();
    expect(run).not.toHaveBeenCalled();
    const tap = press(c.x, c.y + 240);
    tap.up();
    await frames(2);
    expect(document.querySelector(".ribbon .draft")).toBeNull();
    expect(run.mock.calls.map((call) => call[0])).toEqual(["billing.open"]);
    expect(m.engine.calls).toHaveLength(0);
    // Access back: the same press drags.
    access.current = { ...access.current, canEdit: true };
    const again = press(c.x, c.y);
    await again.to(c.x + 40, c.y);
    expect(ghostEl()).not.toBeNull();
    await again.to(c.x, c.y);
    again.up();
  });

  it("during a drag only the ghost moves, by transform: no other card changes; the source is dimmed", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 2, 660, 60), timed("t3", h + 3, 540, 30), timed("t4", h + 1, 720, 45)]);
    const source = m.button("t1").closest(".card")!;
    const others = [...m.el.querySelectorAll(".card")].filter((c) => c !== source);
    expect(others.length).toBe(3);
    const records: MutationRecord[] = [];
    const mo = new MutationObserver((r) => records.push(...r));
    for (const o of others) mo.observe(o, { attributes: true, childList: true, subtree: true, characterData: true });
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    expect(source.classList.contains("source")).toBe(true);
    const ghost = ghostEl()!;
    const first = translate(ghost)!;
    await p.to(c.x + m.colW, c.y + 120);
    expect(ghostEl()).toBe(ghost); // the same element, moved
    const second = translate(ghost)!;
    expect(second.x - first.x).toBeCloseTo(m.colW, 0);
    expect(second.y - first.y).toBeCloseTo(120, 0);
    await p.to(c.x + 2 * m.colW, c.y + 60);
    mo.takeRecords().forEach((r) => records.push(r));
    expect(records).toEqual([]);
    expect(m.engine.calls).toHaveLength(0);
    mo.disconnect();
    p.up();
    await frames(1);
    expect(m.button("t1").closest(".card")!.classList.contains("source")).toBe(false);
  });

  it("resizes a card by its top and bottom zones", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const r = rect(m.button("t1"));
    const x = r.right - 10;
    expect(at(x, r.top + 2).closest("[data-part]")?.getAttribute("data-part")).toBe("top");
    const top = press(x, r.top + 2);
    await top.to(x, r.top + 2 - 60);
    top.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 1, 540, 660)));
    await frames(1);

    const r2 = rect(m.button("t1"));
    expect(at(x, r2.bottom - 2).closest("[data-part]")?.getAttribute("data-part")).toBe("bottom");
    const bottom = press(x, r2.bottom - 2);
    await bottom.to(x, r2.bottom - 2 + 60);
    bottom.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 1, 540, 720)));
    expect(m.engine.calls).toHaveLength(2);
  });

  it("a resize or a move shows what drawing shows: the ghost's duration and the start and end in the gutter (owner 2026-11-30)", async () => {
    const h = home();
    await loadDraft(); // the gutter marks ride in the draft chunk
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const marks = () => [...document.querySelectorAll("[data-gutter-mark]")].map((e) => e.textContent);
    const r = rect(m.button("t1"));
    const x = r.right - 10;
    const bottom = press(x, r.bottom - 2);
    await bottom.to(x, r.bottom - 2 + 45);
    expect(ghostEl()!.querySelector(".duration")!.textContent).toBe("1 h 45 min");
    expect(marks()[0]).toMatch(/^10:00/);
    expect(marks()[1]).toMatch(/^11:45/);
    await userEvent.keyboard("{Escape}");
    expect(ghostEl()).toBeNull();
    expect(marks()).toHaveLength(0);
    bottom.up();

    const body = center(m.button("t1"));
    const move = press(body.x, body.y);
    await move.to(body.x, body.y + 10);
    await move.to(body.x, body.y + 120);
    expect(ghostEl()!.querySelector(".duration")!.textContent).toBe("1 h");
    expect(marks()[0]).toMatch(/^12:00/);
    expect(marks()[1]).toMatch(/^1:00|^13:00/);
    move.up();
    await frames(1);
    expect(marks()).toHaveLength(0);
  });

  it("a 20 px card has only the bottom zone, as the shortest card at the farthest zoom (its 1rem minimum)", async () => {
    const h = home();
    const twenty = await mount([timed("t1", h + 1, 600, 20)]);
    let r = rect(twenty.button("t1"));
    expect(r.height).toBeCloseTo(18, 0); // 2 px short of its slot: the gap under a card
    expect(at(r.right - 4, r.top + 2).closest("[data-part]")).toBeNull();
    expect(at(r.right - 4, r.bottom - 2).closest("[data-part]")?.getAttribute("data-part")).toBe("bottom");
    twenty.unmount();

    // The smallest zoom (the floor: the day fills the grid, ~0.53 px/min here) and the shortest card (15 min): ~8 px of
    // slot, drawn at its minimum, the title's line (owner 2026-12-16), so it resizes from the bottom as the 20 px card.
    const ten = await mount([timed("t1", h + 1, 600, 15)], { pxPerMin: 0.25 });
    r = rect(ten.button("t1"));
    expect(r.height).toBeCloseTo(parseFloat(getComputedStyle(document.documentElement).fontSize), 0);
    expect(at(r.right - 4, r.top + 2).closest("[data-part]")).toBeNull();
    expect(at(r.right - 4, r.bottom - 2).closest("[data-part]")?.getAttribute("data-part")).toBe("bottom");
  });

  it("a card moved into the header becomes all-day on that day", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const c = center(m.button("t1"));
    const box = rect(m.headerBox());
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(c.x + m.colW, box.top + box.height / 2);
    await restOnHeader();
    expect(ghostEl()!.classList.contains("bar")).toBe(true);
    p.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(allDayOn(h + 2, h + 2)));
  });

  it("a card lifted into the header takes it only after resting there; a quick release keeps it in the grid (owner 2026-12-16)", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const c = center(m.button("t1"));
    const box = rect(m.headerBox());
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(c.x, c.y - 30);
    const before = ghostEl()!.getAttribute("style");
    await p.to(c.x, box.top + box.height / 2);
    // Still the grid's ghost where it was, and the header makes no room.
    expect(ghostEl()!.classList.contains("bar")).toBe(false);
    expect(ghostEl()!.getAttribute("style")).toBe(before);
    expect(m.headerBox().classList.contains("placing")).toBe(false);
    p.up();
    expect(scheduleOf(m.engine.tasks.get("t1")!).kind).toBe("timed");

    // Back into the grid before the hold ends, the hold counts afresh.
    const c2 = center(m.button("t1"));
    const q = press(c2.x, c2.y);
    await q.to(c2.x + 10, c2.y);
    await q.to(c2.x, box.top + box.height / 2);
    await wait(HEADER_HOLD_MS / 2);
    await q.to(c2.x, c2.y);
    await q.to(c2.x, box.top + box.height / 2);
    await wait(HEADER_HOLD_MS / 2 + 20);
    expect(ghostEl()!.classList.contains("bar")).toBe(false);
    await wait(HEADER_HOLD_MS / 2 + 50);
    await frames(2);
    expect(ghostEl()!.classList.contains("bar")).toBe(true);
    q.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(allDayOn(h + 1, h + 1)));
  });

  it("a bar moved into the grid becomes timed with the default duration at the slot under the pointer", async () => {
    const h = home();
    const m = await mount([allDay("a1", h + 1, h + 1)]);
    const c = center(m.button("a1"));
    const column = rect(m.el.querySelector(`.day[data-date="${isoOf(h + 3)}"]`)!);
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    // 10:07 in the grid (the column's top is minute 0).
    await p.to(column.left + column.width / 2, column.top + 607);
    p.up();
    expect(scheduleNow(m.engine, "a1")).toBe(text(timedOn(h + 3, 600, 660)));
  });

  it("a bar's ghost jumps to its next day at once, as a card's does: no glide (owner 2026-11-30)", async () => {
    const h = home();
    const m = await mount([allDay("a1", h + 1, h + 2), timed("t1", h + 1, 600, 60)]);
    const glide = (el: Element) => getComputedStyle(el).transitionDuration.split(",").some((d) => parseFloat(d) > 0);
    for (const id of ["a1", "t1"]) {
      const c = center(m.button(id));
      const p = press(c.x, c.y);
      await p.to(c.x + 10, c.y);
      await p.to(c.x + m.colW, c.y);
      expect([id, glide(ghostEl()!)]).toEqual([id, false]);
      await p.to(c.x, c.y);
      p.up(); // back home: no write
      await frames(1);
    }
    expect(m.engine.calls).toHaveLength(0);
  });

  it("a bar moves by its body and stretches by its start and end zones", async () => {
    const h = home();
    const m = await mount([allDay("a1", h + 1, h + 2)]);
    const r = rect(m.button("a1"));
    const y = r.top + r.height / 2;
    const body = press(r.left + m.colW / 2, y);
    await body.to(r.left + m.colW / 2 + 10, y);
    await body.to(r.left + m.colW / 2 + 2 * m.colW, y);
    body.up();
    expect(scheduleNow(m.engine, "a1")).toBe(text(allDayOn(h + 3, h + 4)));
    await frames(1);

    const r2 = rect(m.button("a1"));
    expect(at(r2.right - 2, y).closest("[data-part]")?.getAttribute("data-part")).toBe("end");
    const end = press(r2.right - 2, y);
    await end.to(r2.right - 2 + m.colW, y);
    end.up();
    expect(scheduleNow(m.engine, "a1")).toBe(text(allDayOn(h + 3, h + 5)));
    await frames(1);

    const r3 = rect(m.button("a1"));
    expect(at(r3.left + 2, y).closest("[data-part]")?.getAttribute("data-part")).toBe("start");
    const start = press(r3.left + 2, y);
    await start.to(r3.left + 2 - 2 * m.colW, y);
    start.up();
    expect(scheduleNow(m.engine, "a1")).toBe(text(allDayOn(h + 1, h + 5)));
    expect(m.engine.calls).toHaveLength(3);
  });

  it("a card grabbed by its top or bottom zone and dragged sideways moves (a quick grab often lands in a zone)", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const r = rect(m.button("t1"));
    const x = r.left + r.width / 2;
    expect(at(x, r.top + 2).closest("[data-part]")?.getAttribute("data-part")).toBe("top");
    const top = press(x, r.top + 2);
    await top.to(x + 10, r.top + 3);
    await top.to(x + m.colW, r.top + 2);
    top.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 2, 600, 660)));
    await frames(1);

    const r2 = rect(m.button("t1"));
    expect(at(x + m.colW, r2.bottom - 2).closest("[data-part]")?.getAttribute("data-part")).toBe("bottom");
    const bottom = press(x + m.colW, r2.bottom - 2);
    await bottom.to(x + m.colW - 10, r2.bottom - 3);
    // Into the header: a move makes it all-day (a bottom-zone resize there would be invalid).
    const box = rect(m.headerBox());
    await bottom.to(x, box.top + box.height / 2);
    await restOnHeader();
    bottom.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(allDayOn(h + 1, h + 1)));
    expect(m.engine.calls).toHaveLength(2);
  });

  it("a bar grabbed by its start or end zone and dragged down moves into the grid (along the days it stretches, above)", async () => {
    const h = home();
    const m = await mount([allDay("a1", h + 1, h + 1)]);
    const r = rect(m.button("a1"));
    const y = r.top + r.height / 2;
    expect(at(r.left + 2, y).closest("[data-part]")?.getAttribute("data-part")).toBe("start");
    const column = rect(m.el.querySelector(`.day[data-date="${isoOf(h + 1)}"]`)!);
    const start = press(r.left + 2, y);
    await start.to(r.left + 3, y + 10);
    await start.to(r.left + 3, column.top + 607);
    start.up();
    expect(scheduleNow(m.engine, "a1")).toBe(text(timedOn(h + 1, 600, 660)));
    expect(m.engine.calls).toHaveLength(1);
  });
});

// Header order (spec 2026-11-18 §5.6, ADR 0021): a bar dragged up or down in the header takes a place in its start group.
describe("calendar gestures: header order", () => {
  const LANE = 28; // LANE_PX
  /** Where a bar slides to make room (its inline `translate`, the target of its transition), "none" when it does not. */
  const shiftOf = (id: string) => {
    const t = document.querySelector<HTMLElement>(`[data-task-id="${id}"]`)!.closest<HTMLElement>("[data-task-item]")!.style.translate;
    return t === "" ? "none" : t;
  };
  /** The bars' task ids top to bottom in a day column (by their rendered top). */
  const columnOrder = (m: Awaited<ReturnType<typeof mount>>, ids: string[]) =>
    [...ids].sort((a, b) => rect(m.button(a)).top - rect(m.button(b)).top);

  it("drags a bar up between two others in its day: one task.headerMove, the ghost in the freed lane, the lower bar slides down", async () => {
    const h = home();
    const m = await mount([allDay("a", h + 1, h + 1), allDay("b", h + 1, h + 1), allDay("c", h + 1, h + 1)], { headerLanes: 4 });
    expect(columnOrder(m, ["a", "b", "c"])).toEqual(["a", "b", "c"]);
    const rb = rect(m.button("b"));
    const rc = rect(m.button("c"));
    const x = rc.left + m.colW / 2;
    const drag = press(x, rc.top + rc.height / 2);
    await drag.to(x, rc.top - 4);
    await drag.to(x, rb.top + 2); // just below the a / b gap's line
    const g = translate(ghostEl()!)!;
    expect(Math.abs(g.y + rect(m.headerBox()).top - rb.top)).toBeLessThan(3); // the ghost takes b's lane
    expect(shiftOf("a")).toBe("none");
    expect(shiftOf("b")).toBe(`0px ${LANE}px`); // b makes room: one lane down, into c's old lane
    expect(m.headerBox().classList.contains("placing")).toBe(true);
    drag.up();
    await frames(2);
    expect(["a", "b", "c"].map(shiftOf)).toEqual(["none", "none", "none"]); // the new layout, no slide back
    expect(m.headerBox().classList.contains("gliding")).toBe(false);
    expect(m.engine.calls).toHaveLength(1);
    expect(m.engine.calls[0]!.every((mu) => (mu.mask?.paths ?? []).every((p) => p === "header_sort_key"))).toBe(true);
    expect(columnOrder(m, ["a", "b", "c"])).toEqual(["a", "c", "b"]);
  });

  it("drags a bar to the next day at a place: the schedule and the place in one step (unordered, z would land last)", async () => {
    const h = home();
    const m = await mount([allDay("x", h + 2, h + 2), allDay("y", h + 2, h + 2), allDay("z", h + 1, h + 1)], { headerLanes: 4 });
    const rz = rect(m.button("z"));
    const rx = rect(m.button("x"));
    const drag = press(rz.left + m.colW / 2, rz.top + rz.height / 2);
    await drag.to(rz.left + m.colW / 2 + 10, rz.top + rz.height / 2);
    await drag.to(rz.left + m.colW / 2 + m.colW, rx.top + 2); // above x's middle: the top of the group
    drag.up();
    await frames(2);
    expect(m.engine.calls).toHaveLength(1);
    expect(scheduleNow(m.engine, "z")).toBe(text(allDayOn(h + 2, h + 2)));
    expect(columnOrder(m, ["x", "y", "z"])).toEqual(["z", "x", "y"]);
  });

  it("a bar that started on an earlier day stays on top: a drag over it lands at the top of the group", async () => {
    const h = home();
    const m = await mount([allDay("trip", h, h + 2), allDay("p", h + 1, h + 1), allDay("q", h + 1, h + 1)], { headerLanes: 4 });
    const rq = rect(m.button("q"));
    const rtrip = rect(m.button("trip"));
    const x = rq.left + m.colW / 2;
    const drag = press(x, rq.top + rq.height / 2);
    await drag.to(x, rq.top - 4);
    await drag.to(x, rtrip.top + 2);
    drag.up();
    await frames(2);
    expect(columnOrder(m, ["trip", "p", "q"])).toEqual(["trip", "q", "p"]);
  });

  it("a card dragged into the header between two bars lands there; meanwhile the lower bar slides down", async () => {
    const h = home();
    const m = await mount([allDay("a", h + 1, h + 1), allDay("b", h + 1, h + 1), timed("k", h + 1, 600, 60)], { headerLanes: 4 });
    const rb = rect(m.button("b"));
    const c = center(m.button("k"));
    const drag = press(c.x, c.y);
    await drag.to(c.x, c.y - 10);
    await drag.to(c.x, rb.top + 2); // just below the a / b line
    await restOnHeader();
    expect(shiftOf("b")).toBe(`0px ${LANE}px`);
    expect(Math.abs(translate(ghostEl()!)!.y + rect(m.headerBox()).top - rb.top)).toBeLessThan(3);
    drag.up();
    await frames(2);
    expect(m.engine.calls).toHaveLength(1);
    expect(scheduleNow(m.engine, "k")).toBe(text(allDayOn(h + 1, h + 1)));
    expect(columnOrder(m, ["a", "b", "k"])).toEqual(["a", "k", "b"]);
  });

  it("a card dropped on an empty day under a bar that started earlier: the ghost sits in the first free lane", async () => {
    const h = home();
    const m = await mount([allDay("trip", h, h + 2), timed("k", h + 1, 600, 60)], { headerLanes: 4 });
    const rt = rect(m.button("trip"));
    const c = center(m.button("k"));
    const drag = press(c.x, c.y);
    await drag.to(c.x, c.y - 10);
    await drag.to(c.x, rt.top + 4);
    await restOnHeader();
    expect(Math.abs(translate(ghostEl()!)!.y + rect(m.headerBox()).top - rt.bottom)).toBeLessThan(5); // below trip, not over it
    drag.up();
    await frames(2);
    expect(columnOrder(m, ["trip", "k"])).toEqual(["trip", "k"]);
  });

  it("a horizontal drag back to the same day and place writes nothing", async () => {
    const h = home();
    const m = await mount([allDay("a", h + 1, h + 1), allDay("b", h + 1, h + 1)], { headerLanes: 4 });
    const rb = rect(m.button("b"));
    const drag = press(rb.left + m.colW / 2, rb.top + rb.height / 2);
    await drag.to(rb.left + m.colW / 2 + m.colW, rb.top + rb.height / 2);
    await drag.to(rb.left + m.colW / 2, rb.top + rb.height / 2);
    drag.up();
    await frames(2);
    expect(m.engine.calls).toHaveLength(0);
  });
});

describe("calendar gestures: cancel and edge cases", () => {
  it("Esc mid-drag changes nothing, removes the ghost and does not reach the editor host", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const seen: string[] = [];
    const host = (e: KeyboardEvent) => seen.push(e.key);
    window.addEventListener("keydown", host);
    try {
      const c = center(m.button("t1"));
      const p = press(c.x, c.y);
      await p.to(c.x + m.colW, c.y + 60);
      expect(ghostEl()).not.toBeNull();
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await frames(1);
      expect(ghostEl()).toBeNull();
      p.up();
      // The release after an Esc clicks nothing.
      m.button("t1").click();
      expect(m.ui.openEditor).not.toHaveBeenCalled();
      expect(m.engine.calls).toHaveLength(0);
      expect(seen).toEqual([]);
    } finally {
      window.removeEventListener("keydown", host);
    }
  });

  it.each(["pointercancel", "blur"] as const)("%s cancels: nothing changes and the ribbon's hold is released", async (kind) => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + m.colW, c.y + 60);
    // Held: a zoom command waits for the release.
    m.view.setPxPerMin(2);
    await frames(2);
    expect(m.px()).toBe("1");
    if (kind === "pointercancel") document.body.dispatchEvent(pointer("pointercancel", c.x, c.y));
    else window.dispatchEvent(new FocusEvent("blur"));
    await frames(1);
    expect(ghostEl()).toBeNull();
    await expect.poll(m.px).toBe("2");
    p.up();
    expect(m.engine.calls).toHaveLength(0);
  });

  it("a lost capture with no pointerup (Chrome, owner's logs) is a release when the next move has no button: it drops where the ghost was", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(c.x + m.colW, c.y + 60);
    m.view.setPxPerMin(2);
    m.el.dispatchEvent(pointer("lostpointercapture", c.x + m.colW, c.y + 60));
    expect(m.engine.calls).toHaveLength(0); // not yet: the button may still be down
    document.body.dispatchEvent(pointer("pointermove", c.x + m.colW + 9, c.y + 61, { buttons: 0 }));
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 2, 660, 720)));
    await frames(1);
    expect(ghostEl()).toBeNull();
    await expect.poll(m.px).toBe("2"); // the hold is released
  });

  it("a lost capture with the button still down goes on dragging; a press with no move between ends it as a release", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(c.x + m.colW, c.y);
    m.el.dispatchEvent(pointer("lostpointercapture", c.x + m.colW, c.y));
    await p.to(c.x + 2 * m.colW, c.y + 60);
    expect(ghostEl()).not.toBeNull();
    p.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 3, 660, 720)));
    await frames(1);

    const c2 = center(m.button("t1"));
    const q = press(c2.x, c2.y);
    await q.to(c2.x - 10, c2.y);
    await q.to(c2.x - m.colW, c2.y);
    m.el.dispatchEvent(pointer("lostpointercapture", c2.x - m.colW, c2.y));
    // The next event is a press: the button went up unseen.
    press(c2.x + 200, c2.y + 300);
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 2, 660, 720)));
    expect(m.engine.calls).toHaveLength(2);
  });

  it("a lost capture then a window blur cancels", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(c.x + m.colW, c.y);
    m.el.dispatchEvent(pointer("lostpointercapture", c.x + m.colW, c.y));
    window.dispatchEvent(new FocusEvent("blur"));
    document.body.dispatchEvent(pointer("pointermove", c.x + m.colW, c.y, { buttons: 0 }));
    await frames(1);
    expect(ghostEl()).toBeNull();
    expect(m.engine.calls).toHaveLength(0);
  });

  it("while the capture is lost the drag is frozen: at the right edge nothing scrolls, the ghost stays, and the drop is where it was", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const box = rect(m.el);
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(c.x + m.colW, c.y + 60);
    // In the right edge band the ribbon scrolls; the capture is lost there (the button went up).
    await p.to(box.right - 5, c.y + 60);
    m.el.dispatchEvent(pointer("lostpointercapture", box.right - 5, c.y + 60));
    const left = m.el.scrollLeft;
    const shown = ghostEl()!.style.transform;
    const where = ghostSlot();
    await frames(8);
    expect(m.el.scrollLeft).toBe(left);
    expect(ghostEl()!.style.transform).toBe(shown);
    expect(m.engine.calls).toHaveLength(0);
    document.body.dispatchEvent(pointer("pointermove", box.right - 5, c.y + 60, { buttons: 0 }));
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(where.day, 660, 720)));
  });

  it("a scroll while the capture is lost moves no drop point: the drop is what the ghost last showed", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(c.x + m.colW, c.y + 60);
    m.el.dispatchEvent(pointer("lostpointercapture", c.x + m.colW, c.y + 60));
    m.el.scrollTop += 120;
    await frames(3);
    document.body.dispatchEvent(pointer("pointermove", c.x + m.colW, c.y + 60, { buttons: 0 }));
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 2, 660, 720)));
  });

  it("Esc while the capture is lost cancels, and the next click on a card is not swallowed (its button is already up)", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(c.x + m.colW, c.y + 60);
    m.el.dispatchEvent(pointer("lostpointercapture", c.x + m.colW, c.y + 60));
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await frames(1);
    expect(ghostEl()).toBeNull();
    expect(m.engine.calls).toHaveLength(0);
    // A later click on the card: its own press and release, then the browser's click.
    const q = press(c.x, c.y);
    q.up();
    m.button("t1").click();
    expect(m.ui.openEditor).toHaveBeenLastCalledWith({ id: "t1", mode: "compact" });
    expect(m.engine.calls).toHaveLength(0);
  });

  it("a press outside the scroller while the capture is lost (a pen back with a new pointer id, on the toolbar) drops at once, where the ghost was", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(c.x + m.colW, c.y + 60);
    m.el.dispatchEvent(pointer("lostpointercapture", c.x + m.colW, c.y + 60));
    const toolbar = center(document.querySelector(".calendar .toolbar")!);
    const pen = { pointerId: 2, pointerType: "pen" };
    at(toolbar.x, toolbar.y).dispatchEvent(pointer("pointerdown", toolbar.x, toolbar.y, pen));
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 2, 660, 720)));
    expect(m.engine.calls).toHaveLength(1);
    document.body.dispatchEvent(pointer("pointerup", toolbar.x, toolbar.y, pen));
    await frames(1);
    expect(ghostEl()).toBeNull();
  });

  it("a quick drag released before the next frame drops where the button went up, not at the last frame's point", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    // A fast hand: the last moves and the release come in one task, before any frame shows them
    // (Chrome aligns pointermove to frames but dispatches pointerup at once).
    document.body.dispatchEvent(pointer("pointermove", c.x + m.colW, c.y + 60));
    p.up(c.x + m.colW, c.y + 60);
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 2, 660, 720)));
    await frames(1);

    // A release with no move event at all reports its own point.
    const c2 = center(m.button("t1"));
    const q = press(c2.x, c2.y);
    await q.to(c2.x, c2.y - 10);
    q.up(c2.x, c2.y - 120);
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 2, 540, 600)));
    expect(m.engine.calls).toHaveLength(2);
  });

  it("released over the toolbar, the drop is what the ghost showed; a drag whose last proposal was none changes nothing", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const toolbar = center(document.querySelector(".calendar .toolbar")!);
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(c.x + m.colW, c.y + 60);
    p.up(toolbar.x, toolbar.y);
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 2, 660, 720)));
    await frames(1);

    // Away and back onto its own place: the last proposal is unchanged (none), and the ghost snaps back onto its origin.
    const origin = rect(m.button("t1"));
    const c2 = center(m.button("t1"));
    const back = press(c2.x, c2.y);
    await back.to(c2.x + m.colW, c2.y);
    await back.to(c2.x, c2.y);
    expect(ghostEl()!.classList.contains("blocked")).toBe(true);
    expect(Math.abs(rect(ghostEl()!).left - origin.left)).toBeLessThan(6);
    back.up(toolbar.x, toolbar.y);
    expect(m.engine.calls).toHaveLength(1);
  });

  it("a task trashed mid-drag drops nothing; one rescheduled mid-drag is proposed from its new schedule", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 2, 600, 60)]);
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + m.colW, c.y + 60);
    m.engine.tasks.set("t1", { ...m.engine.tasks.get("t1")!, deletedAt: timestampOf(atWallTime(dateOfEpochDay(h), 0, ZONE)) });
    await frames(2);
    expect(() => p.up()).not.toThrow();
    expect(m.engine.calls).toHaveLength(0);

    // t2 grabbed at 10:10, moved a day right and 3 hours down (13:10); meanwhile another device
    // moved it to 14:00. The drop proposes from 14:00: the grab point is 3 h 50 min before its
    // start, so the start follows 13:10 + 3 h 50 min = 17:00 on the pointer's day.
    const r = rect(m.button("t2"));
    const q = press(r.left + r.width / 2, r.top + 10);
    await q.to(r.left + r.width / 2 + m.colW, r.top + 10 + 180);
    const moved = timed("t2", h + 2, 840, 60);
    m.engine.tasks.set("t2", { ...m.engine.tasks.get("t2")!, startAt: moved.startAt, endAt: moved.endAt });
    await frames(2);
    q.up();
    expect(m.engine.calls).toHaveLength(1);
    expect(scheduleNow(m.engine, "t2")).toBe(text(timedOn(h + 3, 1020, 1080)));
  });

  it("a click on a card opens the compact editor, a double-click the full one without a drag; the click after a drag is swallowed", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    await userEvent.click(m.button("t1"));
    expect(m.ui.openEditor).toHaveBeenLastCalledWith({ id: "t1", mode: "compact" });
    await userEvent.dblClick(m.button("t1"));
    expect(m.ui.openEditor).toHaveBeenLastCalledWith({ id: "t1", mode: "full" });
    expect(ghostEl()).toBeNull();
    expect(m.engine.calls).toHaveLength(0);
    const calls = m.ui.openEditor.mock.calls.length;

    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x, c.y + 60);
    p.up();
    m.button("t1").click(); // the click the browser sends after the release, in the same task
    expect(m.ui.openEditor.mock.calls.length).toBe(calls);
    expect(m.engine.calls).toHaveLength(1);
  });

  it("near the bottom and the right edge the grid auto-scrolls and the ghost follows", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const box = rect(m.el);
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    const top = m.el.scrollTop;
    await p.to(c.x + 10, box.bottom - 5);
    const y0 = translate(ghostEl()!)!.y;
    await frames(5);
    expect(m.el.scrollTop).toBeGreaterThan(top);
    expect(translate(ghostEl()!)!.y).toBeGreaterThan(y0);

    const left = m.el.scrollLeft;
    await p.to(box.right - 5, c.y);
    const x0 = translate(ghostEl()!)!.x;
    await expect.poll(() => translate(ghostEl()!)!.x, { timeout: 3000, interval: 16 }).toBeGreaterThan(x0);
    expect(m.el.scrollLeft).toBeGreaterThan(left);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    p.up();
    expect(m.engine.calls).toHaveLength(0);
  });

  it("the click-swallowing release armed by Esc is disarmed by a window blur", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + m.colW, c.y + 60);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    window.dispatchEvent(new FocusEvent("blur"));
    // The release came while the window was away (or any later press): its click is a real one.
    p.up();
    m.button("t1").click();
    expect(m.ui.openEditor).toHaveBeenCalledTimes(1);
  });

  it("the release armed by Esc, or by an unmount mid-drag, is disarmed when the calendar is disposed", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + m.colW, c.y + 60);
    const probe = document.createElement("button");
    document.body.append(probe);
    let clicks = 0;
    probe.addEventListener("click", () => clicks++);
    try {
      mounted.unmount = undefined;
      m.unmount();
      p.up();
      probe.click(); // in the same task as the release, where a lingering swallow would eat it
      expect(clicks).toBe(1);
    } finally {
      probe.remove();
    }
  });

  it("⌘ held mid-drag gives a one-minute step; ⌥ no longer does", async () => {
    // ADR 0025: ⌥ copies; the fine snap is ⌘ (Ctrl off Apple), held after the drag started.
    await loadDuplicate();
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)]);
    const run = vi.spyOn(m.commands, "run");
    const fine = isApplePlatform() ? { metaKey: true } : { ctrlKey: true };
    const c = center(m.button("t1"));
    // Without ⌘ seven pixels snap back to the quarter hour: nothing to change.
    const q = press(c.x, c.y);
    await q.to(c.x + 10, c.y);
    await q.to(c.x, c.y + 7);
    q.up();
    expect(m.engine.calls).toHaveLength(0);
    await frames(1);

    // ⌥ keeps the 15-minute snap: a copy at the original's own quarter hour.
    const a = press(c.x, c.y);
    await a.to(c.x + 10, c.y);
    await a.to(c.x, c.y + 7, { altKey: true });
    a.up();
    const copied = run.mock.calls.filter(([id]) => id === "task.duplicate").map(([, x]) => x) as { items: { schedule: Schedule }[] }[];
    expect(copied.map((x) => text(x.items[0]!.schedule))).toEqual([text(timedOn(h + 1, 600, 660))]);
    await expect.poll(() => m.engine.tasks.size).toBe(2);
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 1, 600, 660)));
    await frames(1);

    // The copy lies on t1's right half (the cascade, UX polish 2026-11-19): press t1's uncovered left part.
    const b1 = m.button("t1").getBoundingClientRect();
    const c2 = { x: b1.left + b1.width / 4, y: b1.top + b1.height / 2 };
    const p = press(c2.x, c2.y);
    await p.to(c2.x + 10, c2.y);
    await p.to(c2.x, c2.y + 7, fine);
    p.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 1, 607, 667)));
  });

  it("the checkbox, the corner toggle and any other control never start a gesture", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), allDay("One", h, h), allDay("Two", h, h), allDay("Three", h, h)]);
    /** A press on `el` and a drag from it; true when a gesture started (a ghost, or a dimmed source). */
    const startsGesture = async (el: Element) => {
      const c = center(el);
      el.dispatchEvent(pointer("pointerdown", c.x, c.y));
      document.body.dispatchEvent(pointer("pointermove", c.x + 40, c.y + 80));
      await frames(2);
      const started = ghostEl() !== null || m.el.querySelector(".source") !== null;
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      document.body.dispatchEvent(pointer("pointerup", c.x + 40, c.y + 80));
      await frames(1);
      return started;
    };
    for (const el of [
      m.button("t1").closest(".card")!.querySelector("input[type=checkbox]")!,
      m.el.querySelector(".all-day .toggle")!,
    ]) {
      expect(await startsGesture(el)).toBe(false);
    }

    // The same controls where a press would otherwise be an empty-slot create: the selector is what stops it.
    const column = m.el.querySelector(`.day[data-date="${isoOf(h + 2)}"]`)!;
    const probe = <K extends keyof HTMLElementTagNameMap>(tag: K, init: (el: HTMLElementTagNameMap[K]) => void) => {
      const el = document.createElement(tag);
      init(el);
      el.style.cssText = "position:absolute;top:700px;left:20px;width:20px;height:20px";
      column.append(el);
      return el;
    };
    expect(await startsGesture(probe("div", () => {}))).toBe(true); // the probes are over a slot a drag would create on
    expect(await startsGesture(probe("input", (el) => (el.type = "checkbox")))).toBe(false);
    expect(await startsGesture(probe("label", () => {}))).toBe(false);
    expect(await startsGesture(probe("div", (el) => el.setAttribute("role", "checkbox")))).toBe(false);
    expect(await startsGesture(probe("button", (el) => el.setAttribute("data-no-gesture", "")))).toBe(false);
    expect(m.engine.calls).toHaveLength(0);
  });
});
