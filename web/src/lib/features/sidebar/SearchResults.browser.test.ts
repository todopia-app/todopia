import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { ListKind, Plan, TaskStatus, type Task } from "../../core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry, type SelectionItem } from "../../commands";
import type { DragItem } from "../../model/drop";
import type { Search, SearchHit, SearchLimits, SearchQuery, SearchResult } from "../../search";
import { createDropZones } from "../../widgets";
import { fakeAccess, fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { wireSelection, type WiredSelection } from "../../../../test/selection-harness";
import { list, tag, task, ts } from "../../../../test/sync-fixtures";
import SearchResults from "../../../../test/SearchResultsHost.svelte";

// The sidebar's search results over a stub search (M4b spec §7.2–§7.5): sections, the Completed
// toggle and its re-ask, stale answers dropped, previous rows kept, keys, empty states, the
// archive note and windowing. A host binds `doneOpen` and `answer`, as the sidebar does.

/** A search whose answers the test sends: each `query` waits for `answer(i, …)`. */
function fakeSearch(archiveIndexed = true) {
  const calls: Array<{ q: SearchQuery; limits: SearchLimits; resolve: (r: SearchResult) => void }> = [];
  const search: Search = {
    query: (q, limits) => new Promise((resolve) => calls.push({ q, limits, resolve })),
    archiveIndexed,
    dispose() {},
  };
  return { search, calls };
}
const hit = (id: string, over: Partial<SearchHit> = {}): SearchHit => ({ id, score: 1, terms: [], inTitle: true, ...over });
const result = (open: SearchHit[], done: SearchHit[] = [], totals: { open?: number; done?: number } = {}): SearchResult => ({
  open,
  done,
  openTotal: totals.open ?? open.length,
  doneTotal: totals.done ?? done.length,
});

let target: HTMLElement;
beforeEach(async () => {
  await page.viewport(1280, 800);
  target = document.body.appendChild(document.createElement("div"));
  target.style.cssText = "display: flex; flex-direction: column; width: 320px; height: 300px";
});
let wired: WiredSelection | undefined;
afterEach(() => {
  wired?.dispose();
  wired = undefined;
  target.remove();
  vi.restoreAllMocks();
});

async function setup(o: { query?: string; tasks?: Task[]; archiveIndexed?: boolean; live?: boolean; access?: ReturnType<typeof fakeAccess> } = {}) {
  const engine = fakeEngine({
    reactive: true,
    lists: [list("inbox", { kind: ListKind.INBOX, name: "Inbox", sortKey: "a" }), list("w", { name: "Work", color: "blue", sortKey: "b" })],
    tags: [tag("g", { name: "errands" })],
    tasks: o.tasks ?? [
      task("t1", { title: "Invoice the client", listId: "w", sortKey: "a" }),
      task("t2", { title: "Inspect the boiler", listId: "inbox", sortKey: "b" }),
      task("d1", { title: "Insurance", listId: "inbox", sortKey: "c", status: TaskStatus.DONE }),
      task("d2", { title: "Invite Anna", listId: "inbox", sortKey: "d", status: TaskStatus.DONE }),
    ],
  });
  const ctx = fakeContext(engine, { inboxId: () => "inbox", ...(o.access ? { access: o.access } : {}) });
  const commands = createCommands(ctx, createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const s = fakeSearch(o.archiveIndexed);
  const onfield = vi.fn();
  const zones = createDropZones<DragItem>();
  // With `live`, the app's real selection (`test/selection-harness.ts`) inside a sidebar surface, its range over the results.
  const mountedAs: { host?: { rangeTo(anchor: string, to: string): SelectionItem[] | undefined } } = {};
  if (o.live) {
    target.dataset.surface = "sidebar";
    wired = wireSelection({ ui: ctx.ui, range: (a, k) => mountedAs.host?.rangeTo(a, k) });
  }
  const props = { engine, commands, search: s.search, query: o.query ?? "in", zones, userId: undefined, onfield };
  if (wired) Object.defineProperties(props, Object.getOwnPropertyDescriptors(wired.props));
  const screen = await render(SearchResults, { props, target });
  mountedAs.host = screen.component as unknown as NonNullable<typeof mountedAs.host>;
  /** Answers call `i` and lets the DOM update. */
  const answer = async (i: number, r: SearchResult) => {
    s.calls[i]!.resolve(r);
    await new Promise((ok) => setTimeout(ok));
  };
  return { engine, commands, run, onfield, screen, answer, ...s };
}

const titles = () => [...target.querySelectorAll<HTMLElement>(".title")].map((b) => b.textContent?.trim());
const toggle = () => target.querySelector<HTMLButtonElement>('[data-key="toggle"] button');
const status = () => target.querySelector(".status")?.textContent;

describe("SearchResults", () => {
  it("asks for the open hits only and shows them over a collapsed Completed (N)", async () => {
    const s = await setup();
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]!.q).toEqual({ text: "in", tags: [] });
    expect(s.calls[0]!.limits).toEqual({ open: 100, done: 0 });
    await s.answer(0, result([hit("t1"), hit("t2")], [], { done: 2 }));
    expect(titles()).toEqual(["Invoice the client", "Inspect the boiler"]);
    expect(toggle()?.textContent?.trim()).toBe("Completed (2)");
    expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
    expect(target.querySelector('[role="list"][aria-label="Search results"]')).not.toBeNull();
  });

  it("expanding Completed re-asks with done: 100 and shows the done rows", async () => {
    const s = await setup();
    await s.answer(0, result([hit("t1")], [], { done: 2 }));
    await userEvent.click(toggle()!);
    expect(s.calls).toHaveLength(2);
    expect(s.calls[1]!.limits).toEqual({ open: 100, done: 100 });
    await s.answer(1, result([hit("t1")], [hit("d1"), hit("d2")]));
    expect(titles()).toEqual(["Invoice the client", "Insurance", "Invite Anna"]);
    expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
  });

  it("an answer without an open hit opens Completed and re-asks; the rows shown so far stay until then", async () => {
    const s = await setup();
    await s.answer(0, result([hit("t1")]));
    await s.screen.rerender({ query: "ins" });
    await s.answer(1, result([], [], { done: 1 }));
    expect(titles()).toEqual(["Invoice the client"]);
    expect(s.calls).toHaveLength(3);
    expect(s.calls[2]!.limits).toEqual({ open: 100, done: 100 });
    await s.answer(2, result([], [hit("d1")]));
    expect(titles()).toEqual(["Insurance"]);
    expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
  });

  it("drops a stale answer and keeps the previous rows until the new one", async () => {
    const s = await setup({ query: "i" });
    await s.screen.rerender({ query: "in" });
    expect(s.calls).toHaveLength(2);
    await s.answer(1, result([hit("t2")]));
    await s.answer(0, result([hit("t1")]));
    expect(titles()).toEqual(["Inspect the boiler"]);
    await s.screen.rerender({ query: "inv" });
    expect(titles()).toEqual(["Inspect the boiler"]);
    await s.answer(2, result([hit("t1")]));
    expect(titles()).toEqual(["Invoice the client"]);
  });

  it("marks the matched words of the title and shows the meta line", async () => {
    const s = await setup();
    await s.answer(0, result([hit("t1", { terms: ["invoice"] })]));
    expect([...target.querySelectorAll(".title mark")].map((m) => m.textContent)).toEqual(["Invoice"]);
    expect(target.querySelector(".meta")?.textContent?.trim()).toBe("Work");
    // A description-only hit shows its snippet instead.
    await s.screen.rerender({ query: "inv" });
    await s.answer(1, result([hit("t1", { inTitle: false, snippet: { text: "…send the invoice", ranges: [[10, 17]] } })]));
    expect(target.querySelector(".meta")?.textContent?.trim()).toBe("…send the invoice");
    expect(target.querySelector(".meta mark")?.textContent).toBe("invoice");
  });

  it("marks matched terms on clean unescaped title text for markdown link titles and clean parent meta", async () => {
    const s = await setup({
      tasks: [
        task("p", { title: "[Parent\\. Site](https://parent.example)", listId: "w", sortKey: "a" }),
        task("l", {
          title: "[Millco — Design Engineer & Product Partner\\. Copenhagen & Remote](https://bymillco.com/)",
          listId: "w",
          parentTaskId: "p",
          sortKey: "b",
        }),
      ],
      query: "partner copenhagen",
    });
    await s.answer(0, result([hit("l", { terms: ["partner", "copenhagen"] })]));
    expect(titles()).toEqual(["Millco — Design Engineer & Product Partner. Copenhagen & Remote"]);
    expect([...target.querySelectorAll(".title mark")].map((m) => m.textContent)).toEqual(["Partner", "Copenhagen"]);
    expect(target.querySelector(".meta")?.textContent?.trim()).toBe("Work · in Parent. Site");
  });

  it("marks a backlog hit's meta line Backlog (M5a A17), before the list or the snippet", async () => {
    const s = await setup({
      tasks: [task("b1", { title: "Invoice later", listId: "w", sortKey: "a", status: TaskStatus.BACKLOG }), task("t1", { title: "Invoice now", listId: "w", sortKey: "b" })],
    });
    await s.answer(0, result([hit("b1"), hit("t1")]));
    const metas = [...target.querySelectorAll(".meta")].map((m) => m.textContent?.replace(/\s+/g, " ").trim());
    expect(metas).toEqual(["Backlog Work", "Work"]);
    await s.screen.rerender({ query: "inv" });
    await s.answer(1, result([hit("b1", { inTitle: false, snippet: { text: "…send the invoice", ranges: [[10, 17]] } })]));
    expect(target.querySelector(".meta")?.textContent?.replace(/\s+/g, " ").trim()).toBe("Backlog …send the invoice");
  });

  it("walks the results with the arrows (the toggle is a stop), back to the field above the first; Esc goes to the field", async () => {
    const s = await setup();
    await s.answer(0, result([hit("t1"), hit("t2")], [], { done: 2 }));
    const instance = s.screen.component as unknown as { focusFirst(): boolean };
    expect(instance.focusFirst()).toBe(true);
    await expect.element(s.screen.getByRole("button", { name: "Invoice the client" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(s.screen.getByRole("button", { name: "Inspect the boiler" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(toggle());
    await userEvent.keyboard("{ArrowUp}{ArrowUp}{ArrowUp}");
    expect(s.onfield).toHaveBeenCalledOnce();
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard("{Escape}");
    expect(s.onfield).toHaveBeenCalledTimes(2);
  });

  it("step (j / k) focuses the task rows in order, skips the toggle, stops at the ends and starts at the selection", async () => {
    const s = await setup();
    await s.answer(0, result([hit("t1"), hit("t2")], [], { done: 2 }));
    await userEvent.click(toggle()!);
    await s.answer(1, result([hit("t1"), hit("t2")], [hit("d1"), hit("d2")]));
    const instance = s.screen.component as unknown as { step(by: 1 | -1): unknown };
    // From the focused toggle, j goes to the first done row; with no focus, from the first row in view.
    expect(instance.step(1)).toMatchObject({ id: "d1", key: "c:d1" });
    (document.activeElement as HTMLElement | null)?.blur();
    expect(instance.step(1)).toEqual({ id: "t1", surface: "sidebar", key: "o:t1" });
    await expect.element(s.screen.getByRole("button", { name: "Invoice the client" })).toHaveFocus();
    expect(instance.step(1)).toEqual({ id: "t2", surface: "sidebar", key: "o:t2" });
    // The toggle is no task item.
    expect(instance.step(1)).toEqual({ id: "d1", surface: "sidebar", key: "c:d1" });
    await expect.element(s.screen.getByRole("button", { name: "Insurance" })).toHaveFocus();
    expect(instance.step(1)).toMatchObject({ id: "d2" });
    expect(instance.step(1)).toBeUndefined();
    // A selection (focus elsewhere) is where the step starts; its row is tinted.
    await s.screen.rerender({ selectedId: "t2", selectedKey: "o:t2" });
    (document.activeElement as HTMLElement | null)?.blur();
    expect([...target.querySelectorAll<HTMLElement>(".slot.selected")].map((el) => el.dataset.key)).toEqual(["o:t2"]);
    expect(instance.step(-1)).toMatchObject({ id: "t1" });
  });

  it("a group tints the result rows of its tasks (spec §4.4, D13), whichever surface picked them", async () => {
    const s = await setup();
    await s.answer(0, result([hit("t1"), hit("t2")], [], { done: 1 }));
    const tinted = () => [...target.querySelectorAll<HTMLElement>(".slot.selected")].map((el) => el.dataset.key);
    await s.screen.rerender({ group: { items: [{ id: "t2", surface: "calendar" }, { id: "t1", surface: "calendar" }], ids: new Set(["t1", "t2"]) } });
    expect(tinted()).toEqual(["o:t1", "o:t2"]);
    await s.screen.rerender({ group: undefined });
    expect(tinted()).toEqual([]);
  });

  it("dragging a selected result drags the set (multi-selection R10): the badge counts it, the other member dims", async () => {
    const s = await setup();
    await s.answer(0, result([hit("t1"), hit("t2")], [], { done: 1 }));
    await s.screen.rerender({ group: { items: [{ id: "t2", surface: "sidebar", key: "o:t2" }, { id: "t1", surface: "calendar" }], ids: new Set(["t1", "t2"]) } });
    const slot = (key: string) => target.querySelector<HTMLElement>(`[data-key="${key}"]`)!;
    const r = slot("o:t2").getBoundingClientRect();
    const ev = (type: string, y: number) =>
      new PointerEvent(type, { bubbles: true, composed: true, cancelable: true, pointerId: 1, isPrimary: true, pointerType: "mouse", button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, clientX: r.left + 40, clientY: y });
    slot("o:t2").querySelector<HTMLElement>("[data-task-open]")!.dispatchEvent(ev("pointerdown", r.top + 5));
    for (let y = r.top + 5; y < r.top + 40; y += 6) {
      window.dispatchEvent(ev("pointermove", y));
      await new Promise((ok) => requestAnimationFrame(() => setTimeout(ok)));
    }
    expect(document.querySelector("[data-drag-ghost] [data-drag-count]")?.textContent).toBe("2");
    expect(slot("o:t1").classList.contains("dragged")).toBe(true);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    window.dispatchEvent(ev("pointerup", r.top + 40));
    expect(s.run).not.toHaveBeenCalled();
  });

  it("⌥ on a result drag is a copy (duplicate spec §6.1): the badge counts it, nothing dims, the list shows the copy cursor", async () => {
    const s = await setup();
    await s.answer(0, result([hit("t1"), hit("t2")], [], { done: 1 }));
    await s.screen.rerender({ group: { items: [{ id: "t2", surface: "sidebar", key: "o:t2" }, { id: "t1", surface: "calendar" }], ids: new Set(["t1", "t2"]) } });
    const slot = (key: string) => target.querySelector<HTMLElement>(`[data-key="${key}"]`)!;
    const r = slot("o:t2").getBoundingClientRect();
    const ev = (type: string, y: number) =>
      new PointerEvent(type, { bubbles: true, composed: true, cancelable: true, pointerId: 1, isPrimary: true, pointerType: "mouse", altKey: true, button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, clientX: r.left + 40, clientY: y });
    slot("o:t2").querySelector<HTMLElement>("[data-task-open]")!.dispatchEvent(ev("pointerdown", r.top + 5));
    for (let y = r.top + 5; y < r.top + 40; y += 6) {
      window.dispatchEvent(ev("pointermove", y));
      await new Promise((ok) => requestAnimationFrame(() => setTimeout(ok)));
    }
    expect(document.querySelector("[data-drag-ghost] [data-drag-count]")?.textContent).toBe("2");
    expect(slot("o:t1").classList.contains("dragged")).toBe(false);
    expect(target.querySelector(".scroller")!.classList.contains("copying")).toBe(true);
    expect(getComputedStyle(target.querySelector(".scroller")!).cursor).toMatch(/copy$/);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    window.dispatchEvent(ev("pointerup", r.top + 40));
    expect(s.run).not.toHaveBeenCalled();
  });

  it("a note hit shows the note mark in the checkbox's place, in the open section and never under Completed, and drags like a task (notes spec §5.2)", async () => {
    const s = await setup({
      tasks: [
        task("t1", { title: "Invoice the client", listId: "w", sortKey: "a", status: TaskStatus.TODO }),
        task("n1", { title: "Invoice ideas", listId: "w", sortKey: "b", status: TaskStatus.NOTE }),
        task("d1", { title: "Insurance", listId: "inbox", sortKey: "c", status: TaskStatus.DONE }),
      ],
    });
    await s.answer(0, result([hit("t1"), hit("n1")], [], { done: 1 }));
    expect(titles()).toEqual(["Invoice the client", "Invoice ideas"]);
    expect(toggle()?.textContent?.trim()).toBe("Completed (1)");
    const slot = (key: string) => target.querySelector<HTMLElement>(`[data-key="${key}"]`)!;
    expect(slot("o:n1").querySelector('[role="img"][aria-label="Note"]')).not.toBeNull();
    expect(slot("o:n1").querySelector('input[type="checkbox"]')).toBeNull();
    expect(slot("o:t1").querySelector('[aria-label="Note"]')).toBeNull();
    expect(slot("o:t1").querySelector('input[type="checkbox"]')).not.toBeNull();
    // a mouse drag of the note's row lifts the ghost: the drag source is enabled
    const r = slot("o:n1").getBoundingClientRect();
    const ev = (type: string, y: number) =>
      new PointerEvent(type, { bubbles: true, composed: true, cancelable: true, pointerId: 1, isPrimary: true, pointerType: "mouse", button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, clientX: r.left + 40, clientY: y });
    slot("o:n1").querySelector<HTMLElement>("[data-task-open]")!.dispatchEvent(ev("pointerdown", r.top + 5));
    for (let y = r.top + 5; y < r.top + 40; y += 6) {
      window.dispatchEvent(ev("pointermove", y));
      await new Promise((ok) => requestAnimationFrame(() => setTimeout(ok)));
    }
    expect(document.querySelector("[data-drag-ghost]")).not.toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    window.dispatchEvent(ev("pointerup", r.top + 40));
    expect(s.run).not.toHaveBeenCalled();
  });

  it("without access a result's drag lifts nothing (billing spec §5.4)", async () => {
    const s = await setup({ access: fakeAccess({ plan: Plan.TRIAL, billing: true, canEdit: false }) });
    await s.answer(0, result([hit("t1")]));
    const slot = target.querySelector<HTMLElement>('[data-key="o:t1"]')!;
    const r = slot.getBoundingClientRect();
    const ev = (type: string, y: number) =>
      new PointerEvent(type, { bubbles: true, composed: true, cancelable: true, pointerId: 1, isPrimary: true, pointerType: "mouse", button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, clientX: r.left + 40, clientY: y });
    slot.querySelector<HTMLElement>("[data-task-open]")!.dispatchEvent(ev("pointerdown", r.top + 5));
    for (let y = r.top + 5; y < r.top + 40; y += 6) {
      window.dispatchEvent(ev("pointermove", y));
      await new Promise((ok) => requestAnimationFrame(() => setTimeout(ok)));
    }
    expect(document.querySelector("[data-drag-ghost]")).toBeNull();
    window.dispatchEvent(ev("pointerup", r.top + 40));
    expect(s.engine.calls).toHaveLength(0);
  });

  it("a won't-do hit is under Completed with the ✕ box named Reopen <title>, its meta the closing date; a done hit keeps the check (Won't do 2026-11-22)", async () => {
    const s = await setup({
      tasks: [
        task("t1", { title: "Invoice the client", listId: "w", sortKey: "a", status: TaskStatus.TODO }),
        task("w1", { title: "Insurance", listId: "inbox", sortKey: "b", status: TaskStatus.WONT_DO, completedAt: ts(Date.UTC(2025, 2, 3, 12)) }),
        task("d1", { title: "Invite Anna", listId: "inbox", sortKey: "c", status: TaskStatus.DONE }),
      ],
    });
    await s.answer(0, result([hit("t1")], [], { done: 2 }));
    await userEvent.click(toggle()!);
    await s.answer(1, result([hit("t1")], [hit("w1"), hit("d1")]));
    const slot = (key: string) => target.querySelector<HTMLElement>(`[data-key="${key}"]`)!;
    const box = slot("c:w1").querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(box.getAttribute("aria-label")).toBe("Reopen Insurance");
    expect(box.dataset.mark).toBe("cross");
    expect(box.checked).toBe(true);
    expect(slot("c:w1").querySelector(".meta")?.textContent?.trim()).toBe("Inbox · Won't do 3 Mar 2025");
    expect(slot("c:d1").querySelector<HTMLInputElement>('input[type="checkbox"]')!.dataset.mark).toBe("check");
  });

  it("k with no selection or focus in a list shorter than the scroller starts at its last task", async () => {
    const s = await setup();
    await s.answer(0, result([hit("t1"), hit("t2")]));
    const instance = s.screen.component as unknown as { step(by: 1 | -1): unknown };
    expect(instance.step(-1)).toEqual({ id: "t2", surface: "sidebar", key: "o:t2" });
    await expect.element(s.screen.getByRole("button", { name: "Inspect the boiler" })).toHaveFocus();
  });

  it("openFirst focuses the first result and opens it compact; Enter on a title opens it", async () => {
    const s = await setup();
    await s.answer(0, result([hit("t2"), hit("t1")]));
    (s.screen.component as unknown as { openFirst(): void }).openFirst();
    expect(s.run).toHaveBeenCalledWith("task.open", { id: "t2", mode: "compact" });
    await expect.element(s.screen.getByRole("button", { name: "Inspect the boiler" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(s.run).toHaveBeenLastCalledWith("task.open", { id: "t1", mode: "compact" });
  });

  it("says “No tasks match” for an empty answer", async () => {
    const s = await setup({ query: "zebra " });
    await s.answer(0, result([]));
    expect(status()).toBe("No tasks match “zebra”");
  });

  it("filters by #tag (chips show the tags) and says “No tag matches” without asking for an unknown one", async () => {
    const s = await setup({ query: "#err bank" });
    expect(s.calls[0]!.q).toEqual({ text: "bank", tags: [["g"]] });
    expect(target.querySelector(".chips")?.textContent).toBe("#errands");
    await s.screen.rerender({ query: "#nope" });
    expect(s.calls).toHaveLength(1);
    expect(status()).toBe("No tag matches #nope");
    // An answer to the earlier query arriving now is stale.
    await s.answer(0, result([hit("t1")]));
    expect(titles()).toEqual([]);
  });

  it("notes that older tasks are still loading until the search has the whole archive indexed", async () => {
    const s = await setup({ archiveIndexed: false });
    await s.answer(0, result([hit("t1")]));
    expect(target.querySelector(".note")?.textContent).toBe("Older tasks are still loading");
    await s.screen.unmount();
    const done = await setup();
    await done.answer(0, result([hit("t1")]));
    expect(target.querySelector(".note")).toBeNull();
  });

  it("skips a hit whose task is gone and ends with a footer when capped", async () => {
    const s = await setup();
    await s.answer(0, result([hit("t1"), hit("gone")], [], { open: 150 }));
    expect(titles()).toEqual(["Invoice the client"]);
    expect(target.querySelector('[data-key="more"]')?.textContent?.trim()).toBe("148 more — refine the search");
  });

  it("mounts only the rows near the viewport", async () => {
    const many = Array.from({ length: 100 }, (_, i) => task(`m${String(i).padStart(3, "0")}`, { title: `Item ${i}`, listId: "inbox" }));
    const s = await setup({ tasks: many });
    await s.answer(0, result(many.map((t) => hit(t.id))));
    const slots = target.querySelectorAll('[role="listitem"]').length;
    expect(slots).toBeGreaterThan(0);
    expect(slots).toBeLessThan(30);
    expect(target.querySelector<HTMLElement>(".rows")!.style.height).toBe(`${100 * 50}px`);
  });

  it("Completed can be collapsed after it opened by itself, with one query per click", async () => {
    const s = await setup({ query: "ins" });
    await s.answer(0, result([], [], { done: 1 }));
    await s.answer(1, result([], [hit("d1")]));
    expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
    await userEvent.click(toggle()!);
    expect(s.calls).toHaveLength(3);
    expect(s.calls[2]!.limits).toEqual({ open: 100, done: 0 });
    await s.answer(2, result([], [], { done: 1 }));
    expect(s.calls).toHaveLength(3);
    expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
    expect(titles()).toEqual([]);
  });

  it("moves focus to the next result when the focused one is deleted, and to the field when none is left", async () => {
    const s = await setup();
    await s.answer(0, result([hit("t1"), hit("t2")]));
    const del = s.screen.getByRole("button", { name: "Delete Invoice the client" });
    (del.element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(s.screen.getByRole("button", { name: "Inspect the boiler" })).toHaveFocus();
    expect(titles()).toEqual(["Inspect the boiler"]);
    (s.screen.getByRole("button", { name: "Delete Inspect the boiler" }).element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(s.onfield).toHaveBeenCalledOnce());
  });

  it("announces the empty states as a status", async () => {
    const s = await setup({ query: "zebra" });
    await s.answer(0, result([]));
    expect(target.querySelector('[role="status"]')?.textContent).toBe("No tasks match “zebra”");
    await s.screen.rerender({ query: "#nope" });
    expect(target.querySelector('[role="status"]')?.textContent).toBe("No tag matches #nope");
  });

  it("Shift-click in the search results ranges over the result rows, the Completed toggle skipped", async () => {
    const s = await setup({ live: true });
    await s.answer(0, result([hit("t1"), hit("t2")], [], { done: 2 }));
    await userEvent.click(toggle()!);
    await s.answer(1, result([hit("t1"), hit("t2")], [hit("d1"), hit("d2")]));
    const title = (key: string) => target.querySelector<HTMLElement>(`[data-key="${key}"] [data-task-open]`)!;
    await userEvent.click(title("o:t1"), { modifiers: ["ControlOrMeta"] });
    await userEvent.click(title("c:d2"), { modifiers: ["Shift"] });
    await new Promise((ok) => setTimeout(ok));
    expect(wired!.ids()).toEqual(["t1", "t2", "d1", "d2*"]);
    await expect
      .poll(() => [...target.querySelectorAll<HTMLElement>(".slot.selected")].map((el) => el.dataset.key))
      .toEqual(["o:t1", "o:t2", "c:d1", "c:d2"]);
    expect(host().rangeTo("c:d1", "o:t2")?.map((i) => i.key)).toEqual(["o:t2", "c:d1"]);
    expect(host().rangeTo("o:t1", "t:t2")).toBeUndefined();
    expect(s.run.mock.calls.filter((c) => c[0] === "task.open")).toEqual([]);

    function host() {
      return s.screen.component as unknown as { rangeTo(a: string, b: string): SelectionItem[] | undefined };
    }
  });
});

