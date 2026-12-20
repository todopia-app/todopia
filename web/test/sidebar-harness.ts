import { afterEach, beforeEach, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../src/lib/ui/tokens.css";
import { ListKind, TaskStatus, type Goal, type GoalCheckin, type List, type Tag, type TaskTag } from "../src/lib/core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry, loadDuplicate, loadListSet, type FocusTarget, type SelectionGroup } from "../src/lib/commands";
import type { DragItem } from "../src/lib/model/drop";
import type { AddTarget } from "../src/lib/model/sidebar";
import type { Search, SearchResult } from "../src/lib/search";
import type { Task } from "../src/lib/sync";
import { createDropZones } from "../src/lib/widgets";
import Sidebar from "../src/lib/features/sidebar/Sidebar.svelte";
import * as tagChunk from "../src/lib/features/sidebar/tag-group-chunk";
import * as keysChunk from "../src/lib/features/sidebar/tree-keys-chunk";
import { loadOutsideZone } from "../src/lib/features/sidebar/outside-zone-chunk";
import { loadGoalRows } from "../src/lib/features/sidebar/goal-rows-chunk";
import { fakeContext, fakeEngine, fakeView } from "./commands-fixtures";
import { wireSelection, type WiredSelection } from "./selection-harness";
import { list, settings, task } from "./sync-fixtures";

// Shared harness for the sidebar browser test files (`src/lib/features/sidebar/Sidebar*.browser.test.ts`,
// split so Vitest runs them in parallel in Chromium and WebKit). Files that mock chunk loaders call
// `vi.mock(...)` at top level and pass those fns into `useSidebarHooks(restoreMocks)` so afterEach restores them.

const empty: SearchResult = { open: [], done: [], openTotal: 0, doneTotal: 0 };

export let target: HTMLElement;
export let wired: WiredSelection | undefined;

export function useSidebarHooks(mockedLoaders: Array<(...args: never[]) => unknown> = []) {
  beforeEach(async () => {
    await page.viewport(1280, 800);
    target = document.body.appendChild(document.createElement("div"));
    // Tall enough for the tree with the Goals section at its top (goals spec §6.1); the rows' own room (304 px: what the 400 px stage left the tree before the Goals section) is fixed in `setup`.
    target.style.cssText = "display: flex; height: 800px";
    // `app` preloads these at idle; tests that hold one pending say so.
    await Promise.all([keysChunk.loadTreeKeys(), tagChunk.loadTagGroupRow(), loadDuplicate(), loadListSet(), loadOutsideZone(), loadGoalRows()]);
  });
  afterEach(() => {
    wired?.dispose();
    wired = undefined;
    target?.remove();
    for (const fn of mockedLoaders) vi.mocked(fn).mockRestore?.();
    vi.restoreAllMocks();
  });
}

export async function setup(
  tasks: Task[] = [],
  o: {
    view?: ReturnType<typeof fakeView>;
    tags?: Tag[];
    taskTags?: TaskTag[];
    /** Lists after the Inbox and Work. */
    lists?: List[];
    selectedId?: string;
    selectedKey?: string;
    group?: SelectionGroup;
    /** The live goals the Goals section lists (goals spec §6.1). */
    goals?: Goal[];
    /** Their check-ins (a goal's progress reads its latest). */
    goalCheckins?: GoalCheckin[];
    /** The app's list set (ADR 0039): the sidebar's `lists` prop. */
    listSet?: ReadonlySet<string>;
    /** The sidebar's `onlistsgone` prop. */
    onlistsgone?: () => void;
    answer?: SearchResult;
    mode?: "lists" | "backlog";
    /** Show the lists' "Completed" blocks: a settings row of user `u1` with `hide_completed` off (a new user's default hides them, e71f698). */
    showCompleted?: true;
    /** Hide closed subtasks (the synced `hide_completed_subtasks`, owner 2026-11-24; shown by default). */
    hideCompletedSubtasks?: true;
    /** The app's real selection (`test/selection-harness.ts`), wired as `Shell` wires it: it drives `selectedId` / `selectedKey` / `group`. */
    live?: boolean;
  } = {},
) {
  const zones = createDropZones<DragItem>();
  const engine = fakeEngine({
    reactive: true,
    lists: [list("inbox", { kind: ListKind.INBOX, name: "Inbox", sortKey: "a" }), list("w", { name: "Work", sortKey: "b" }), ...(o.lists ?? [])],
    tasks,
    tags: o.tags,
    taskTags: o.taskTags,
    goals: o.goals,
    goalCheckins: o.goalCheckins,
    settings:
      o.showCompleted || o.hideCompletedSubtasks
        ? [settings("s1", "u1", { hideCompleted: !o.showCompleted, hideCompletedSubtasks: o.hideCompletedSubtasks === true })]
        : undefined,
  });
  const view = o.view ?? fakeView({ reactive: true });
  const ctx = fakeContext(engine, { inboxId: () => "inbox", view });
  // The panel `app` shows: the backlog when the sidebar is in its mode (the × is titled by it).
  if (o.mode === "backlog") ctx.ui.shown = "backlog";
  const commands = createCommands(ctx, createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const search: Search = { query: () => Promise.resolve(o.answer ?? empty), archiveIndexed: true, dispose() {} };
  type Exports = {
    openTaskDraft(g?: AddTarget, top?: true): void;
    openSubtaskDraft(parentId: string): void;
    focusListName(id: string): void;
    stepSelection(by: 1 | -1): { id: string; surface: "sidebar" | "calendar"; key?: string; occurrence?: string } | undefined;
    rangeTo(anchor: string, to: string): { id: string; surface: "sidebar" | "calendar"; key?: string; occurrence?: string }[] | undefined;
    listRangeTo(anchor: string, to: string): string[] | undefined;
    focusHeader(): void;
    leaveSearch(): void;
    focusSearch(): void;
  };
  // `Shell`'s `range`: the sidebar's `rangeTo` (mounted below, called only on a press).
  const mountedAs: { sidebar?: Exports } = {};
  if (o.live) wired = wireSelection({ ui: ctx.ui, range: (a, k) => mountedAs.sidebar?.rangeTo(a, k) });
  const props = {
    engine,
    commands,
    view,
    zones,
    search,
    userId: o.showCompleted || o.hideCompletedSubtasks ? "u1" : undefined,
    selectedId: o.selectedId,
    selectedKey: o.selectedKey,
    group: o.group,
    lists: o.listSet,
    onlistsgone: o.onlistsgone,
    mode: o.mode,
  };
  if (wired) Object.defineProperties(props, Object.getOwnPropertyDescriptors(wired.props));
  const screen = await render(Sidebar, { props, target });
  const sidebar = screen.component as unknown as Exports;
  mountedAs.sidebar = sidebar;
  // `app`'s focus port, as far as these tests need it.
  ctx.ui.focus.mockImplementation((t: FocusTarget) => {
    if (t.kind === "newTask") queueMicrotask(() => sidebar.openTaskDraft(t.group, t.top));
    if (t.kind === "newSubtask") queueMicrotask(() => sidebar.openSubtaskDraft(t.parentId));
    if (t.kind === "listName") queueMicrotask(() => sidebar.focusListName(t.id));
  });
  const field = screen.getByRole("searchbox", { name: "Search tasks" });
  const scroller = () => target.querySelector<HTMLElement>(".list")!;
  /** Px from the top of the scroller's content to the first row: the header + Goals section (0 in the backlog). */
  const rowsTop = () =>
    (scroller().querySelector<HTMLElement>(":scope > .head-box")?.offsetHeight ?? 0) +
    (scroller().querySelector<HTMLElement>(":scope > .goals")?.offsetHeight ?? 0);
  // The rows keep the room they were tested in whatever sits above them (the Goals section at the scroller's top, the
  // search field), so no row moves.
  scroller().style.cssText += `flex: none; height: ${304 + rowsTop()}px`;
  return { engine, ctx, commands, run, screen, sidebar, field, scroller, rowsTop, zones };
}

export const todo = (id: string, listId: string, sortKey: string, title = id) => task(id, { title, listId, sortKey, status: TaskStatus.TODO });
export const later = (id: string, listId: string, sortKey: string, parentTaskId = "") =>
  task(id, { title: id, listId, sortKey, parentTaskId, status: TaskStatus.BACKLOG });
/** 300 open tasks in the Inbox (`t000`…`t299`, row `i + 1`), so the tree is windowed. */
export const many = () => Array.from({ length: 300 }, (_, i) => todo(`t${String(i).padStart(3, "0")}`, "inbox", String(i).padStart(3, "0"), `Task ${i}`));
export const slot = (key: string) => target.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
export const selectedKeys = () => [...target.querySelectorAll<HTMLElement>(".slot.selected")].map((el) => el.dataset.key);
export const focusedKey = () => document.activeElement?.closest<HTMLElement>("[data-key]")?.dataset.key;
export const titleOf = (key: string) => slot(key)!.querySelector<HTMLButtonElement>("[data-task-open]")!;

export const runsOf = (run: { mock: { calls: unknown[][] } }, id: string) => run.mock.calls.filter((c) => c[0] === id);
export const frame = () => new Promise((ok) => requestAnimationFrame(() => setTimeout(ok)));
export const draftInput = () => target.querySelector<HTMLInputElement>('input[aria-label="New task"]');

/** A synthetic mouse pointer event (the drags below; real presses cannot hold the button between frames); `o` overrides (a pen, a touch). */
export const pointer = (type: string, x: number, y: number, o: PointerEventInit = {}) =>
  new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    pointerId: 1,
    isPrimary: true,
    pointerType: "mouse",
    button: type === "pointermove" ? -1 : 0,
    buttons: type === "pointerup" ? 0 : 1,
    clientX: x,
    clientY: y,
    ...o,
  });

/** Moves the pointer from `y0` to `y1` in small steps (the drag resolves every frame). */
export async function sweep(x: number, y0: number, y1: number, o: PointerEventInit = {}) {
  const step = y1 > y0 ? 6 : -6;
  for (let y = y0; step > 0 ? y < y1 : y > y1; y += step) {
    window.dispatchEvent(pointer("pointermove", x, y, o));
    await frame();
  }
  window.dispatchEvent(pointer("pointermove", x, y1, o));
  await frame();
}
