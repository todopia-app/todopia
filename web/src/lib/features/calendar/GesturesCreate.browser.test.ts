import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import "../../ui/tokens.css";
import { dateOfEpochDay, formatDay } from "../../core/time";
import { SLOT_END, SLOT_START } from "../../model/ribbon";
import { scheduleOf } from "../../model/schedule";
import type { Task } from "../../sync";
import { isoOf, timed } from "../../../../test/calendar-harness";
import type { FakeEngine } from "../../../../test/commands-fixtures";
import { allDay, allDayOn, at, center, frames, ghostEl, home, mount, mounted, pointer, press, rect, scheduleNow, text, timedOn, useGestureHooks } from "../../../../test/gestures-harness";

// The calendar's gesture controller (M3b spec §5.2, Task 5) on the real calendar over real commands: create (the draft), the header's bottom border, the scrolling all-day lanes.
// The harness and the other groups: `test/gestures-harness.ts`. Chromium and WebKit (`browser-webkit` takes every
// calendar browser test).

import * as draftChunk from "./draft-chunk";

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

describe("calendar gestures: create (the draft)", () => {
  const draftEl = () => document.querySelector<HTMLElement>(".ribbon .draft");
  const draftInput = () => draftEl()?.querySelector<HTMLInputElement>("input") ?? null;
  const created = (engine: FakeEngine) => [...engine.tasks.values()].filter((t) => t.title !== "" && !t.id.startsWith("t") && !t.id.startsWith("a"));
  /** The `i`th task a draft created. */
  const made = (engine: FakeEngine, i: number): Task => {
    const t = created(engine)[i];
    if (!t) throw new Error(`no task created at ${i}`);
    return t;
  };
  const iso = (day: number) => isoOf(day);

  /** A point in day `day`'s column at wall minute `minute` (the column's top is minute 0, 1 px a minute). */
  const slot = (day: number, minute: number) => {
    const r = rect(document.querySelector(`.ribbon .day[data-date="${iso(day)}"]`)!);
    return { x: r.left + r.width / 2, y: r.top + minute };
  };
  /** A point in the header over day `day`, in its second lane (below where a draft sits). */
  /** A lane's middle in the header (lane 0: an empty header's one lane, the free one). */
  const headerAt = (day: number, lane = 0) => {
    const col = rect(document.querySelector(`.ribbon .date-cell[data-date="${iso(day)}"]`)!);
    const box = rect(document.querySelector("[data-header-box]")!);
    return { x: col.left + col.width / 2, y: box.top + lane * 28 + 14 };
  };
  const click = (x: number, y: number) => {
    const p = press(x, y);
    p.up();
  };
  const type = async (text: string) => {
    await userEvent.keyboard(text);
  };

  /** Draws 10:00–11:30 on day h + 1 (the draft opens once its chunk has landed). */
  async function drawDraft0(h: number) {
    const from = slot(h + 1, 601);
    const p = press(from.x, from.y);
    await p.to(from.x + 2, from.y + 20);
    await p.to(from.x, slot(h + 1, 689).y);
    p.up();
  }

  /** Draws 10:00–11:30 on day h + 1 and leaves the draft open. */
  async function drawDraft(m: Awaited<ReturnType<typeof mount>>, h: number) {
    const from = slot(h + 1, 601);
    const p = press(from.x, from.y);
    await p.to(from.x + 2, from.y + 20);
    await p.to(from.x, slot(h + 1, 689).y);
    p.up();
    await expect.poll(() => draftInput()).not.toBeNull();
    return m;
  }

  it("an empty-slot draw with the draft chunk pending shows the draft when it lands, its field focused", async () => {
    const h = home();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    // Mounted with the chunk reported as not yet loaded: `Calendar` asks for it at the first draft.
    vi.mocked(draftChunk.loadedDraft).mockReturnValue(undefined);
    vi.mocked(draftChunk.loadDraft).mockImplementation(async () => {
      await gate;
      return import("./Draft.svelte");
    });
    const m = await mount([]);
    const from = slot(h + 1, 601);
    const p = press(from.x, from.y);
    await p.to(from.x + 2, from.y + 20);
    await p.to(from.x, slot(h + 1, 689).y);
    p.up();
    await frames(3);
    expect(draftInput()).toBeNull();
    expect(m.engine.calls).toHaveLength(0);
    release();
    await expect.poll(() => draftInput()).not.toBeNull();
    expect(document.activeElement).toBe(draftInput());
  });

  it("a failed draft load shows no draft; the next draw asks the loader again and shows it", async () => {
    const h = home();
    vi.mocked(draftChunk.loadedDraft).mockReturnValue(undefined);
    vi.mocked(draftChunk.loadDraft).mockRejectedValueOnce(new Error("offline"));
    const m = await mount([]);
    await drawDraft0(h);
    await frames(3);
    expect(draftInput()).toBeNull();
    vi.mocked(draftChunk.loadDraft).mockRestore();
    await drawDraft0(h);
    await expect.poll(() => draftInput()).not.toBeNull();
    expect(m.engine.calls).toHaveLength(0);
  });

  it("the create ghost is drawn as its draft: the card's checkbox and \"New task\", the duration, no lift; the draft keeps them with one input; the gutter marks the start and end while drawing and naming (owner 2026-11-30)", async () => {
    const h = home();
    await draftChunk.loadDraft();
    await mount([]);
    const marks = () => [...document.querySelectorAll("[data-gutter-mark]")].map((e) => e.textContent);
    const from = slot(h + 1, 601);
    const p = press(from.x, from.y);
    await p.to(from.x + 2, from.y + 20);
    await p.to(from.x, slot(h + 1, 689).y);
    const g = ghostEl()!;
    expect(g.classList.contains("create")).toBe(true);
    expect(g.querySelector(".check .box")).not.toBeNull();
    expect(g.querySelector(".placeholder")!.textContent).toBe("New task");
    expect(g.querySelector(".duration")!.textContent).toBe("1 h 30 min");
    expect(getComputedStyle(g).getPropertyValue("--lift").trim()).toBe("1"); // lying in the grid
    expect(marks()).toHaveLength(2);
    expect(marks()[0]).toMatch(/^10:00/);
    expect(marks()[1]).toMatch(/^11:30/);
    const before = rect(g);
    p.up();
    await expect.poll(() => draftInput()).not.toBeNull();
    const d = draftEl()!;
    expect(d.querySelectorAll("input")).toHaveLength(1); // the checkbox is drawn: the field is the one input
    expect(d.querySelector(".check .box")).not.toBeNull();
    expect(d.querySelector(".duration")!.textContent).toBe("1 h 30 min");
    // The release changes nothing but the caret: the draft stands where the ghost stood.
    expect(rect(d).top).toBeCloseTo(before.top, 0);
    expect(rect(d).height).toBeCloseTo(before.height, 0);
    expect(marks()).toHaveLength(2);
    await type("{Escape}");
    await expect.poll(draftEl).toBeNull();
    expect(marks()).toHaveLength(0);
  });

  it("a short created task shows its duration on the title's line (the title keeps clear of it), a tall one in the bottom corner", async () => {
    const h = home();
    await mount([]);
    const short = slot(h + 1, 601);
    let p = press(short.x, short.y);
    await p.to(short.x + 2, short.y + 10);
    await p.to(short.x, slot(h + 1, 629).y);
    let g = ghostEl()!;
    expect(g.querySelector(".duration")!.textContent).toBe("30 min");
    const title = rect(g.querySelector(".placeholder")!);
    const dur = rect(g.querySelector(".duration")!);
    expect(dur.top).toBeLessThan(title.bottom); // on the title's line
    expect(dur.left).toBeGreaterThanOrEqual(title.right - 0.5); // and clear of it
    p.up();
    await expect.poll(() => draftInput()).not.toBeNull();
    await type("{Escape}");

    const tall = slot(h + 2, 601);
    p = press(tall.x, tall.y);
    await p.to(tall.x + 2, tall.y + 20);
    await p.to(tall.x, slot(h + 2, 719).y);
    g = ghostEl()!;
    expect(g.querySelector(".duration")!.textContent).toBe("2 h");
    expect(rect(g).bottom - rect(g.querySelector(".duration")!).bottom).toBeLessThan(8); // the bottom corner
    p.up();
  });

  it("a header create's ghost stands in the lane its draft opens in (the lowest free), not over the day's bars", async () => {
    const h = home();
    await mount([allDay("a", h + 2, h + 2)], { headerLanes: 3 });
    const box = () => document.querySelector<HTMLElement>("[data-header-box]")!;
    const laneOf = (el: Element) => Math.round((rect(el).top - rect(box()).top - 2) / 28);
    const a = headerAt(h + 1, 1);
    const p = press(a.x, a.y);
    await p.to(a.x + 10, a.y);
    await p.to(headerAt(h + 3).x, a.y);
    expect(ghostEl()!.classList.contains("create")).toBe(true);
    expect(laneOf(ghostEl()!)).toBe(1); // h + 2's bar takes lane 0
    p.up();
    await expect.poll(() => draftInput()).not.toBeNull();
    expect(laneOf(draftEl()!)).toBe(1);
  });

  it("Space held while drawing moves the drawn task, its size kept; released, the drawing goes on from there (owner 2026-11-30)", async () => {
    const h = home();
    const m = await mount([]);
    const space = (type: "keydown" | "keyup") => {
      const e = new KeyboardEvent(type, { key: " ", code: "Space", bubbles: true, cancelable: true });
      document.body.dispatchEvent(e);
      return e;
    };
    const from = slot(h + 1, 601);
    const p = press(from.x, from.y);
    await p.to(from.x + 2, from.y + 20);
    await p.to(from.x, slot(h + 1, 689).y);
    expect(ghostEl()!.textContent).toMatch(/10:00.*11:30/);
    expect(space("keydown").defaultPrevented).toBe(true); // no page scroll, no keymap
    // An hour later and a day on: 11:00–12:30 on the next day.
    const to = slot(h + 2, 749);
    await p.to(to.x, to.y);
    expect(ghostEl()!.textContent).toMatch(/11:00.*12:30/);
    expect(space("keyup").defaultPrevented).toBe(true);
    // Released: the end follows the pointer again, from the moved start.
    await p.to(to.x, slot(h + 2, 779).y);
    expect(ghostEl()!.textContent).toMatch(/11:00.*1:00|11:00.*13:00/);
    p.up();
    await expect.poll(() => draftInput()).not.toBeNull();
    expect(draftInput()!.getAttribute("aria-label")).toContain(formatDay(dateOfEpochDay(h + 2), "chip"));
    expect(m.engine.calls).toHaveLength(0);
  });

  it("drag on an empty slot 10:00 to 11:30 shows the range, leaves a focused draft; Enter creates one task in the target list; one undo removes it", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 3, 600, 60)]);
    m.sidebar.targetListId = "work";
    const from = slot(h + 1, 601);
    const p = press(from.x, from.y);
    await p.to(from.x + 2, from.y + 20);
    await p.to(from.x, slot(h + 1, 689).y);
    expect(ghostEl()!.textContent).toContain("10:00");
    expect(ghostEl()!.textContent).toContain("11:30");
    expect(m.engine.calls).toHaveLength(0);
    p.up();
    await expect.poll(() => draftInput()).not.toBeNull();
    expect(ghostEl()).toBeNull();
    expect(document.activeElement).toBe(draftInput());
    expect(draftInput()!.getAttribute("aria-label")).toMatch(/^New task, .*10:00.*11:30/);
    expect(m.engine.calls).toHaveLength(0); // a draft is UI state, not data
    await type("Call");
    await type("{Enter}");
    await expect.poll(draftEl).toBeNull();
    expect(m.engine.calls).toHaveLength(1);
    const t = made(m.engine, 0);
    expect(t.title).toBe("Call");
    expect(t.listId).toBe("work");
    expect(text(scheduleOf(t))).toBe(text(timedOn(h + 1, 600, 690)));
    // M4c A20: the draft made the task's id, so its new card takes the focus (which selects it).
    await expect.poll(() => document.activeElement?.getAttribute("data-task-id")).toBe(t.id);
    m.commands.undo();
    expect(created(m.engine)).toHaveLength(0);
  });

  it("with no target list the draft goes to the Inbox", async () => {
    const h = home();
    const m = await mount([]);
    await drawDraft(m, h);
    await type("Plan");
    await type("{Enter}");
    expect(made(m.engine, 0).listId).toBe("inbox");
  });

  it("Esc discards the draft, an empty Enter changes nothing", async () => {
    const h = home();
    const m = await mount([]);
    await drawDraft(m, h);
    await type("{Enter}");
    expect(m.engine.calls).toHaveLength(0);
    expect(draftEl()).not.toBeNull(); // an empty Enter leaves the draft to be filled
    await type("Call");
    await type("{Escape}");
    await expect.poll(draftEl).toBeNull();
    expect(m.engine.calls).toHaveLength(0);
  });

  it("a press elsewhere creates a titled draft and discards an empty one", async () => {
    const h = home();
    const m = await mount([]);
    await drawDraft(m, h);
    await type("Call");
    const elsewhere = slot(h + 4, 900);
    click(elsewhere.x, elsewhere.y);
    expect(m.engine.calls).toHaveLength(1);
    expect(made(m.engine, 0).title).toBe("Call");
    expect(text(scheduleOf(made(m.engine, 0)))).toBe(text(timedOn(h + 1, 600, 690)));

    // The click was itself a gesture: a new draft opened where it landed. Empty, it leaves with
    // the next press, creating nothing.
    await expect.poll(() => draftInput()).not.toBeNull();
    const toolbar = center(document.querySelector(".calendar .toolbar .month")!);
    click(toolbar.x, toolbar.y);
    await expect.poll(draftEl).toBeNull();
    expect(m.engine.calls).toHaveLength(1);
  });

  it("a press on the scroller's own scrollbar is not a press outside: scrolling never drops a draft", async () => {
    const h = home();
    const m = await mount([]);
    await drawDraft(m, h);
    await type("Call");
    const r = rect(m.el);
    // The target of a scrollbar press is the scroller itself (no content element lies there).
    m.el.dispatchEvent(pointer("pointerdown", r.right - 3, r.top + 200));
    document.body.dispatchEvent(pointer("pointerup", r.right - 3, r.top + 200));
    await frames(2);
    expect(draftInput()?.value).toBe("Call");
    expect(m.engine.calls).toHaveLength(0);
  });

  it("a touch outside the draft counts when lifted, not when the browser takes it for a scroll; none outlives the calendar", async () => {
    const h = home();
    const m = await mount([]);
    await drawDraft(m, h);
    await type("Call");
    const touch = (type: string, id: number) => pointer(type, 20, 20, { pointerType: "touch", pointerId: id });
    // Down, then a scroll (pointercancel): the draft stays.
    document.body.dispatchEvent(touch("pointerdown", 7));
    document.body.dispatchEvent(touch("pointercancel", 7));
    await frames(2);
    expect(draftInput()?.value).toBe("Call");
    expect(m.engine.calls).toHaveLength(0);
    // Down, then the calendar goes away: the lift later creates nothing.
    document.body.dispatchEvent(touch("pointerdown", 8));
    mounted.unmount = undefined;
    m.unmount();
    document.body.dispatchEvent(touch("pointerup", 8));
    expect(m.engine.calls).toHaveLength(0);
  });

  it("a touch lifted outside a titled draft creates it", async () => {
    const h = home();
    const m = await mount([]);
    await drawDraft(m, h);
    await type("Call");
    const touch = (type: string) => pointer(type, 20, 20, { pointerType: "touch", pointerId: 9 });
    document.body.dispatchEvent(touch("pointerdown"));
    expect(m.engine.calls).toHaveLength(0);
    document.body.dispatchEvent(touch("pointerup"));
    expect(m.engine.calls).toHaveLength(1);
    expect(made(m.engine, 0).title).toBe("Call");
  });

  it("a click on an empty slot at 10:07 opens a 10:00 to 11:00 draft; with the editor open it makes no draft", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 3, 600, 60)]);
    const at1007 = slot(h + 1, 607);
    click(at1007.x, at1007.y);
    await expect.poll(() => draftInput()).not.toBeNull();
    expect(draftInput()!.getAttribute("aria-label")).toMatch(/10:00.*11:00/);
    await type("{Escape}");
    await expect.poll(draftEl).toBeNull();

    m.ui.openEditor({ id: "t1", mode: "compact" });
    click(at1007.x, at1007.y);
    await frames(2);
    expect(draftEl()).toBeNull();
    expect(m.engine.calls).toHaveLength(0);
  });

  it("opening a draft at the bottom edge does not scroll the grid (the field takes focus without scrolling)", async () => {
    const h = home();
    const m = await mount([]);
    const x = slot(h + 1, 0).x;
    const y = rect(m.el).bottom - 12; // the 60-minute draft runs past the edge, its field half hidden
    const top = m.el.scrollTop;
    const left = m.el.scrollLeft;
    click(x, y);
    await expect.poll(() => draftInput()).not.toBeNull();
    expect(document.activeElement).toBe(draftInput());
    await frames(3);
    expect(m.el.scrollTop).toBe(top);
    expect(m.el.scrollLeft).toBe(left);
  });

  it.each(["Escape", "Enter", "press outside"] as const)("removing the draft (%s) does not move the scroller", async (how) => {
    const h = home();
    const m = await mount([]);
    // Repeated for Esc (nothing is created): a WebKit race, seen one run in ten, moved the scroller to 0, 0.
    for (let i = 0; i < (how === "Escape" ? 8 : 1); i++) {
      await drawDraft(m, h);
      await type("Call");
      const top = m.el.scrollTop;
      const left = m.el.scrollLeft;
      if (how === "Escape") await type("{Escape}");
      else if (how === "Enter") await type("{Enter}");
      else click(20, 20);
      await expect.poll(draftEl).toBeNull();
      await frames(3);
      expect([m.el.scrollTop, m.el.scrollLeft]).toEqual([top, left]);
    }
  });

  it("a double-click on an empty slot makes one draft", async () => {
    const h = home();
    const m = await mount([]);
    // The column's centre is minute 720 (the grid is scrolled to 08:00 at 1 px a minute).
    await userEvent.dblClick(document.querySelector(`.ribbon .day[data-date="${iso(h + 1)}"]`)!);
    await expect.poll(() => draftInput()).not.toBeNull();
    await frames(2);
    expect(document.querySelectorAll(".ribbon .draft")).toHaveLength(1);
    expect(m.engine.calls).toHaveLength(0);
  });

  it("a click on the draft around its field keeps the draft and the focus in the field", async () => {
    const h = home();
    const m = await mount([]);
    await drawDraft(m, h); // 10:00–11:30: its time line under the field
    expect(document.activeElement).toBe(draftInput());
    const r = rect(draftEl()!);
    await userEvent.click(draftEl()!, { position: { x: 12, y: r.height - 8 } });
    await frames(2);
    expect(draftInput()).not.toBeNull();
    expect(document.activeElement).toBe(draftInput());
  });

  it("a click on a header cell makes an all-day draft, a drag across 3 days a 3-day one", async () => {
    const h = home();
    const m = await mount([]);
    const one = headerAt(h + 2);
    click(one.x, one.y);
    await expect.poll(() => draftInput()).not.toBeNull();
    expect(draftEl()!.closest(".header")).not.toBeNull(); // the header overlay, not the grid's
    await type("Trip");
    await type("{Enter}");
    expect(text(scheduleOf(made(m.engine, 0)))).toBe(text(allDayOn(h + 2, h + 2)));

    const a = headerAt(h + 1, 1);
    const p = press(a.x, a.y);
    await p.to(a.x + 10, a.y);
    await p.to(headerAt(h + 3).x, a.y);
    expect(ghostEl()!.classList.contains("bar")).toBe(true);
    p.up();
    await expect.poll(() => draftInput()).not.toBeNull();
    await type("Conf");
    await type("{Enter}");
    expect(created(m.engine)).toHaveLength(2);
    expect(text(scheduleOf(made(m.engine, 1)))).toBe(text(allDayOn(h + 1, h + 3)));
  });

  it("a header draft opens in the lowest lane free over its days, where its bar lands; the lanes scroll to show it", async () => {
    const h = home();
    const m = await mount([allDay("a", h + 2, h + 2), allDay("b", h + 2, h + 2), allDay("c", h + 3, h + 3)], { headerLanes: 4 });
    const box = () => document.querySelector<HTMLElement>("[data-header-box]")!;
    const laneOf = (el: Element) => Math.round((rect(el).top - rect(box()).top - 2) / 28);
    // Below the two bars of h + 2: lane 2, not over the first bar.
    const below = headerAt(h + 2, 2);
    click(below.x, below.y);
    await expect.poll(() => draftInput()).not.toBeNull();
    expect(draftEl()!.closest(".header")).not.toBeNull();
    expect(laneOf(draftEl()!)).toBe(2);
    await type("Third");
    await type("{Enter}");
    const bar = () => document.querySelector(`[data-header-box] [data-task-id="${made(m.engine, 0).id}"]`);
    await expect.poll(bar).not.toBeNull();
    expect(laneOf(bar()!)).toBe(2); // naming it moved nothing
    // A click in h + 3's lane 2: its lowest free lane is 1.
    const gap = headerAt(h + 3, 2);
    click(gap.x, gap.y);
    await expect.poll(() => draftInput()).not.toBeNull();
    expect(laneOf(draftEl()!)).toBe(1);
    await type("{Escape}");
    // Lanes scrolled down: a draft on an empty day scrolls them back to its lane 0.
    m.view.setHeaderLanes(1);
    await m.untilQuiet();
    box().scrollTop = 2 * 28;
    await frames(2);
    const empty = headerAt(h + 1, 0);
    click(empty.x, empty.y);
    await expect.poll(() => draftInput()).not.toBeNull();
    expect(box().scrollTop).toBe(0);
    expect(laneOf(draftEl()!)).toBe(0);
  });

  it("a drag of the draft, by its title too, moves it with its title and focus; Esc mid-drag leaves it; a click only puts the caret", async () => {
    const h = home();
    const m = await mount([]);
    await drawDraft(m, h); // 10:00–11:30 on h + 1
    await type("Call");
    // Pressed on the field, dragged four hours later two days on: the grab offset is kept.
    const f = center(draftInput()!);
    const p = press(f.x, f.y);
    await p.to(f.x + 2, f.y + 20);
    const to = slot(h + 3, f.y - slot(h + 1, 0).y + 240);
    await p.to(to.x, to.y);
    expect(draftEl()!.classList.contains("moving")).toBe(true);
    expect(ghostEl()).not.toBeNull();
    expect(getComputedStyle(document.querySelector(".ribbon")!).cursor).toBe("grabbing");
    p.up();
    await frames(2);
    expect(draftEl()!.classList.contains("moving")).toBe(false);
    expect(draftInput()!.value).toBe("Call");
    expect(document.activeElement).toBe(draftInput());
    expect(created(m.engine)).toHaveLength(0); // a draft stays UI state
    expect(getComputedStyle(draftEl()!).cursor).toBe("grab");

    // Esc mid-drag: the drag ends, the draft stays where it was.
    const b = center(draftEl()!);
    const q = press(b.x, b.y);
    await q.to(b.x + 2, b.y + 20);
    await q.to(b.x, b.y + 200);
    await userEvent.keyboard("{Escape}");
    q.up();
    await frames(2);
    expect(draftInput()!.value).toBe("Call");
    expect(ghostEl()).toBeNull();

    // A click on the field (no drag) moves nothing and keeps the field.
    const c = center(draftInput()!);
    click(c.x, c.y);
    await frames(2);
    expect(document.activeElement).toBe(draftInput());
    await type("{Enter}");
    expect(text(scheduleOf(made(m.engine, 0)))).toBe(text(timedOn(h + 3, 840, 930)));
    expect(made(m.engine, 0).title).toBe("Call");
  });

  it("a drag of the draft into the header makes it an all-day draft there, and back into the grid a default-duration one", async () => {
    const h = home();
    const m = await mount([]);
    await drawDraft(m, h);
    await type("Trip");
    const f = center(draftEl()!);
    const p = press(f.x, f.y);
    await p.to(f.x + 2, f.y + 20);
    const day = headerAt(h + 4);
    await p.to(day.x, day.y);
    expect(ghostEl()!.classList.contains("bar")).toBe(true);
    p.up();
    await expect.poll(() => draftEl()?.closest(".header") ?? null).not.toBeNull();
    expect(draftInput()!.value).toBe("Trip");
    const b = center(draftEl()!);
    const q = press(b.x, b.y);
    await q.to(b.x + 2, b.y + 20);
    const back = slot(h + 2, 9 * 60 + 5);
    await q.to(back.x, back.y);
    q.up();
    await expect.poll(() => draftEl()?.closest(".header") ?? null).toBeNull();
    await type("{Enter}");
    expect(text(scheduleOf(made(m.engine, 0)))).toBe(text(timedOn(h + 2, 540, 600)));
  });

  it("a typed draft keeps its day, time and title across view commands, a zoom and a long re-anchoring scroll", async () => {
    const h = home();
    const m = await mount([]);
    await drawDraft(m, h);
    await type("Call");
    const place = () => {
      const col = rect(document.querySelector(`.ribbon .day[data-date="${iso(h + 1)}"]`)!);
      const d = rect(draftEl()!);
      return { dx: d.left - col.left, dy: d.top - col.top, h: d.height };
    };
    const before = place();
    expect(before.dy).toBeCloseTo(600 + SLOT_START, 0);
    expect(before.h).toBeCloseTo(90 - SLOT_START - SLOT_END, 0); // its slot less the insets of the card it becomes
    m.commands.run("calendar.view", { view: "day" });
    await m.untilQuiet();
    m.commands.run("calendar.view", { view: "week" });
    await m.untilQuiet();
    m.commands.run("calendar.today");
    await m.untilQuiet();
    expect(draftInput()!.value).toBe("Call");
    m.view.setPxPerMin(2);
    await expect.poll(m.px).toBe("2");
    const zoomed = place();
    expect(zoomed.dy).toBeCloseTo(1200 + SLOT_START, 0);
    expect(zoomed.h).toBeCloseTo(180 - SLOT_START - SLOT_END, 0);
    m.view.setPxPerMin(1);
    await expect.poll(m.px).toBe("1");

    // Far away: the day's column is unmounted, the draft is not, and the rest re-anchors (the
    // overlay's `--first-day`, the epoch day of canvas column 0, moves with the origin).
    const firstDay = () => draftEl()!.parentElement!.style.getPropertyValue("--first-day");
    const origin = firstDay();
    const left = m.el.scrollLeft;
    m.el.scrollTo({ left: left + 250 * m.colW, behavior: "instant" });
    // The re-anchoring lands after the scroll's rest, a beat later under load: wait for it.
    await expect.poll(firstDay).not.toBe(origin);
    await m.untilQuiet();
    expect(draftEl()).not.toBeNull();
    expect(draftInput()!.value).toBe("Call");
    // With the origin moved, the draft still stands on its day: its offset from any rendered
    // column is the days between them (a fixed px `left`, or one that ignored `--first-day`, would not), plus the
    // draft's own place in its day: a card's, past the column's line.
    const far = document.querySelector<HTMLElement>(".ribbon .column[data-day]")!;
    const days = h + 1 - Number(far.dataset.day);
    expect(Math.abs(days)).toBeGreaterThan(100);
    expect(rect(draftEl()!).left - rect(far).left).toBeCloseTo(days * m.colW + SLOT_START, 0);
    m.el.scrollTo({ left: m.el.scrollLeft - 250 * m.colW, behavior: "instant" });
    await m.untilQuiet();
    const after = place();
    expect(after.dx).toBeCloseTo(before.dx, 0);
    expect(after.dy).toBeCloseTo(before.dy, 0);
    expect(draftInput()!.value).toBe("Call");
    draftInput()!.focus();
    await type("{Enter}");
    expect(text(scheduleOf(made(m.engine, 0)))).toBe(text(timedOn(h + 1, 600, 690)));
  });

  it("starting a move with a typed draft open creates the draft first", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 3, 600, 60)]);
    await drawDraft(m, h);
    await type("Call");
    const c = center(m.button("t1"));
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(c.x, c.y + 60);
    expect(draftEl()).toBeNull();
    expect(m.engine.calls).toHaveLength(1); // the create, before the move's drop
    p.up();
    expect(m.engine.calls).toHaveLength(2);
    expect(made(m.engine, 0).title).toBe("Call");
    expect(scheduleNow(m.engine, "t1")).toBe(text(timedOn(h + 3, 660, 720)));
  });
});

