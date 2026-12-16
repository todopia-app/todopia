import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../ui/tokens.css";
import { TaskStatus, type Task } from "../../core/pb/todopia/sync/v1/entities_pb";
import type { Search, SearchResult } from "../../search";
import type { SyncEngine } from "../../sync";
import { mountGoalPage, youtubeSteps, YT } from "../../../../test/goal-page-harness";
import { list, task } from "../../../../test/sync-fixtures";

// The steps' field creates or links (goals spec §6.2, owner 2026-12-14): while it holds text the app's search offers
// open tasks of any list that are not this goal's steps yet; ↓ / ↑ pick one, Enter or a click links it
// (`task.setGoal`, one undo step); with none picked Enter creates a new step. The offers float as a menu does, so the
// page does not move, and flip over the field when the window has no room below.

afterEach(() => vi.restoreAllMocks());

const work = list("work", { name: "Work", color: "blue", sortKey: "B" });
const T = (id: string, title: string, over: Partial<Task> = {}) => task(id, { listId: "work", title, ...over });
/** Eight open "Thumbnail" tasks in Work plus the ones never offered: a step of this goal, done, won't do, a note. */
const thumbnails = () => [
  ...youtubeSteps(),
  ...Array.from({ length: 8 }, (_, i) => T(`th${i}`, `Thumbnail idea ${i}`)),
  T("other", "Thumbnail for the other goal", { goalId: "other" }),
  T("done", "Thumbnail shipped", { status: TaskStatus.DONE }),
  T("dropped", "Thumbnail dropped", { status: TaskStatus.WONT_DO }),
  T("note", "Thumbnail notes", { status: TaskStatus.NOTE }),
  T("bike", "Bike ride"),
];

/** A search over the engine's titles (substring, store order) that, unlike the app's, returns every status: the field
 *  must filter itself. `hold()` makes the next queries wait until `release(i)`. */
function titleSearch() {
  const held: { text: string; answer: () => void }[] = [];
  let holding = false;
  const answer = (engine: SyncEngine, text: string): SearchResult => {
    const open = [...engine.tasks.values()].filter((t) => t.title.toLowerCase().includes(text.toLowerCase())).map((t) => ({ id: t.id, score: 1, terms: [], inTitle: true }));
    return { open, done: [], openTotal: open.length, doneTotal: 0 };
  };
  const make = (engine: SyncEngine): Search => ({
    query: vi.fn(
      (q) =>
        new Promise<SearchResult>((resolve) => {
          const reply = () => resolve(answer(engine, q.text));
          if (holding) held.push({ text: q.text, answer: reply });
          else reply();
        }),
    ),
    archiveIndexed: true,
    dispose() {},
  });
  return {
    make,
    hold: () => (holding = true),
    release: (text: string) => held.find((h) => h.text === text)!.answer(),
  };
}

async function openField(o: { search?: boolean } = {}) {
  const s = titleSearch();
  const mounted = await mountGoalPage({ tasks: thumbnails(), lists: [work], search: o.search === false ? undefined : s.make });
  await userEvent.click(page.getByRole("button", { name: "Add a step" }));
  const field = page.getByRole("combobox", { name: "New step" });
  await expect.element(field).toHaveFocus();
  return { ...mounted, field, s, run: vi.spyOn(mounted.commands, "run") };
}
const offers = () => [...document.querySelectorAll<HTMLElement>("[data-link-task]")];
const offerIds = () => offers().map((el) => el.dataset.linkTask);
const listbox = () => document.querySelector<HTMLElement>('[role="listbox"]');
const stepIds = () => [...document.querySelectorAll<HTMLElement>("[data-task-id]")].map((el) => el.dataset.taskId);

