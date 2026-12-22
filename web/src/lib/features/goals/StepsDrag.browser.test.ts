import { afterEach, describe, expect, it, vi } from "vitest";
import "../../ui/tokens.css";
import type { DragItem } from "../../model/drop";
import { createDropZones, type DropZone, type DropZones } from "../../widgets";
import { mountGoalPage, youtubeSteps, YT } from "../../../../test/goal-page-harness";
import { list, task } from "../../../../test/sync-fixtures";

// The steps and the sidebar's drags (owner 2026-12-14): the panel is a drop zone, so a task (or a selected set) dragged
// from the sidebar becomes a step (`task.setGoal`, one undo step) and the to-do column is marked meanwhile; an open step drags out
// to the sidebar as an `offGoal` task (the sidebar's zone unlinks it there, SidebarDrag.browser.test.ts). Within the rows an
// open step drags to a new place among the open ones, the drop line showing where (`task.orderStep`, ADR 0069).

afterEach(() => vi.restoreAllMocks());

const work = list("work", { name: "Work", color: "blue", sortKey: "B" });
const tasks = () => [...youtubeSteps(), task("w1", { listId: "work", title: "Edit the intro" }), task("w2", { listId: "work", title: "Order a mic" })];

async function mount() {
  const zones = createDropZones<DragItem>();
  const s = await mountGoalPage({ tasks: tasks(), lists: [work], zones });
  const run = vi.spyOn(s.commands, "run");
  const panel = s.screen.getByRole("region", { name: "Steps" }).element() as HTMLElement;
  return { ...s, zones, run, panel };
}
const frame = () => new Promise((ok) => requestAnimationFrame(() => setTimeout(ok)));
const centre = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};
const stepTitles = (panel: HTMLElement) => [...panel.querySelectorAll<HTMLElement>(".rows [data-task-id]")].map((el) => el.dataset.taskId);

describe("Steps, a drop zone for the sidebar's tasks", () => {
  it("a task dropped on the panel becomes a step: one task.setGoal, the ring shown on the way, one undo", async () => {
    const s = await mount();
    const { x, y } = centre(s.panel);
    const item: DragItem = { kind: "task", id: "w1" };
    const zone = s.zones.at(item, x, y)!;
    expect(zone).toBeDefined();
    expect(zone.ghost).toBe("source");
    expect(zone.over(item, x, y, false)).toEqual({ allowed: true });
    await frame();
    expect(s.panel.classList.contains("taking")).toBe(true);
    zone.drop(item, x, y, false);
    await frame();
    expect(s.panel.classList.contains("taking")).toBe(false);
    expect(s.run).toHaveBeenCalledExactlyOnceWith("task.setGoal", { taskIds: ["w1"], goalId: YT });
    expect(s.engine.tasks.get("w1")).toMatchObject({ goalId: YT, listId: "work" });
    expect(stepTitles(s.panel)).toContain("w1");
    s.commands.undo();
    expect(s.engine.tasks.get("w1")!.goalId).toBe("");
  });

  it("a selected set links those of its members that are not steps yet; leaving clears the ring", async () => {
    const s = await mount();
    const { x, y } = centre(s.panel);
    const item: DragItem = { kind: "task", id: "w1", group: [{ id: "w1" }, { id: "s5" }, { id: "s1" }, { id: "w2" }] } as DragItem;
    const zone = s.zones.at(item, x, y)!;
    expect(zone.over(item, x, y, false)).toEqual({ allowed: true });
    zone.leave();
    await frame();
    expect(s.panel.classList.contains("taking")).toBe(false);
    zone.drop(item, x, y, false);
    expect(s.run).toHaveBeenCalledExactlyOnceWith("task.setGoal", { taskIds: ["w1", "w2"], goalId: YT });
  });

  it("this goal's own step, a done task or a step dragged off this page is refused and changes nothing", async () => {
    const s = await mount();
    const { x, y } = centre(s.panel);
    for (const item of [{ kind: "task", id: "s5" }, { kind: "task", id: "s1" }, { kind: "task", id: "w1", offGoal: true }] as DragItem[]) {
      const zone = s.zones.at(item, x, y)!;
      expect(zone.over(item, x, y, false)).toEqual({ allowed: false });
      await frame();
      expect(s.panel.classList.contains("taking")).toBe(false);
      zone.drop(item, x, y, false);
    }
    expect(s.run).not.toHaveBeenCalled();
  });

  it("unmounted, the page's zone is gone", async () => {
    const s = await mount();
    const { x, y } = centre(s.panel);
    s.screen.unmount();
    expect(s.zones.at({ kind: "task", id: "w1" }, x, y)).toBeUndefined();
  });
});