describe("calendar gestures: the header's bottom border", () => {
  const LANE = 28; // LANE_PX
  const PAD = 4;
  const zoneEl = () => document.querySelector<HTMLElement>(".ribbon .border-zone")!;
  /** The header's height as the ribbon's variable has it, px. */
  const headerH = (m: { el: HTMLElement }) => parseFloat(m.el.style.getPropertyValue("--header-h"));
  const runs = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter((c) => c[0] === "calendar.setHeaderLanes");
  /** Seven all-day bars on one day on screen: the header may grow to eight lanes (seven and a free one). */
  const stacked = () => Array.from({ length: 7 }, (_, i) => allDay(`s${i}`, home() + 4, home() + 4));

  it("is a 6 px row-resize zone on the header's bottom edge", async () => {
    const m = await mount(stacked());
    const z = zoneEl();
    expect(getComputedStyle(z).cursor).toBe("row-resize");
    expect(rect(z).height).toBe(6);
    const header = rect(m.el.querySelector(".header")!);
    expect(rect(z).top + 3).toBeCloseTo(header.bottom, 0);
  });

  it("dragging it down 2 lanes changes only the variable; the drop runs calendar.setHeaderLanes {n: 4} once, with no undo step", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60), timed("t2", h + 2, 660, 60), ...stacked()]);
    const run = vi.spyOn(m.commands, "run");
    const columns = [...m.el.querySelectorAll(".column")];
    const records: MutationRecord[] = [];
    const mo = new MutationObserver((r) => records.push(...r));
    for (const c of columns) mo.observe(c, { attributes: true, childList: true, subtree: true, characterData: true });
    expect(headerH(m)).toBe(2 * LANE + PAD);
    const c = center(zoneEl());
    const p = press(c.x, c.y);
    await p.to(c.x, c.y + 6);
    await p.to(c.x, c.y + 2 * LANE);
    expect(headerH(m)).toBe(4 * LANE + PAD);
    expect(m.view.headerLanes).toBe(2); // the view changes on the drop only
    expect(runs(run)).toHaveLength(0);
    expect(m.engine.calls).toHaveLength(0);
    expect(records).toHaveLength(0); // no card re-rendered, no column touched
    p.up();
    expect(runs(run)).toEqual([["calendar.setHeaderLanes", { n: 4 }]]);
    expect(m.view.headerLanes).toBe(4);
    await frames(2);
    expect(headerH(m)).toBe(4 * LANE + PAD);
    expect(m.commands.canUndo).toBe(false);
    expect(m.engine.calls).toHaveLength(0);
    mo.disconnect();
  });

  it("follows the pointer in whole lanes, up and down", async () => {
    const m = await mount(stacked(), { headerLanes: 3 });
    const c = center(zoneEl());
    const p = press(c.x, c.y);
    await p.to(c.x, c.y - 6);
    await p.to(c.x, c.y - LANE);
    expect(headerH(m)).toBe(2 * LANE + PAD);
    await p.to(c.x, c.y + 13); // under half a lane: still 3
    expect(headerH(m)).toBe(3 * LANE + PAD);
    await p.to(c.x, c.y + 15); // past half a lane: 4
    expect(headerH(m)).toBe(4 * LANE + PAD);
    p.up();
    expect(m.view.headerLanes).toBe(4);
  });

  it("clamps at 1 and at 8 lanes", async () => {
    const m = await mount(stacked(), { headerLanes: 3 });
    const run = vi.spyOn(m.commands, "run");
    const c = center(zoneEl());
    const up = press(c.x, c.y);
    await up.to(c.x, c.y - 6);
    await up.to(c.x, c.y - 5 * LANE);
    expect(headerH(m)).toBe(1 * LANE + PAD);
    up.up();
    expect(runs(run)).toEqual([["calendar.setHeaderLanes", { n: 1 }]]);
    await frames(2);
    const c2 = center(zoneEl());
    const down = press(c2.x, c2.y);
    await down.to(c2.x, c2.y + 6);
    await down.to(c2.x, c2.y + 20 * LANE);
    expect(headerH(m)).toBe(8 * LANE + PAD);
    down.up();
    expect(runs(run).at(-1)).toEqual(["calendar.setHeaderLanes", { n: 8 }]);
    expect(m.view.headerLanes).toBe(8);
  });

  it("Esc restores the starting height and runs nothing; the release after it clicks nothing", async () => {
    const m = await mount(stacked());
    const run = vi.spyOn(m.commands, "run");
    const c = center(zoneEl());
    const p = press(c.x, c.y);
    await p.to(c.x, c.y + 6);
    await p.to(c.x, c.y + 2 * LANE);
    expect(headerH(m)).toBe(4 * LANE + PAD);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await frames(1);
    expect(headerH(m)).toBe(2 * LANE + PAD);
    p.up();
    await frames(1);
    expect(runs(run)).toHaveLength(0);
    expect(m.view.headerLanes).toBe(2);
    expect(headerH(m)).toBe(2 * LANE + PAD);
  });

  it("pointercancel and a lost window restore the height too", async () => {
    const m = await mount(stacked());
    const run = vi.spyOn(m.commands, "run");
    const c = center(zoneEl());
    const p = press(c.x, c.y);
    await p.to(c.x, c.y + 6);
    await p.to(c.x, c.y + LANE);
    expect(headerH(m)).toBe(3 * LANE + PAD);
    document.body.dispatchEvent(pointer("pointercancel", c.x, c.y));
    await frames(1);
    expect(headerH(m)).toBe(2 * LANE + PAD);
    const q = press(c.x, c.y);
    await q.to(c.x, c.y + 6);
    await q.to(c.x, c.y + LANE);
    expect(headerH(m)).toBe(3 * LANE + PAD);
    window.dispatchEvent(new Event("blur"));
    await frames(1);
    expect(headerH(m)).toBe(2 * LANE + PAD);
    expect(runs(run)).toHaveLength(0);
  });

  it("a drop at the starting lane count runs no command; neither does a click", async () => {
    const m = await mount(stacked());
    const run = vi.spyOn(m.commands, "run");
    const c = center(zoneEl());
    const p = press(c.x, c.y);
    await p.to(c.x, c.y + 6);
    await p.to(c.x, c.y + 2 * LANE);
    await p.to(c.x, c.y + 2); // back within the first lane
    expect(headerH(m)).toBe(2 * LANE + PAD);
    p.up();
    const click = press(c.x, c.y);
    click.up();
    await frames(2);
    expect(runs(run)).toHaveLength(0);
    expect(m.view.headerLanes).toBe(2);
    expect(document.querySelector("[data-draft]")).toBeNull();
  });

  it("while expanded, the drag starts from the visible height and the drop collapses it at the new count", async () => {
    const h = home();
    const m = await mount([allDay("a1", h, h + 2), allDay("a2", h + 1, h + 3), allDay("a3", h + 1, h + 2)], { headerExpanded: true });
    await frames(2);
    expect(m.view.headerExpanded).toBe(true);
    expect(headerH(m)).toBe(4 * LANE + PAD); // three lanes in use and a free one
    const c = center(zoneEl());
    const p = press(c.x, c.y);
    await p.to(c.x, c.y - 6);
    await p.to(c.x, c.y - LANE);
    expect(headerH(m)).toBe(3 * LANE + PAD);
    p.up();
    expect(m.view.headerLanes).toBe(3);
    expect(m.view.headerExpanded).toBe(false);
    await frames(2);
    expect(headerH(m)).toBe(3 * LANE + PAD);
  });

  it("allows setting a fixed header height up to 8 lanes regardless of current bar count", async () => {
    const h = home();
    const m = await mount([allDay("a", h + 1, h + 1), allDay("b", h + 1, h + 1)], { headerLanes: 1 });
    const run = vi.spyOn(m.commands, "run");
    expect(headerH(m)).toBe(1 * LANE + PAD);
    const c = center(zoneEl());
    const p = press(c.x, c.y);
    await p.to(c.x, c.y + 6);
    await p.to(c.x, c.y + 10 * LANE);
    expect(headerH(m)).toBe(8 * LANE + PAD);
    p.up();
    expect(runs(run)).toEqual([["calendar.setHeaderLanes", { n: 8 }]]);
    await frames(2);
    expect(headerH(m)).toBe(8 * LANE + PAD);
  });

  it("an expanded header stops at 8 lanes (the ninth scrolls); a drag of its border from there runs {n: 7}", async () => {
    const h = home();
    const many = Array.from({ length: 9 }, (_, i) => allDay(`a${i + 1}`, h, h + 2));
    const m = await mount(many, { headerExpanded: true });
    const run = vi.spyOn(m.commands, "run");
    await frames(2);
    expect(headerH(m)).toBe(8 * LANE + PAD);
    expect(m.headerBox().classList.contains("scrolls")).toBe(true);
    expect(m.headerBox().scrollHeight).toBe(9 * LANE + PAD);
    const c = center(zoneEl());
    const p = press(c.x, c.y);
    await p.to(c.x, c.y - 6);
    await p.to(c.x, c.y - LANE);
    expect(headerH(m)).toBe(7 * LANE + PAD);
    p.up();
    expect(runs(run)).toEqual([["calendar.setHeaderLanes", { n: 7 }]]);
    expect(m.view.headerLanes).toBe(7);
    expect(m.view.headerExpanded).toBe(false);
  });

  it("a bar in the last lane, the corner's toggle and the grid just under the header are not the border's", async () => {
    const h = home();
    const m = await mount([allDay("a1", h, h + 2), allDay("a2", h, h + 2), allDay("a3", h, h + 2)]);
    await frames(2);
    const taken = (x: number, y: number) => at(x, y).closest("[data-header-border]") !== null;
    const run = vi.spyOn(m.commands, "run");
    const box = rect(m.el.querySelector("[data-header-box]")!);
    // The last lane's bar: the one lowest in the box.
    const bars = [...m.el.querySelectorAll<HTMLElement>("[data-header-box] [data-task-id]")];
    const last = bars.map((b) => center(b)).sort((a, b) => b.y - a.y)[0]!;
    expect(taken(last.x, last.y)).toBe(false);
    const toggle = center(m.el.querySelector(".toggle")!);
    expect(taken(toggle.x, toggle.y)).toBe(false);
    for (const dy of [8, 14, 20]) expect(taken(box.left + 200, box.bottom + dy)).toBe(false);

    // None of them resizes the header: a drag from each leaves its height alone.
    const grid = press(box.left + 200, box.bottom + 14);
    await grid.to(box.left + 202, box.bottom + 20);
    await grid.to(box.left + 200, box.bottom + 14 + 2 * LANE);
    expect(headerH(m)).toBe(2 * LANE + PAD);
    grid.up();
    const bar = press(last.x, last.y);
    await bar.to(last.x + 6, last.y);
    await bar.to(last.x + 2 * m.colW, last.y);
    expect(headerH(m)).toBe(2 * LANE + PAD);
    bar.up();
    await frames(2);
    expect(runs(run)).toHaveLength(0);
    expect(m.view.headerLanes).toBe(2);
  });

  it("a lostpointercapture from a child (a touch's implicit capture ending) does not cancel the drag", async () => {
    const m = await mount(stacked());
    const run = vi.spyOn(m.commands, "run");
    const z = zoneEl();
    const c = center(z);
    const p = press(c.x, c.y);
    await p.to(c.x, c.y + 6);
    z.dispatchEvent(new PointerEvent("lostpointercapture", { bubbles: true, pointerId: 1 }));
    await p.to(c.x, c.y + LANE);
    expect(headerH(m)).toBe(3 * LANE + PAD);
    p.up();
    expect(runs(run)).toEqual([["calendar.setHeaderLanes", { n: 3 }]]);
  });

  it("a press on it resolves an open draft first, like any press outside it", async () => {
    const h = home();
    const m = await mount(stacked());
    const col = rect(document.querySelector(`.ribbon .day[data-date="${isoOf(h + 1)}"]`)!);
    const from = { x: col.left + col.width / 2, y: col.top + 601 };
    const d = press(from.x, from.y);
    await d.to(from.x + 2, from.y + 20);
    await d.to(from.x, col.top + 689);
    d.up();
    const draftInput = () => document.querySelector<HTMLInputElement>(".ribbon .draft input");
    await expect.poll(draftInput).not.toBeNull();
    await userEvent.keyboard("Call");
    const c = center(zoneEl());
    const p = press(c.x, c.y);
    await p.to(c.x, c.y + 6);
    await p.to(c.x, c.y + LANE);
    expect(draftInput()).toBeNull();
    expect([...m.engine.tasks.values()].map((t) => t.title)).toContain("Call");
    p.up();
    expect(m.view.headerLanes).toBe(3);
  });

  it("a touch press on it drags too (the zone takes the touch on a coarse pointer)", async () => {
    const m = await mount(stacked());
    const c = center(zoneEl());
    const p = press(c.x, c.y, { pointerType: "touch" });
    await p.to(c.x, c.y + 6, { pointerType: "touch" });
    await p.to(c.x, c.y + LANE, { pointerType: "touch" });
    expect(headerH(m)).toBe(3 * LANE + PAD);
    document.body.dispatchEvent(pointer("pointerup", c.x, c.y + LANE, { pointerType: "touch" }));
    expect(m.view.headerLanes).toBe(3);
  });
});