describe("the steps' field: create or link", () => {
  it("offers at most six open tasks of any list that are not this goal's steps, each with its list", async () => {
    const { field } = await openField();
    await userEvent.type(field, "thumb");
    await expect.poll(offerIds).toEqual(["th0", "th1", "th2", "th3", "th4", "th5"]);
    expect(offers()[0]!.textContent).toContain("Thumbnail idea 0");
    expect(offers()[0]!.textContent).toContain("Work");
    await expect.element(field).toHaveAttribute("aria-expanded", "true");
    expect(field.element().getAttribute("aria-controls")).toBe(listbox()!.id);
    // Narrower: the other goal's step is offered (linking moves it); a step of this goal, closed tasks and notes never.
    await userEvent.fill(field, "thumbnail ");
    await userEvent.type(field, "for");
    await expect.poll(offerIds).toEqual(["other"]);
    await userEvent.fill(field, "Thumbnail A/B");
    await expect.poll(listbox).toBeNull();
    await expect.element(field).toHaveAttribute("aria-expanded", "false");
    for (const text of ["shipped", "dropped", "notes"]) {
      await userEvent.fill(field, text);
      await expect.poll(listbox).toBeNull();
    }
  });

  it("↓ / ↑ pick an offer and wrap through none; the field names the picked one", async () => {
    const { field } = await openField();
    await userEvent.type(field, "thumb");
    await expect.poll(() => offers().length).toBe(6);
    const picked = () => offers().findIndex((el) => el.getAttribute("aria-selected") === "true");
    expect(picked()).toBe(-1);
    expect(field.element().getAttribute("aria-activedescendant")).toBeNull();
    await userEvent.keyboard("{ArrowDown}");
    expect(picked()).toBe(0);
    expect(field.element().getAttribute("aria-activedescendant")).toBe(offers()[0]!.id);
    await userEvent.keyboard("{ArrowUp}");
    expect(picked()).toBe(-1);
    await userEvent.keyboard("{ArrowUp}");
    expect(picked()).toBe(5);
    await userEvent.keyboard("{ArrowDown}");
    expect(picked()).toBe(-1);
  });

  it("Enter on a picked offer links it: one task.setGoal, the task becomes a step in its own list, the field empties and keeps focus", async () => {
    const { field, run, engine } = await openField();
    await userEvent.type(field, "idea 3");
    await expect.poll(offerIds).toEqual(["th3"]);
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(run).toHaveBeenCalledWith("task.setGoal", { taskIds: ["th3"], goalId: YT });
    expect(run.mock.calls.filter(([id]) => id === "task.create")).toHaveLength(0);
    await expect.poll(() => engine.tasks.get("th3")!.goalId).toBe(YT);
    expect(engine.tasks.get("th3")!.listId).toBe("work");
    await expect.poll(stepIds).toContain("th3");
    await expect.element(field).toHaveValue("");
    await expect.element(field).toHaveFocus();
    expect(listbox()).toBeNull();
  });

  it("a link is one undo step", async () => {
    const { field, engine, commands } = await openField();
    await userEvent.type(field, "idea 3");
    await expect.poll(offerIds).toEqual(["th3"]);
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect.poll(() => engine.tasks.get("th3")!.goalId).toBe(YT);
    commands.run("app.undo");
    await expect.poll(() => engine.tasks.get("th3")!.goalId).toBe("");
    expect(stepIds()).not.toContain("th3");
  });

  it("Enter with nothing picked creates a new step from the text, even while offers show", async () => {
    const { field, run, engine } = await openField();
    await userEvent.type(field, "Thumbnail idea");
    await expect.poll(() => offers().length).toBeGreaterThan(0);
    await userEvent.keyboard("{Enter}");
    expect(run).toHaveBeenCalledWith("task.create", { title: "Thumbnail idea", listId: "inbox", goalId: YT });
    expect(run.mock.calls.filter(([id]) => id === "task.setGoal")).toHaveLength(0);
    const created = [...engine.tasks.values()].find((t) => t.title === "Thumbnail idea")!;
    expect(created).toMatchObject({ listId: "inbox", goalId: YT });
    await expect.element(field).toHaveValue("");
  });

  it("a click on an offer links it and the field keeps focus", async () => {
    const { field, run, engine } = await openField();
    await userEvent.type(field, "bike");
    await expect.poll(offerIds).toEqual(["bike"]);
    await userEvent.click(offers()[0]!);
    expect(run).toHaveBeenCalledWith("task.setGoal", { taskIds: ["bike"], goalId: YT });
    await expect.poll(() => engine.tasks.get("bike")!.goalId).toBe(YT);
    await expect.element(field).toHaveFocus();
    await expect.element(field).toHaveValue("");
  });

  it("the hover picks the offer under the pointer", async () => {
    const { field } = await openField();
    await userEvent.type(field, "thumb");
    await expect.poll(() => offers().length).toBe(6);
    await userEvent.hover(offers()[2]!);
    await expect.poll(() => offers()[2]!.getAttribute("aria-selected")).toBe("true");
  });

  it("the offers float: the steps' panel keeps its height while they come and go", async () => {
    const { field } = await openField();
    const panel = () => page.getByRole("region", { name: "Steps" }).element().getBoundingClientRect().height;
    const before = panel();
    await userEvent.type(field, "thumb");
    await expect.poll(() => offers().length).toBe(6);
    expect(panel()).toBeCloseTo(before, 0);
    await userEvent.fill(field, "");
    await expect.poll(listbox).toBeNull();
    expect(panel()).toBeCloseTo(before, 0);
  });

  it("they open under the field with room below, over it without", async () => {
    await page.viewport(1280, 2000);
    try {
      const { field } = await openField();
      await userEvent.type(field, "thumb");
      await expect.poll(() => offers().length).toBe(6);
      expect(listbox()!.getBoundingClientRect().top).toBeGreaterThanOrEqual(field.element().getBoundingClientRect().bottom);
    } finally {
      await page.viewport(1280, 800);
    }
  });

  it("over the field when the window has no room below it", async () => {
    await page.viewport(1280, 620);
    try {
      const { field } = await openField();
      field.element().scrollIntoView({ block: "end" });
      await userEvent.type(field, "thumb");
      await expect.poll(() => offers().length).toBe(6);
      await expect.poll(() => listbox()!.getBoundingClientRect().bottom <= field.element().getBoundingClientRect().top).toBe(true);
    } finally {
      await page.viewport(1280, 800);
    }
  });

  it("a late answer for older text is dropped: the offers follow the latest text", async () => {
    const { field, s } = await openField();
    s.hold();
    await userEvent.type(field, "bi");
    await userEvent.fill(field, "idea 1");
    s.release("idea 1");
    await expect.poll(offerIds).toEqual(["th1"]);
    s.release("bi");
    await new Promise((r) => setTimeout(r, 50));
    expect(offerIds()).toEqual(["th1"]);
  });

  it("without the app's search the field only creates", async () => {
    const { field, run } = await openField({ search: false });
    await userEvent.type(field, "Thumbnail");
    await new Promise((r) => setTimeout(r, 50));
    expect(listbox()).toBeNull();
    await userEvent.keyboard("{Enter}");
    expect(run).toHaveBeenCalledWith("task.create", { title: "Thumbnail", listId: "inbox", goalId: YT });
  });

  it("Esc closes the field and its offers", async () => {
    const { field } = await openField();
    await userEvent.type(field, "thumb");
    await expect.poll(() => offers().length).toBe(6);
    await userEvent.keyboard("{Escape}");
    expect(listbox()).toBeNull();
    await expect.element(page.getByRole("button", { name: "Add a step" })).toBeVisible();
  });
});