describe("Steps, a step dragged out", () => {
  const pointer = (type: string, x: number, y: number, o: PointerEventInit = {}) =>
    new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 1, isPrimary: true, pointerType: "mouse", button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y, ...o });
  /** A zone over a fixed corner of the page (stands in for the sidebar's list). */
  function fakeZone(zones: DropZones<DragItem>) {
    const el = document.createElement("div");
    Object.assign(el.style, { position: "fixed", right: "0", top: "0", width: "40px", height: "40px" });
    document.body.append(el);
    const zone = { ghost: "source", element: () => el, accepts: (item: DragItem) => item.kind === "task", over: vi.fn(() => ({ allowed: true })), leave: vi.fn(), drop: vi.fn() } satisfies DropZone<DragItem>;
    const off = zones.register(zone);
    return { zone, el, dispose: () => (off(), el.remove()) };
  }
  /** Presses `id`'s title and moves to the zone's centre in steps, a frame each; returns the release. */
  async function dragTo(panel: HTMLElement, id: string, to: Element, o: PointerEventInit = {}) {
    const { x, y } = centre(to);
    return dragToPoint(panel, id, x, y, o);
  }
  async function dragToPoint(panel: HTMLElement, id: string, x: number, y: number, o: PointerEventInit = {}) {
    const from = panel.querySelector<HTMLElement>(`[data-task-id="${id}"] [data-drag-handle]`)!;
    const r = from.getBoundingClientRect();
    const sx = r.left + 10;
    const sy = r.top + r.height / 2;
    from.dispatchEvent(pointer("pointerdown", sx, sy, o));
    for (let i = 1; i <= 6; i++) {
      window.dispatchEvent(pointer("pointermove", sx + ((x - sx) * i) / 6, sy + ((y - sy) * i) / 6, o));
      await frame();
    }
    return async () => {
      window.dispatchEvent(pointer("pointerup", x, y, o));
      await frame();
    };
  }

  it("an open step is handed to the zone under the pointer as an offGoal task, faded at its place meanwhile", async () => {
    const s = await mount();
    const f = fakeZone(s.zones);
    const release = await dragTo(s.panel, "s5", f.el);
    expect(f.zone.over).toHaveBeenCalledWith({ kind: "task", id: "s5", offGoal: true }, expect.any(Number), expect.any(Number), false);
    expect(s.panel.querySelector('[data-task-id="s5"]')!.classList.contains("lifted")).toBe(true);
    await release();
    expect(f.zone.drop).toHaveBeenCalledExactlyOnceWith({ kind: "task", id: "s5", offGoal: true }, expect.any(Number), expect.any(Number), false);
    expect(s.panel.querySelector('[data-task-id="s5"]')!.classList.contains("lifted")).toBe(false);
    f.dispose();
  });

  it("with ⌥ the hand-off is a copy, the rows show the copy pointer and the step is not faded", async () => {
    const s = await mount();
    const f = fakeZone(s.zones);
    const release = await dragTo(s.panel, "s5", f.el, { altKey: true });
    expect(s.panel.querySelector('[data-task-id="s5"]')!.classList.contains("lifted")).toBe(false);
    expect(getComputedStyle(s.panel.querySelector(".todo .rows")!).cursor).toMatch(/copy$/);
    await release();
    expect(f.zone.drop).toHaveBeenCalledExactlyOnceWith({ kind: "task", id: "s5", offGoal: true }, expect.any(Number), expect.any(Number), true);
    f.dispose();
  });

  it("a done step does not drag", async () => {
    const s = await mount();
    const f = fakeZone(s.zones);
    const release = await dragTo(s.panel, "s1", f.el);
    await release();
    expect(f.zone.over).not.toHaveBeenCalled();
    expect(f.zone.drop).not.toHaveBeenCalled();
    f.dispose();
  });

  /** A point a quarter into `id`'s row (`f` of its height). */
  const into = (panel: HTMLElement, id: string, f: number) => {
    const r = panel.querySelector(`[data-task-id="${id}"]`)!.getBoundingClientRect();
    return { x: r.left + 40, y: r.top + r.height * f };
  };
  const openOrder = (panel: HTMLElement) => stepTitles(panel).filter((id) => id === "s4" || id === "s5" || id === "w1");

  it("within the rows an open step moves among the open ones: the line on the way, one task.orderStep, one undo", async () => {
    const s = await mount();
    s.commands.run("task.setGoal", { taskIds: ["w1"], goalId: YT });
    await frame();
    expect(openOrder(s.panel)).toEqual(["s4", "s5", "w1"]);
    s.run.mockClear();
    const p = into(s.panel, "s4", 0.2);
    const release = await dragToPoint(s.panel, "w1", p.x, p.y);
    const line = s.panel.querySelector<HTMLElement>(".rows .line");
    expect(line).not.toBeNull();
    const top = s.panel.querySelector('[data-task-id="s4"]')!.getBoundingClientRect().top;
    expect(Math.abs(line!.getBoundingClientRect().top + 1 - top)).toBeLessThan(2); // at the first row's top
    await release();
    expect(s.run).toHaveBeenCalledExactlyOnceWith("task.orderStep", { id: "w1", goalId: YT, after: null });
    expect(s.panel.querySelector(".rows .line")).toBeNull();
    await frame();
    expect(openOrder(s.panel)).toEqual(["w1", "s4", "s5"]);
    s.commands.undo();
    await frame();
    expect(openOrder(s.panel)).toEqual(["s4", "s5", "w1"]);
  });

  it("below the open steps it goes after the last one; at its own place, and over the done column, no line and no command", async () => {
    const s = await mount();
    s.run.mockClear();
    const own = into(s.panel, "s5", 0.5);
    let release = await dragToPoint(s.panel, "s5", own.x, own.y);
    expect(s.panel.querySelector(".rows .line")).toBeNull();
    await release();
    const done = into(s.panel, "s1", 0.5);
    release = await dragToPoint(s.panel, "s4", done.x, done.y);
    expect(s.panel.querySelector(".rows .line")).toBeNull();
    await release();
    expect(s.run).not.toHaveBeenCalled();
    const below = into(s.panel, "s5", 0.9);
    release = await dragToPoint(s.panel, "s4", below.x, below.y);
    expect(s.panel.querySelector(".rows .line")).not.toBeNull();
    await release();
    expect(s.run).toHaveBeenCalledExactlyOnceWith("task.orderStep", { id: "s4", goalId: YT, after: "s5" });
    await frame();
    expect(openOrder(s.panel)).toEqual(["s5", "s4"]);
  });

  it("with ⌥ a drag within the rows lands nothing", async () => {
    const s = await mount();
    s.run.mockClear();
    const p = into(s.panel, "s4", 0.2);
    const release = await dragToPoint(s.panel, "s5", p.x, p.y, { altKey: true });
    expect(s.panel.querySelector(".rows .line")).toBeNull();
    await release();
    expect(s.run).not.toHaveBeenCalled();
  });
});