describe("calendar gestures: the scrolling all-day lanes (owner 2026-11-17)", () => {
  // Four bars on h + 1 … h + 4 need four lanes; the header shows two, so the lanes scroll. A bar in
  // a lane below the fold, scrolled into view, is pressed, moved, stretched and clicked where it is
  // drawn: hit-testing reads the day from the pointer's x (`pointAt`) and the part from the DOM, so
  // the lanes' scroll offset changes neither.
  const draftInput = () => document.querySelector<HTMLInputElement>(".ribbon .draft input");
  async function scrolled() {
    const h = home();
    const m = await mount([allDay("a1", h + 1, h + 1), allDay("a2", h + 1, h + 1), allDay("a3", h + 1, h + 1), allDay("deep", h + 1, h + 1), timed("t1", h + 2, 600, 60)]);
    const lanes = m.headerBox();
    expect(lanes.classList.contains("scrolls")).toBe(true);
    // Below the fold at first.
    expect(rect(m.button("deep")).top).toBeGreaterThanOrEqual(rect(lanes).bottom);
    lanes.scrollTop = 56;
    await frames(1);
    const r = rect(m.button("deep"));
    expect(r.top).toBeGreaterThanOrEqual(rect(lanes).top);
    expect(r.bottom).toBeLessThanOrEqual(rect(lanes).bottom);
    return { h, m, lanes };
  }

  it("a bar below the fold, scrolled into view, is under the pointer where it is drawn and moves 2 days with one task.setSchedule", async () => {
    const { h, m, lanes } = await scrolled();
    const c = center(m.button("deep"));
    expect(at(c.x, c.y).closest("[data-task-id]")?.getAttribute("data-task-id")).toBe("deep");
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(c.x + 2 * m.colW, c.y);
    expect(m.el.querySelector('[data-key="deep"]')!.classList.contains("source")).toBe(true);
    expect(ghostEl()!.classList.contains("bar")).toBe(true);
    p.up();
    expect(m.engine.calls).toHaveLength(1);
    expect(scheduleNow(m.engine, "deep")).toBe(text(allDayOn(h + 3, h + 3)));
    // The lanes kept their scroll; the ribbon did not move vertically.
    expect(lanes.scrollTop).toBe(56);
  });

  it("a bar below the fold, scrolled into view, stretches by its end zone", async () => {
    const { h, m } = await scrolled();
    const r = rect(m.button("deep"));
    const y = r.top + r.height / 2;
    expect(at(r.right - 2, y).closest("[data-part]")?.getAttribute("data-part")).toBe("end");
    const p = press(r.right - 2, y);
    await p.to(r.right + 10, y);
    await p.to(r.right - 2 + 2 * m.colW, y);
    p.up();
    expect(scheduleNow(m.engine, "deep")).toBe(text(allDayOn(h + 1, h + 3)));
  });

  it("a click on an empty cell of a scrolled lane opens an all-day draft on that day; a card moved into the scrolled lanes becomes all-day there", async () => {
    const { h, m, lanes } = await scrolled();
    const col = rect(m.el.querySelector(`.date-cell[data-date="${isoOf(h + 4)}"]`)!);
    const y = rect(lanes).bottom - 10; // the last lane, empty on h + 4
    expect(at(col.left + col.width / 2, y).closest("[data-header-box]")).toBe(lanes);
    const p = press(col.left + col.width / 2, y);
    p.up();
    await expect.poll(() => draftInput()).not.toBeNull();
    expect(draftInput()!.getAttribute("aria-label")).toBe(`New task, ${formatDay(dateOfEpochDay(h + 4), "chip")}, all day`);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => draftInput()).toBeNull();

    const c = center(m.button("t1"));
    const q = press(c.x, c.y);
    await q.to(c.x + 10, c.y);
    await q.to(c.x + m.colW, y);
    expect(ghostEl()!.classList.contains("bar")).toBe(true);
    q.up();
    expect(scheduleNow(m.engine, "t1")).toBe(text(allDayOn(h + 3, h + 3)));
  });

  it("a bar dragged from a scrolled lane into the grid becomes timed at the slot under the pointer", async () => {
    const { h, m } = await scrolled();
    const c = center(m.button("deep"));
    const column = rect(m.el.querySelector(`.day[data-date="${isoOf(h + 3)}"]`)!);
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y);
    await p.to(column.left + column.width / 2, column.top + 607);
    p.up();
    expect(scheduleNow(m.engine, "deep")).toBe(text(timedOn(h + 3, 600, 660)));
  });
});
