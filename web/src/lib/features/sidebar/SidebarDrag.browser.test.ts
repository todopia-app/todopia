import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { ScheduleKind, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { type SelectionGroup, type SelectionItem } from "../../commands";
import { fakeView } from "../../../../test/commands-fixtures";
import { list, repeating, tag, task, taskTag } from "../../../../test/sync-fixtures";
import { frame, later, pointer, runsOf, selectedKeys, setup, slot, sweep, target, titleOf, todo, useSidebarHooks, wired } from "../../../../test/sidebar-harness";

useSidebarHooks();

describe("outside drops (subtask-drag spec): the task editor's subtasks through the sidebar's zone", () => {
  const family = () => [todo("p", "w", "a"), task("s1", { title: "s1", listId: "w", parentTaskId: "p", sortKey: "a", status: TaskStatus.TODO }), todo("q", "w", "b")];
  const item = { kind: "task", id: "s1" } as const;
  /** The zone under the middle of `key`'s row, a fraction `f` down it. */
  function over(s: Awaited<ReturnType<typeof setup>>, key: string, f: number) {
    const r = slot(key)!.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height * f;
    const zone = s.zones.at(item, x, y);
    return { zone, x, y };
  }

  it("draws the row indicator, takes the drop as one task.move and asks for the source's ghost", async () => {
    const s = await setup(family());
    const { zone, x, y } = over(s, "l:w", 0.5);
    expect(zone?.ghost).toBe("source");
    expect(zone!.over(item, x, y, false)).toEqual({ allowed: true });
    await frame();
    expect(target.querySelector(".inside")).not.toBeNull();
    zone!.drop(item, x, y, false);
    await frame();
    expect(s.run).toHaveBeenCalledWith("task.move", { id: "s1", listId: "w", parentId: null, index: 2 });
    expect(s.engine.tasks.get("s1")!.parentTaskId).toBe("");
    expect(target.querySelector(".inside, .line")).toBeNull();
  });

  it("works when the subtask has no row (its parent collapsed); leave clears the indicator", async () => {
    const view = fakeView();
    view.collapsed.add("p");
    const s = await setup(family(), { view });
    expect(slot("t:p")).not.toBeNull();
    expect(slot("t:s1")).toBeNull();
    const { zone, x, y } = over(s, "t:q", 0.1);
    expect(zone!.over(item, x, y, false)).toEqual({ allowed: true });
    await frame();
    expect(target.querySelector(".line")).not.toBeNull();
    zone!.leave();
    await frame();
    expect(target.querySelector(".line")).toBeNull();
    zone!.drop(item, x, y, false);
    expect(s.run).toHaveBeenCalledWith("task.move", { id: "s1", listId: "w", parentId: null, index: 1 });
  });

  it("refuses a done task, and takes nothing in the backlog", async () => {
    const s = await setup([...family(), task("d", { title: "d", listId: "w", parentTaskId: "p", sortKey: "b", status: TaskStatus.DONE })]);
    const r = slot("l:w")!.getBoundingClientRect();
    expect(s.zones.at({ kind: "task", id: "d" }, r.left + 5, r.top + 5)).toBeUndefined();
    expect(s.zones.at({ kind: "list", id: "w" }, r.left + 5, r.top + 5)).toBeUndefined();
    s.screen.unmount();
    const b = await setup([later("b1", "w", "a"), later("b2", "w", "b", "b1")], { mode: "backlog" });
    const br = b.scroller().getBoundingClientRect();
    expect(b.zones.at({ kind: "task", id: "b2" }, br.left + 5, br.top + 5)).toBeUndefined();
  });
});

describe("outside drops: a task dragged off the calendar (calendar-to-sidebar spec)", () => {
  const onDay = { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-18", endDate: "2026-11-18" };
  const item = (id: string) => ({ kind: "task", id, offCalendar: true }) as const;
  function over(s: Awaited<ReturnType<typeof setup>>, key: string, f: number, id: string) {
    const r = slot(key)!.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height * f;
    return { zone: s.zones.at(item(id), x, y), x, y };
  }

  it("a scheduled task (hidden, no row) dropped on a list loses its date and lands there: one task.unscheduleTo", async () => {
    const s = await setup([todo("a", "w", "a"), task("c", { title: "c", listId: "inbox", sortKey: "a", status: TaskStatus.TODO, ...onDay })]);
    expect(slot("t:c")).toBeNull(); // hidden as scheduled
    const { zone, x, y } = over(s, "l:w", 0.5, "c");
    expect(zone!.over(item("c"), x, y, false)).toEqual({ allowed: true });
    await frame();
    expect(target.querySelector(".inside")).not.toBeNull();
    zone!.drop(item("c"), x, y, false);
    await frame();
    expect(s.run).toHaveBeenCalledExactlyOnceWith("task.unscheduleTo", { id: "c", to: { kind: "task-move", listId: "w", parentTaskId: null, index: 1 } });
    expect(s.engine.tasks.get("c")).toMatchObject({ listId: "w", scheduleKind: ScheduleKind.NONE });
    expect(slot("t:c")).not.toBeNull();
  });

  it("hidden as scheduled and dropped on its own list, it lands at that list's end (it was in no count)", async () => {
    const s = await setup([todo("a", "w", "a"), task("c", { title: "c", listId: "w", sortKey: "b", status: TaskStatus.TODO, ...onDay })]);
    const { zone, x, y } = over(s, "l:w", 0.5, "c");
    expect(zone!.over(item("c"), x, y, false)).toEqual({ allowed: true });
    zone!.drop(item("c"), x, y, false);
    expect(s.run).toHaveBeenCalledExactlyOnceWith("task.unscheduleTo", { id: "c", to: { kind: "task-move", listId: "w", parentTaskId: null, index: 1 } });
    expect(s.engine.tasks.get("c")).toMatchObject({ listId: "w", scheduleKind: ScheduleKind.NONE, sortKey: "b" });
  });

  it("dropped on its own row (scheduled tasks shown) it only loses its date", async () => {
    const s = await setup([task("c", { title: "c", listId: "w", sortKey: "a", status: TaskStatus.TODO, ...onDay })], { view: fakeView({ hideScheduled: false }) });
    const { zone, x, y } = over(s, "t:c", 0.5, "c");
    expect(zone!.over(item("c"), x, y, false)).toEqual({ allowed: true });
    zone!.drop(item("c"), x, y, false);
    expect(s.engine.tasks.get("c")).toMatchObject({ listId: "w", scheduleKind: ScheduleKind.NONE, sortKey: "a" });
  });

  it("a repeating task and a done one are blocked and their drops do nothing", async () => {
    const s = await setup([todo("a", "w", "a"), repeating("r", "FREQ=DAILY", "2026-11-18", { title: "r", listId: "inbox", sortKey: "b" }), task("d", { title: "d", listId: "inbox", sortKey: "c", status: TaskStatus.DONE, ...onDay })]);
    const { zone, x, y } = over(s, "l:w", 0.5, "r");
    expect(zone!.over(item("r"), x, y, false)).toEqual({ allowed: false });
    await frame();
    expect(target.querySelector(".list.blocked")).not.toBeNull();
    zone!.drop(item("r"), x, y, false);
    const done = over(s, "l:w", 0.5, "d");
    expect(done.zone).toBe(zone); // any live task is taken: a release over the list never lands back on the calendar
    expect(done.zone!.over(item("d"), done.x, done.y, false)).toEqual({ allowed: false });
    await frame();
    expect(target.querySelector(".list.blocked")).not.toBeNull();
    done.zone!.drop(item("d"), done.x, done.y, false);
    expect(s.run).not.toHaveBeenCalledWith("task.unscheduleTo", expect.anything());
    expect(s.engine.tasks.get("r")!.rrule).toBe("FREQ=DAILY");
  });
});

describe("outside drops: a step dragged off a goal page (ADR 0069)", () => {
  const item = (id: string) => ({ kind: "task", id, offGoal: true }) as const;
  const step = (id: string, listId: string, sortKey: string, goalId = "g") => task(id, { title: id, listId, sortKey, status: TaskStatus.TODO, goalId });
  function over(s: Awaited<ReturnType<typeof setup>>, key: string, f: number, id: string) {
    const r = slot(key)!.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height * f;
    return { zone: s.zones.at(item(id), x, y), x, y };
  }

  it("a step dropped on another list lands there and leaves its goal: one task.unlinkGoalTo, one undo", async () => {
    const s = await setup([todo("a", "w", "a"), step("c", "inbox", "a")]);
    const { zone, x, y } = over(s, "l:w", 0.5, "c");
    expect(zone!.over(item("c"), x, y, false)).toEqual({ allowed: true });
    await frame();
    expect(target.querySelector(".inside")).not.toBeNull();
    s.run.mockClear();
    zone!.drop(item("c"), x, y, false);
    expect(s.run).toHaveBeenCalledExactlyOnceWith("task.unlinkGoalTo", { id: "c", to: { kind: "task-move", listId: "w", parentTaskId: null, index: 1 } });
    expect(s.engine.tasks.get("c")).toMatchObject({ listId: "w", goalId: "" });
    s.commands.undo();
    expect(s.engine.tasks.get("c")).toMatchObject({ listId: "inbox", goalId: "g", sortKey: "a" });
  });

  it("dropped on its own row it only leaves its goal", async () => {
    const s = await setup([step("c", "w", "a")]);
    const { zone, x, y } = over(s, "t:c", 0.5, "c");
    expect(zone!.over(item("c"), x, y, false)).toEqual({ allowed: true });
    zone!.drop(item("c"), x, y, false);
    expect(s.engine.tasks.get("c")).toMatchObject({ listId: "w", sortKey: "a", goalId: "" });
  });

  it("with ⌥ it is a plain copy: the step stays on its goal", async () => {
    const s = await setup([todo("a", "w", "a"), step("c", "inbox", "a")]);
    const { zone, x, y } = over(s, "l:w", 0.5, "c");
    expect(zone!.over(item("c"), x, y, true)).toEqual({ allowed: true });
    s.run.mockClear();
    zone!.drop(item("c"), x, y, true);
    expect(s.run).not.toHaveBeenCalledWith("task.unlinkGoalTo", expect.anything());
    await expect.poll(() => [...s.engine.tasks.values()].filter((t) => t.title === "c").length).toBe(2);
    expect(s.engine.tasks.get("c")).toMatchObject({ listId: "inbox", goalId: "g" });
  });

  it("a task no longer on a goal is blocked and its drop does nothing", async () => {
    const s = await setup([todo("a", "w", "a"), step("c", "inbox", "a", "")]);
    const { zone, x, y } = over(s, "l:w", 0.5, "c");
    expect(zone!.over(item("c"), x, y, false)).toEqual({ allowed: false });
    await frame();
    expect(target.querySelector(".list.blocked")).not.toBeNull();
    s.run.mockClear();
    zone!.drop(item("c"), x, y, false);
    expect(s.run).not.toHaveBeenCalled();
    expect(s.engine.tasks.get("c")!.listId).toBe("inbox");
  });
});

// The completion moment in the sidebar (spec 2026-11-18 §1 "Occurrences"): completing a series flips nothing in its row,
// so its box flashes while the series id is celebrating; the done copy's row and a plain task's play no second moment.

describe("Sidebar, closed subtasks shown (owner 2026-11-24)", () => {
  const family = () => [
    todo("p", "w", "a"),
    task("c1", { title: "c1", listId: "w", parentTaskId: "p", sortKey: "a", status: TaskStatus.DONE }),
    task("c2", { title: "c2", listId: "w", parentTaskId: "p", sortKey: "b", status: TaskStatus.TODO }),
    task("c3", { title: "c3", listId: "w", parentTaskId: "p", sortKey: "c", status: TaskStatus.TODO }),
  ];
  const keys = () => [...target.querySelectorAll<HTMLElement>(".slot[data-task-id]")].map((el) => el.dataset.key);

  it("a closed subtask has its row under its parent and drags among its siblings: one task.move", async () => {
    const s = await setup(family());
    expect(keys()).toEqual(["t:p", "t:c1", "t:c2", "t:c3"]);
    const r = slot("t:c1")!.getBoundingClientRect();
    const H = r.height;
    const x = r.left + 60;
    titleOf("t:c1").dispatchEvent(pointer("pointerdown", x, r.top + 5));
    await sweep(x, r.top + 5, r.top + 2.9 * H); // c3's bottom quarter: after c3
    expect(slot("t:c1")!.classList.contains("lifted")).toBe(true);
    window.dispatchEvent(pointer("pointerup", x, r.top + 2.9 * H));
    await frame();
    expect(s.run).toHaveBeenCalledWith("task.move", { id: "c1", listId: "w", parentId: "p", index: 2 });
    expect(keys()).toEqual(["t:p", "t:c2", "t:c3", "t:c1"]);
  });

  it("an open subtask dropped above a closed one lands before it", async () => {
    const s = await setup(family());
    const r3 = slot("t:c3")!.getBoundingClientRect();
    const r1 = slot("t:c1")!.getBoundingClientRect();
    const x = r3.left + 60;
    titleOf("t:c3").dispatchEvent(pointer("pointerdown", x, r3.top + 5));
    await sweep(x, r3.top + 5, r1.top + 3);
    window.dispatchEvent(pointer("pointerup", x, r1.top + 3));
    await frame();
    expect(s.run).toHaveBeenCalledWith("task.move", { id: "c3", listId: "w", parentId: "p", index: 0 });
    expect(keys()).toEqual(["t:p", "t:c3", "t:c1", "t:c2"]);
  });

  it("with Hide completed subtasks the closed one has no row", async () => {
    await setup(family(), { hideCompletedSubtasks: true });
    expect(keys()).toEqual(["t:p", "t:c2", "t:c3"]);
  });
});

describe("Sidebar, drag makes room", () => {
  const slideOf = (key: string) => slot(key)!.style.translate;

  it("a task dragged down: it hides and its hole moves under the pointer, the rows between rise; the drop is one task.move with no slide left", async () => {
    const s = await setup([todo("a1", "w", "a"), todo("a2", "w", "b"), todo("a3", "w", "c")]);
    const r = slot("t:a1")!.getBoundingClientRect();
    const H = r.height;
    const x = r.left + 40;
    titleOf("t:a1").dispatchEvent(pointer("pointerdown", x, r.top + 5));
    await sweep(x, r.top + 5, r.top + 2.9 * H); // a3's bottom quarter: after a3
    expect(slot("t:a1")!.classList.contains("lifted")).toBe(true);
    expect(slideOf("t:a2")).toBe(`0px -${H}px`);
    expect(slideOf("t:a3")).toBe(`0px -${H}px`);
    const gap = target.querySelector<HTMLElement>(".gap")!;
    expect(gap).not.toBeNull();
    expect(Math.round(gap.getBoundingClientRect().height)).toBe(Math.round(H));
    expect(target.querySelector(".line")).toBeNull();
    s.run.mockClear();
    // the free row opens right under the pointer
    expect(Math.abs(gap.getBoundingClientRect().top - (r.top + 2 * H))).toBeLessThan(2);
    window.dispatchEvent(pointer("pointerup", x, r.top + 2.9 * H));
    await frame();
    expect(s.run).toHaveBeenCalledWith("task.move", { id: "a1", listId: "w", parentId: null, index: 2 });
    expect([...target.querySelectorAll<HTMLElement>(".slot")].filter((el) => el.style.translate !== "")).toEqual([]);
    expect(target.querySelector(".lifted, .gap")).toBeNull();
    expect([...target.querySelectorAll<HTMLElement>(".slot[data-task-id]")].map((el) => el.dataset.key)).toEqual(["t:a2", "t:a3", "t:a1"]);
  });

  it("a task dragged up above the first: the rows above it slide down to open the free row", async () => {
    const s = await setup([todo("a1", "w", "a"), todo("a2", "w", "b"), todo("a3", "w", "c")]);
    const r3 = slot("t:a3")!.getBoundingClientRect();
    const r1 = slot("t:a1")!.getBoundingClientRect();
    const x = r3.left + 40;
    titleOf("t:a3").dispatchEvent(pointer("pointerdown", x, r3.top + 5));
    await sweep(x, r3.top + 5, r1.top + 3);
    expect(slideOf("t:a1")).toBe(`0px ${r1.height}px`);
    expect(slideOf("t:a2")).toBe(`0px ${r1.height}px`);
    window.dispatchEvent(pointer("pointerup", x, r1.top + 3));
    await frame();
    expect(s.run).toHaveBeenCalledWith("task.move", { id: "a3", listId: "w", parentId: null, index: 0 });
  });

  it("a list lifts with its rows: dragging Work hides its tasks too; nesting leaves the hole in place and slides nothing", async () => {
    const s = await setup([todo("a1", "w", "a")]);
    const r = slot("l:w")!.getBoundingClientRect();
    const name = slot("l:w")!.querySelector<HTMLElement>("button.name")!.getBoundingClientRect();
    const x = name.left + 10;
    slot("l:w")!.querySelector<HTMLElement>("button.name")!.dispatchEvent(pointer("pointerdown", x, r.top + 5));
    await sweep(x, r.top + 5, r.top - r.height / 2); // into the Inbox row's middle: inside it
    expect(s.scroller().classList.contains("dragging")).toBe(true);
    expect(slot("l:w")!.classList.contains("lifted")).toBe(true);
    expect(slot("t:a1")!.classList.contains("lifted")).toBe(true);
    expect(target.querySelector(".gap")).toBeNull();
    expect([...target.querySelectorAll<HTMLElement>(".slot")].filter((el) => el.style.translate !== "")).toEqual([]);
    window.dispatchEvent(pointer("pointerup", x, r.top - r.height / 2));
    await frame();
  });
});

describe("Sidebar, group drag (multi-selection spec §7, R10)", () => {
  const pick = (id: string, key = `t:${id}`): SelectionItem => ({ id, surface: "sidebar", key });
  const fromCalendar = (id: string, occurrence?: string): SelectionItem => ({ id, surface: "calendar", ...(occurrence === undefined ? {} : { occurrence }) });
  const setOf = (...items: SelectionItem[]): SelectionGroup => ({ items, ids: new Set(items.map((i) => i.id)) });
  const ghost = () => document.querySelector<HTMLElement>("[data-drag-ghost]");
  const badge = () => ghost()?.querySelector<HTMLElement>("[data-drag-count]") ?? null;
  const taskKeys = () => [...target.querySelectorAll<HTMLElement>(".slot[data-task-id]")].sort((a, b) => a.offsetTop - b.offsetTop).map((el) => el.dataset.key);
  const y = (key: string, f: number) => {
    const r = slot(key)!.getBoundingClientRect();
    return r.top + r.height * f;
  };
  /** Presses `key`'s title and drags it to `to` (viewport y): the x the drag runs at. */
  async function grab(key: string, to: number) {
    const r = slot(key)!.getBoundingClientRect();
    const x = r.left + 40;
    titleOf(key).dispatchEvent(pointer("pointerdown", x, r.top + 5));
    await sweep(x, r.top + 5, to);
    return x;
  }
  async function release(x: number, at: number) {
    window.dispatchEvent(pointer("pointerup", x, at));
    await frame();
  }
  const work = () => [todo("i1", "inbox", "a"), todo("i2", "inbox", "b"), todo("w1", "w", "a"), todo("w2", "w", "b"), todo("w3", "w", "c"), todo("w4", "w", "d")];

  it('dragging a member drags the set: the ghost shows the grabbed row and the badge "3"', async () => {
    await setup(work(), { group: setOf(pick("i1"), pick("w2"), pick("w4")) });
    const to = y("t:w1", 0.5);
    const x = await grab("t:w2", y("t:w2", 0.2) - 40);
    expect(ghost()?.textContent).toContain("w2");
    expect(badge()?.textContent?.trim()).toBe("3");
    // The grabbed row lifts out; the other members' rows dim.
    expect(slot("t:w2")!.classList.contains("lifted")).toBe(true);
    expect(slot("t:i1")!.classList.contains("dragged")).toBe(true);
    expect(slot("t:w4")!.classList.contains("dragged")).toBe(true);
    expect(slot("t:w3")!.classList.contains("dragged")).toBe(false);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await release(x, to);
    expect(ghost()).toBeNull();
  });

  it("a drop between two rows lands the three in row order with one task.move {items}; one ⌘Z restores", async () => {
    // Selected in another order than the rows: the drop takes the rows' (spec §7).
    const s = await setup(work(), { group: setOf(pick("w4"), pick("i1"), pick("w2")) });
    const before = taskKeys();
    const at = y("t:w1", 0.9); // after w1
    const x = await grab("t:w4", at);
    s.run.mockClear();
    await release(x, at);
    expect(s.run.mock.calls).toEqual([["task.move", { items: [{ id: "i1" }, { id: "w2" }, { id: "w4" }], listId: "w", parentId: null, index: 1 }]]);
    expect(taskKeys()).toEqual(["t:i2", "t:w1", "t:i1", "t:w2", "t:w4", "t:w3"]);
    s.commands.undo();
    await frame();
    expect(taskKeys()).toEqual(before);
  });

  it("onto a priority group runs one task.setPriority {items}", async () => {
    const tasks = [todo("i1", "inbox", "a"), todo("w1", "w", "a"), task("w2", { title: "w2", listId: "w", sortKey: "b", status: TaskStatus.TODO, priority: 3 }), todo("w3", "w", "c")];
    const s = await setup(tasks, { view: fakeView({ groupBy: "priority" }), group: setOf(pick("w3"), pick("i1")) });
    const at = y("g:p3", 0.5);
    const x = await grab("t:i1", at);
    s.run.mockClear();
    await release(x, at);
    // Row order inside "None": the Inbox's task before Work's.
    expect(s.run.mock.calls).toEqual([["task.setPriority", { items: [{ id: "i1" }, { id: "w3" }], priority: 3 }]]);
    expect([s.engine.tasks.get("i1")!.priority, s.engine.tasks.get("w3")!.priority, s.engine.tasks.get("w1")!.priority]).toEqual([3, 3, 0]);
  });

  it("Tag mode: each member leaves its own row's tag; a rowless member in Tag mode gains the tag and loses none", async () => {
    // A tag link's id is the UUIDv5 of the pair: real UUIDs here.
    const id = (n: number) => `01900000-0000-7000-8000-00000000000${n}`;
    const [X, Y, Z, G1, G2, G3] = [1, 2, 3, 4, 5, 6].map(id) as [string, string, string, string, string, string];
    const tags = [tag(G1, { name: "alpha", sortKey: "a" }), tag(G2, { name: "beta", sortKey: "b" }), tag(G3, { name: "gamma", sortKey: "c" })];
    const dated = task(Z, { title: "z", listId: "w", sortKey: "c", status: TaskStatus.TODO, scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" });
    const s = await setup([task(X, { title: "x", listId: "w", sortKey: "a", status: TaskStatus.TODO }), task(Y, { title: "y", listId: "w", sortKey: "b", status: TaskStatus.TODO }), dated], {
      view: fakeView({ groupBy: "tag" }),
      tags,
      taskTags: [taskTag(X, G1), taskTag(Y, G1), taskTag(Y, G2), taskTag(Z, G1)],
      // y picked on its beta row; z (hidden as scheduled) picked on the calendar.
      group: setOf(pick(X, `t:${G1}:${X}`), pick(Y, `t:${G2}:${Y}`), fromCalendar(Z)),
    });
    expect(slot(`t:${G1}:${Z}`)).toBeNull();
    const at = y(`g:t:${G3}`, 0.5);
    const x = await grab(`t:${G1}:${X}`, at);
    s.run.mockClear();
    await release(x, at);
    expect(s.run.mock.calls).toEqual([
      ["task.retag", { items: [{ id: X, from: G1 }, { id: Y, from: G2 }, { id: Z, from: null }], to: G3 }],
    ]);
    const tagsOf = (t: string) => s.engine.tagsOf(t).map((l) => l.tagId).sort();
    expect([tagsOf(X), tagsOf(Y), tagsOf(Z)]).toEqual([[G3], [G1, G3], [G1, G3]]);
  });

  it("a hidden scheduled member moves with the drop (D18); an occurrence stands for its series", async () => {
    const dated = task("d1", { title: "d1", listId: "w", sortKey: "c", status: TaskStatus.TODO, scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-17", endDate: "2026-11-17" });
    const series = repeating("rep", "FREQ=DAILY", "2026-11-16", { title: "rep", listId: "w", sortKey: "d" });
    const s = await setup([todo("i1", "inbox", "a"), todo("w1", "w", "a"), todo("w2", "w", "b"), dated, series], {
      group: setOf(fromCalendar("rep", "2026-11-19"), pick("w2"), fromCalendar("d1"), fromCalendar("rep", "2026-11-18")),
    });
    expect(slot("t:d1")).toBeNull();
    expect(slot("t:rep")).toBeNull();
    const at = y("l:inbox", 0.5);
    const x = await grab("t:w2", at);
    s.run.mockClear();
    await release(x, at);
    expect(s.run.mock.calls).toEqual([["task.move", { items: [{ id: "w2" }, { id: "d1" }, { id: "rep" }], listId: "inbox", parentId: null, index: Number.MAX_SAFE_INTEGER }]]);
    expect(["w2", "d1", "rep", "w1"].map((id) => s.engine.tasks.get(id)!.listId)).toEqual(["inbox", "inbox", "inbox", "w"]);
  });

  it("the set is still selected after a group drop (the drag's click is swallowed)", async () => {
    const mod = { modifiers: ["ControlOrMeta" as const] };
    const s = await setup(work(), { live: true });
    await userEvent.click(titleOf("t:w1"), mod);
    await userEvent.click(titleOf("t:w3"), mod);
    await userEvent.click(titleOf("t:i2"), mod);
    await frame();
    expect(wired!.ids()).toEqual(["w1", "w3", "i2*"]);
    const at = y("l:inbox", 0.5);
    const x = await grab("t:w3", at);
    s.run.mockClear();
    window.dispatchEvent(pointer("pointerup", x, at));
    // The browser's click after the release, at the pointer (same task).
    (document.elementFromPoint(x, at) ?? document.body).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: at }));
    await frame();
    await frame();
    expect(runsOf(s.run, "task.move")).toHaveLength(1);
    expect(wired!.ids()).toEqual(["w1", "w3", "i2*"]);
    await expect.poll(() => selectedKeys().sort()).toEqual(["t:i2", "t:w1", "t:w3"]);
  });

  it.each(["touch", "pen"] as const)("a %s drag of a member moves only that row: group drags are mouse-only (ADR 0023)", async (pointerType) => {
    const s = await setup(work(), { group: setOf(pick("i1"), pick("w2"), pick("w4")) });
    const at = y("t:w1", 0.9);
    const r = slot("t:w4")!.getBoundingClientRect();
    const x = r.left + 40;
    const o = { pointerType, pointerId: 7 };
    titleOf("t:w4").dispatchEvent(pointer("pointerdown", x, r.top + 5, o));
    // A touch drags after the hold (300 ms); a pen past the threshold, as a mouse.
    if (pointerType === "touch") await new Promise((done) => setTimeout(done, 350));
    await sweep(x, r.top + 5, at, o);
    expect(ghost()?.textContent).toContain("w4");
    expect(badge()).toBeNull();
    expect(slot("t:i1")!.classList.contains("dragged")).toBe(false);
    expect(slot("t:w2")!.classList.contains("dragged")).toBe(false);
    s.run.mockClear();
    window.dispatchEvent(pointer("pointerup", x, at, o));
    await frame();
    // One single-task move (a touch's drop point sits above the finger: its index is the drag's own).
    expect(s.run.mock.calls).toEqual([["task.move", { id: "w4", listId: "w", parentId: null, index: expect.any(Number) }]]);
    expect(["i1", "w2"].map((id) => s.engine.tasks.get(id)!.sortKey)).toEqual(["a", "b"]);
  });

  it("dragging a non-member drags it alone", async () => {
    const s = await setup(work(), { group: setOf(pick("i1"), pick("w2")) });
    const at = y("t:w1", 0.9);
    const x = await grab("t:w3", at);
    expect(badge()).toBeNull();
    expect(slot("t:i1")!.classList.contains("dragged")).toBe(false);
    s.run.mockClear();
    await release(x, at);
    expect(s.run.mock.calls).toEqual([["task.move", { id: "w3", listId: "w", parentId: null, index: 1 }]]);
  });
});

// ⌥ makes a mouse drag of a row a copy (duplicate spec §6.3, R12): the drop is one `task.duplicate {items, to}` with the
// move's target, the originals stay (not dimmed, not lifted), a gap of one row opens at the line, the list shows the copy pointer.
describe("Sidebar, ⌥-drag copies (duplicate spec §6.3)", () => {
  const alt = { altKey: true };
  const pick = (id: string, key = `t:${id}`): SelectionItem => ({ id, surface: "sidebar", key });
  const setOf = (...items: SelectionItem[]): SelectionGroup => ({ items, ids: new Set(items.map((i) => i.id)) });
  const ghost = () => document.querySelector<HTMLElement>("[data-drag-ghost]");
  const badge = () => ghost()?.querySelector<HTMLElement>("[data-drag-count]")?.textContent?.trim() ?? null;
  const y = (key: string, f: number) => {
    const r = slot(key)!.getBoundingClientRect();
    return r.top + r.height * f;
  };
  /** Presses `key`'s title with ⌥ (or without) and drags to `to` (viewport y): the x the drag runs at. */
  async function grab(key: string, to: number, o: PointerEventInit = alt) {
    const r = slot(key)!.getBoundingClientRect();
    const x = r.left + 40;
    titleOf(key).dispatchEvent(pointer("pointerdown", x, r.top + 5, o));
    await sweep(x, r.top + 5, to, o);
    return x;
  }
  async function release(x: number, at: number, o: PointerEventInit = alt) {
    window.dispatchEvent(pointer("pointerup", x, at, o));
    await frame();
  }
  const key = (type: "keydown" | "keyup") => window.dispatchEvent(new KeyboardEvent(type, { key: "Alt", altKey: type === "keydown", bubbles: true, cancelable: true }));
  const titlesIn = (s: Awaited<ReturnType<typeof setup>>, listId: string) =>
    [...s.engine.tasks.values()].filter((t) => t.listId === listId && !t.deletedAt).sort((a, b) => (a.sortKey < b.sortKey ? -1 : 1)).map((t) => t.title);
  const work = () => [todo("i1", "inbox", "a"), todo("w1", "w", "a"), todo("w2", "w", "b"), todo("w3", "w", "c"), todo("w4", "w", "d")];

  it("⌥-drop of a row after another row creates a copy there; the original stays and is not dimmed; the ghost has no badge", async () => {
    const s = await setup([todo("a1", "w", "a"), todo("a2", "w", "b"), todo("a3", "w", "c")]);
    const at = y("t:a3", 0.9);
    const x = await grab("t:a1", at);
    expect(badge()).toBeNull();
    expect(slot("t:a1")!.classList.contains("dragged")).toBe(false);
    expect(slot("t:a1")!.classList.contains("lifted")).toBe(false);
    s.run.mockClear();
    await release(x, at);
    expect(runsOf(s.run, "task.duplicate")).toEqual([["task.duplicate", { items: [{ id: "a1" }], to: { kind: "task-move", listId: "w", parentTaskId: null, index: 3 } }]]);
    expect(runsOf(s.run, "task.move")).toEqual([]);
    await expect.poll(() => titlesIn(s, "w")).toEqual(["a1", "a2", "a3", "a1"]);
    expect(s.engine.tasks.get("a1")).toMatchObject({ listId: "w", sortKey: "a" });
  });

  it("while copying nothing is lifted: a gap of one row opens at the line, the rows below slide down", async () => {
    await setup([todo("a1", "w", "a"), todo("a2", "w", "b"), todo("a3", "w", "c")]);
    const H = slot("t:a1")!.getBoundingClientRect().height;
    const x = await grab("t:a1", y("t:a2", 0.9)); // after a2: before a3
    expect(target.querySelector(".lifted")).toBeNull();
    const gap = target.querySelector<HTMLElement>(".gap")!;
    expect(Math.round(gap.getBoundingClientRect().height)).toBe(Math.round(H));
    expect(slot("t:a1")!.style.translate).toBe("");
    expect(slot("t:a2")!.style.translate).toBe("");
    expect(slot("t:a3")!.style.translate).toBe(`0px ${H}px`);
    await release(x, y("t:a2", 0.9));
  });

  it("⌥-drop of two members between rows lands A′, B′ there, the originals in place; one ⌘Z removes both", async () => {
    const s = await setup(work(), { group: setOf(pick("w1"), pick("w3")) });
    const at = y("t:w4", 0.9);
    const x = await grab("t:w1", at);
    expect(badge()).toBe("2");
    expect(slot("t:w3")!.classList.contains("dragged")).toBe(false);
    s.run.mockClear();
    await release(x, at);
    expect(runsOf(s.run, "task.duplicate")).toEqual([
      ["task.duplicate", { items: [{ id: "w1", from: null }, { id: "w3", from: null }], to: { kind: "task-move", listId: "w", parentTaskId: null, index: 4 } }],
    ]);
    await expect.poll(() => titlesIn(s, "w")).toEqual(["w1", "w2", "w3", "w4", "w1", "w3"]);
    s.commands.undo();
    await expect.poll(() => titlesIn(s, "w")).toEqual(["w1", "w2", "w3", "w4"]);
  });

  it("⌥-drop onto a priority group copies with that priority; the original keeps its own", async () => {
    const tasks = [todo("i1", "inbox", "a"), task("w2", { title: "w2", listId: "w", sortKey: "b", status: TaskStatus.TODO, priority: 3 })];
    const s = await setup(tasks, { view: fakeView({ groupBy: "priority" }) });
    const at = y("g:p3", 0.5);
    const x = await grab("t:i1", at);
    s.run.mockClear();
    await release(x, at);
    expect(runsOf(s.run, "task.duplicate")).toEqual([["task.duplicate", { items: [{ id: "i1" }], to: { kind: "task-priority", priority: 3 } }]]);
    await expect.poll(() => [...s.engine.tasks.values()].filter((t) => t.title === "i1").map((t) => t.priority).sort()).toEqual([0, 3]);
  });

  it("⌥-drop onto a tag group: the copy has the target tag and not the source row's", async () => {
    const id = (n: number) => `01900000-0000-7000-8000-00000000000${n}`;
    const [X, G1, G2] = [1, 2, 3].map(id) as [string, string, string];
    const s = await setup([task(X, { title: "x", listId: "w", sortKey: "a", status: TaskStatus.TODO })], {
      view: fakeView({ groupBy: "tag" }),
      tags: [tag(G1, { name: "alpha", sortKey: "a" }), tag(G2, { name: "beta", sortKey: "b" })],
      taskTags: [taskTag(X, G1)],
    });
    const at = y(`g:t:${G2}`, 0.5);
    const x = await grab(`t:${G1}:${X}`, at);
    s.run.mockClear();
    await release(x, at);
    expect(runsOf(s.run, "task.duplicate")).toEqual([["task.duplicate", { items: [{ id: X }], to: { kind: "task-retag", from: G1, to: G2 } }]]);
    await expect.poll(() => [...s.engine.tasks.values()].filter((t) => t.title === "x").length).toBe(2);
    const copy = [...s.engine.tasks.values()].find((t) => t.title === "x" && t.id !== X)!;
    expect(s.engine.tagsOf(copy.id).map((l) => l.tagId)).toEqual([G2]);
    expect(s.engine.tagsOf(X).map((l) => l.tagId)).toEqual([G1]);
  });

  it("⌥ on a list row drags a move: no badge, no copying class, its rows lift, the list moves, nothing is duplicated", async () => {
    // A second custom list, so moving one above the other is a legal move.
    const s = await setup([todo("a1", "h", "a")], { lists: [list("h", { name: "Home", sortKey: "c" })] });
    const r = slot("l:h")!.getBoundingClientRect();
    const to = slot("l:w")!.getBoundingClientRect().top + 3;
    const name = slot("l:h")!.querySelector<HTMLElement>("button.name")!;
    const x = name.getBoundingClientRect().left + 10;
    name.dispatchEvent(pointer("pointerdown", x, r.top + 5, alt));
    await sweep(x, r.top + 5, to, alt);
    expect(s.scroller().classList.contains("dragging")).toBe(true);
    expect(s.scroller().classList.contains("copying")).toBe(false);
    expect(badge()).toBeNull();
    expect(slot("l:h")!.classList.contains("lifted")).toBe(true);
    s.run.mockClear();
    await release(x, to);
    expect(runsOf(s.run, "task.duplicate")).toEqual([]);
    expect(runsOf(s.run, "list.move")).toEqual([["list.move", { id: "h", parentId: null, index: 0 }]]);
  });

  it("the list has .copying while ⌥ is held and loses it on the release of ⌥; the make-room switches with it", async () => {
    const s = await setup([todo("a1", "w", "a"), todo("a2", "w", "b")]);
    const at = y("t:a2", 0.9);
    const x = await grab("t:a1", at, {});
    expect(s.scroller().classList.contains("copying")).toBe(false);
    expect(slot("t:a1")!.classList.contains("lifted")).toBe(true);
    key("keydown");
    await frame();
    expect(s.scroller().classList.contains("copying")).toBe(true);
    expect(badge()).toBeNull();
    expect(slot("t:a1")!.classList.contains("lifted")).toBe(false);
    expect(slot("t:a1")!.classList.contains("dragged")).toBe(false);
    key("keyup");
    await frame();
    expect(s.scroller().classList.contains("copying")).toBe(false);
    expect(slot("t:a1")!.classList.contains("lifted")).toBe(true);
    await release(x, at, {});
  });

  it("a touch never copies, ⌥ or not", async () => {
    const s = await setup([todo("a1", "w", "a"), todo("a2", "w", "b")]);
    const r = slot("t:a1")!.getBoundingClientRect();
    const x = r.left + 40;
    const o = { pointerType: "touch", pointerId: 7, altKey: true };
    titleOf("t:a1").dispatchEvent(pointer("pointerdown", x, r.top + 5, o));
    await new Promise((done) => setTimeout(done, 350));
    await sweep(x, r.top + 5, y("t:a2", 0.9), o);
    expect(badge()).toBeNull();
    expect(s.scroller().classList.contains("copying")).toBe(false);
    s.run.mockClear();
    await release(x, y("t:a2", 0.9), o);
    expect(runsOf(s.run, "task.duplicate")).toEqual([]);
    expect(runsOf(s.run, "task.move")).toHaveLength(1);
  });
});

describe("Sidebar, a task handed over from the calendar with ⌥ (duplicate spec §6.4)", () => {
  const onDay = { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-18", endDate: "2026-11-18" };
  const item = (id: string) => ({ kind: "task", id, offCalendar: true }) as const;
  function over(s: Awaited<ReturnType<typeof setup>>, key: string, frac: number, id: string) {
    const r = slot(key)!.getBoundingClientRect();
    const x = r.left + 20;
    const y = r.top + r.height * frac;
    return { zone: s.zones.at(item(id), x, y), x, y };
  }

  it("a calendar task handed over with copy lands undated at the row; the original keeps its date", async () => {
    const s = await setup([todo("a", "w", "a"), task("c", { title: "c", listId: "inbox", sortKey: "a", status: TaskStatus.TODO, ...onDay })]);
    const { zone, x, y } = over(s, "l:w", 0.5, "c");
    expect(zone!.over(item("c"), x, y, true)).toEqual({ allowed: true });
    await frame();
    expect(target.querySelector(".inside")).not.toBeNull();
    s.run.mockClear();
    zone!.drop(item("c"), x, y, true);
    expect(s.run).toHaveBeenCalledExactlyOnceWith("task.duplicate", {
      items: [{ id: "c" }],
      to: { kind: "task-move", listId: "w", parentTaskId: null, index: 1, unschedule: true },
    });
    await expect.poll(() => [...s.engine.tasks.values()].filter((t) => t.title === "c").length).toBe(2);
    const copy = [...s.engine.tasks.values()].find((t) => t.title === "c" && t.id !== "c")!;
    expect(copy).toMatchObject({ listId: "w", scheduleKind: ScheduleKind.NONE });
    expect(s.engine.tasks.get("c")).toMatchObject({ listId: "inbox", scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-18" });
  });

  it("a repeating task handed over with copy is allowed; without ⌥ it stays blocked", async () => {
    const s = await setup([todo("a", "w", "a"), repeating("r", "FREQ=DAILY", "2026-11-18", { title: "r", listId: "inbox", sortKey: "b" })]);
    const { zone, x, y } = over(s, "l:w", 0.5, "r");
    expect(zone!.over(item("r"), x, y, false)).toEqual({ allowed: false });
    s.run.mockClear();
    zone!.drop(item("r"), x, y, false);
    expect(s.run).not.toHaveBeenCalled();
    expect(zone!.over(item("r"), x, y, true)).toEqual({ allowed: true });
    zone!.drop(item("r"), x, y, true);
    await expect.poll(() => [...s.engine.tasks.values()].filter((t) => t.title === "r").length).toBe(2);
    const copy = [...s.engine.tasks.values()].find((t) => t.title === "r" && t.id !== "r")!;
    expect(copy).toMatchObject({ listId: "w", scheduleKind: ScheduleKind.NONE, rrule: "" });
    expect(s.engine.tasks.get("r")!.rrule).toBe("FREQ=DAILY");
  });
});


describe("Sidebar, list group drag (ADR 0039)", () => {
  const ghost = () => document.querySelector<HTMLElement>("[data-drag-ghost]");
  const badge = () => ghost()?.querySelector<HTMLElement>("[data-drag-count]")?.textContent?.trim() ?? null;
  const lists = () => [list("h", { name: "Home", sortKey: "c" }), list("p", { name: "Play", sortKey: "d" }), list("q", { name: "Quiet", sortKey: "e" })];
  const y = (key: string, f: number) => {
    const r = slot(key)!.getBoundingClientRect();
    return r.top + r.height * f;
  };
  /** Presses a list's name and drags it to `to` (viewport y): the x the drag runs at. */
  async function grab(key: string, to: number, o: PointerEventInit = {}) {
    const r = slot(key)!.getBoundingClientRect();
    const name = slot(key)!.querySelector<HTMLElement>("[data-list-name]")!;
    const x = name.getBoundingClientRect().left + 10;
    name.dispatchEvent(pointer("pointerdown", x, r.top + 5, o));
    if (o.pointerType === "touch") await new Promise((done) => setTimeout(done, 350));
    await sweep(x, r.top + 5, to, o);
    return x;
  }

  it("a mouse drag of a selected list drags the set: the badge, the others dim, one list.move {ids} at the drop", async () => {
    const s = await setup([], { lists: lists(), listSet: new Set(["q", "h", "p"]) });
    const at = y("l:w", 0.1); // above Work
    const x = await grab("l:p", at);
    expect(ghost()?.textContent).toContain("Play");
    expect(badge()).toBe("3");
    expect(slot("l:p")!.classList.contains("lifted")).toBe(true);
    expect(slot("l:h")!.classList.contains("dragged")).toBe(true);
    expect(slot("l:q")!.classList.contains("dragged")).toBe(true);
    expect(slot("l:w")!.classList.contains("dragged")).toBe(false);
    s.run.mockClear();
    window.dispatchEvent(pointer("pointerup", x, at));
    await frame();
    // The set in tree order, whichever the order it was selected in.
    expect(runsOf(s.run, "list.move")).toEqual([["list.move", { ids: ["h", "p", "q"], parentId: null, index: 0 }]]);
    expect(ghost()).toBeNull();
    const order = [...s.engine.lists.values()].filter((l) => l.id !== "inbox").sort((m, n) => (m.sortKey < n.sortKey ? -1 : 1)).map((l) => l.id);
    expect(order).toEqual(["h", "p", "q", "w"]);
  });

  it("dragging a list outside the set drags it alone", async () => {
    const s = await setup([], { lists: lists(), listSet: new Set(["h", "p"]) });
    const at = y("l:w", 0.1);
    const x = await grab("l:q", at);
    expect(badge()).toBeNull();
    expect(slot("l:h")!.classList.contains("dragged")).toBe(false);
    s.run.mockClear();
    window.dispatchEvent(pointer("pointerup", x, at));
    await frame();
    expect(runsOf(s.run, "list.move")).toEqual([["list.move", { id: "q", parentId: null, index: 0 }]]);
  });

  it.each(["touch", "pen"] as const)("a %s drag of a member moves only that list: group drags are mouse-only", async (pointerType) => {
    const s = await setup([], { lists: lists(), listSet: new Set(["h", "p"]) });
    const at = y("l:w", 0.1);
    const o = { pointerType, pointerId: 7 };
    const x = await grab("l:p", at, o);
    expect(badge()).toBeNull();
    expect(slot("l:h")!.classList.contains("dragged")).toBe(false);
    s.run.mockClear();
    window.dispatchEvent(pointer("pointerup", x, at, o));
    await frame();
    expect(runsOf(s.run, "list.move")).toEqual([["list.move", { id: "p", parentId: null, index: expect.any(Number) }]]);
  });
});
