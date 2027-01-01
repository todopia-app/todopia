<script lang="ts" module>
  import type { SidebarView } from "../../commands";
  import type { Priority } from "../../model/task";

  /**
   * The view state the sidebar renders and changes (M2b spec §5.6): the commands' `SidebarView`
   * plus the collapsed and done-open sets it reads. Owned by `app`; `collapsed` and `doneOpen`
   * must be `SvelteSet`s mutated in place (`model/sidebar.svelte` `createSidebarRows`).
   */
  export interface SidebarViewState extends SidebarView {
    readonly collapsed: ReadonlySet<string>;
    readonly doneOpen: ReadonlySet<string>;
  }
</script>

<script lang="ts">
  import { flushSync, onDestroy, onMount, tick, untrack } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import type { Commands, SelectionGroup, SelectionItem } from "../../commands";
  import { t, tc } from "../../core/i18n";
  import { deviceZone } from "../../core/time";
  import { groupItems, liftedRows, resolveDrop, type DragItem, type DropIndicator, type DropRules, type DropTarget } from "../../model/drop";
  import { goalsInOrder } from "../../model/goal";
  import { canMoveList, hueOf, listTreeOrder } from "../../model/list";
  import { listDisplayName } from "../../model/list-name";
  import { addTargetKey, priorityKey, sameAddTarget, tagGroupKey, type AddTarget, type GroupBy, type Row } from "../../model/sidebar";
  import { preferences } from "../../model/settings";
  import { createSidebarRows } from "../../model/sidebar.svelte";
  import { canNest, closedSet, isClosed } from "../../model/task";
  import { inboxId, subtaskProgress } from "../../model/tasks";
  import type { Search, SearchResult } from "../../search";
  import type { SyncEngine } from "../../sync";
  import { COMPLETE_MS, Icon, IconButton } from "../../ui";
  import { CommandMenu, DragGhost, ListRow, TaskRow, createDrag, listInset, taskIndent, taskInset, type DropZones } from "../../widgets";
  import AddTaskRow from "./AddTaskRow.svelte";
  import { focusTarget } from "./focus";
  import { firstNewId, revealTop } from "./scroll";
  import { loadedSearch, preloadSearch } from "./search-chunk";
  import GoalsSection from "./GoalsSection.svelte";
  import SearchField from "./SearchField.svelte";
  import { loadedTagGroupRow, loadTagGroupRow } from "./tag-group-chunk";
  import { loadDrafts, loadedDrafts } from "./drafts-chunk";
  import { loadedTreeKeys, loadTreeKeys } from "./tree-keys-chunk";
  import { loadOutsideZone } from "./outside-zone-chunk";
  import { isTreeKey, liftGroup, nextTaskRow, rangeOf } from "./rows";
  import { ROW_GAP, visibleRange } from "./window";

  // The right sidebar (spec M2b §5.2–§5.6, M2c §5.2, §6.6, M4b §7–§8): the "Lists" header with the
  // grouping switch, the search field, and the list tree with its subtask tree (or the priority or
  // tag groups) as one flat row array from `createSidebarRows` (with "+ Add task" rows and the task
  // draft), rendered windowed with fixed row heights; a non-blank search shows the results (a lazy
  // chunk) instead. Reads the engine through the model; every data change is a command.
  // `mode: "backlog"` (M5a spec §6.1) shows the same tree over the backlog tasks, titled "Backlog".
  // `hidden`: the narrow shell's other pane is showing; the sidebar stays mounted (its DOM state: drafts, edit mode, scroll, windowing).
  let {
    engine,
    commands,
    view,
    hidden = false,
    zones,
    search,
    userId,
    selectedId,
    selectedKey,
    group,
    lists,
    activeGoalId,
    goalBar,
    onlistsgone,
    width,
    mode = "lists",
    bare = false,
    ondrag,
  }: {
    engine: SyncEngine;
    commands: Commands;
    view: SidebarViewState;
    hidden?: boolean;
    /** The app's drop-zone registry (M3b §6): a task dragged out of the list can drop on another feature's zone (the calendar). */
    zones: DropZones<DragItem>;
    /** The task search (shared with the palette, created by `app`). */
    search: Search;
    /** The signed-in user: the results' dates follow their clock preference. */
    userId: string | undefined;
    /** The selected task (M4c spec §6.1, from `app`): its row is tinted and stays mounted. */
    selectedId?: string;
    /** The selected row's key (Tag mode shows a task once per tag); without a match, the task's first row is the selected one. */
    selectedKey?: string;
    /** The selection's multi-set (≥ 2 items; ADR 0023, from `app`, whichever surface picked its members): every row of its tasks is tinted. */
    group?: SelectionGroup;
    /** The selection's list set (ADR 0039, from `app`): its custom list rows are tinted; a member's menu and drag are the set's. */
    lists?: ReadonlySet<string>;
    /** The goal currently open in the main pane, highlighted in the Goals section. */
    activeGoalId?: string;
    /** Where a goal can be dropped outside its section (the top bar, ADR 0090), and who hears of its drag. */
    goalBar?: { zones: DropZones<{ id: string }>; ondrag: (id: string | undefined) => void };
    /** Called while a list set exists and the list rows are gone (a search, a grouping but List): `app` clears the set. */
    onlistsgone?: () => void;
    /** The panel's width while it is a column (from `app`, live while its edge is dragged); 320 px without one. */
    width?: string;
    /** The panel shown (from `app`): the lists, or the backlog (the backlog tasks' tree, A10–A13). */
    mode?: "lists" | "backlog";
    /** Under a phone's calendar (`app/ListsSheet`): the lists alone, no search and no goals. */
    bare?: boolean;
    /** A drag of the panel's own: over another feature's zone (`away`), back over none, or ended. */
    ondrag?: (d: { away: boolean; task: boolean } | undefined) => void;
  } = $props();
  const backlog = $derived(mode === "backlog");

  // The engine and the view are fixed for this instance (`app` re-creates the sidebar per engine).
  const e = untrack(() => engine);
  // The live goals, for each list row's Goal group (ADR 0076).
  const liveGoals = $derived(goalsInOrder(e));
  // A multi-set of only won't-do tasks (notes aside): its rows' menus list one "Reopen N tasks" (Won't do 2026-11-22).
  const groupClosed = $derived(group && closedSet(group.items.map((i) => e.tasks.get(i.id))));
  const v = untrack(() => view);
  /** The panel's accessible name: "Lists" or "Backlog", whatever the grouping (the region stays one landmark). */
  const panelName = $derived(backlog ? t("Backlog") : t("Lists"));
  /** The visible heading; in the lists it names the grouping too (UX polish 2026-11-19: the switch moved to ⋯). */
  const title = $derived(backlog ? t("Backlog") : v.groupBy === "priority" ? t("Priority") : v.groupBy === "tag" ? t("Tags") : t("Lists"));

  const inbox = $derived(inboxId(e));
  // Tasks completed in this tab whose rows still linger among the open ones (see below).
  const lingering = new SvelteSet<string>();
  // One inline input at a time: "new list" at the position the list will take, a group's new task, or a task's new subtask.
  let draft = $state.raw<{ list: { parentId: string | null } } | { task: AddTarget; top?: true } | { subtask: string } | undefined>();

  // The search (M4b spec §7, plan R15): the field's text, the results' "Completed" disclosure and
  // the last answer live here; clearing the field resets them. A non-blank text shows the results.
  let query = $state("");
  let doneOpen = $state(false);
  let answer = $state.raw<SearchResult | undefined>();
  const searching = $derived(query.trim() !== "");
  function setQuery(q: string) {
    query = q;
    // A failed chunk load is retried at the next keystroke.
    chunkFailed = false;
    if (q.trim() === "") {
      doneOpen = false;
      answer = undefined;
    }
  }
  let field = $state<{ focus(): void }>();
  let results = $state<{
    focusFirst(): boolean;
    openFirst(): void;
    focusTaskTitle(id: string): void;
    step(by: 1 | -1): SelectionItem | undefined;
    rangeTo(anchor: string, to: string): SelectionItem[] | undefined;
  }>();
  // The results' chunk (A22): taken at once when `app`'s idle preload has landed, else loaded now
  // ("Searching…" meanwhile). A failed load says so until the next keystroke, which retries.
  let chunk = $state(0);
  let chunkFailed = $state(false);
  const Results = $derived.by(() => {
    void chunk;
    return searching ? loadedSearch() : undefined;
  });
  $effect(() => {
    if (searching && !Results && !chunkFailed) {
      preloadSearch().then(
        () => chunk++,
        () => (chunkFailed = true),
      );
    }
  });
  // The Tag grouping's group rows (M5c R1): `widgets/TagGroupRow` is a lazy chunk, taken at once when
  // `app`'s idle preload has landed, else loaded when the grouping is Tag ("Loading…" meanwhile). A
  // failed load shows "Tags could not load" with a Retry button on every group slot (a plain button,
  // no live region per group); Retry asks again.
  let tagChunk = $state(0);
  let tagFailed = $state(false);
  const TagRow = $derived.by(() => {
    void tagChunk;
    return loadedTagGroupRow()?.default;
  });
  $effect(() => {
    if (v.groupBy === "tag" && !TagRow && !tagFailed) {
      loadTagGroupRow().then(
        () => tagChunk++,
        () => (tagFailed = true),
      );
    }
  });
  // The inline drafts (`TaskDraft`, `ListDraft`) are a lazy chunk (Motto 2026-11-20), loaded at mount; until it
  // lands a draft row stays empty, and a draft that mounts then focuses itself (both take focus on mount).
  let drafts = $state(loadedDrafts());
  onMount(() => {
    if (!drafts) loadDrafts().then((m) => (drafts = m), () => {});
  });
  /** Clears the search, synchronously (the list tree shows again), before a focus port acts on the tree (A27); `app` calls it on every panel change (M5a A7). */
  export function leaveSearch(): void {
    if (query !== "") flushSync(() => setQuery(""));
  }

  // The synced "hide completed tasks" preference (ADR 0011): no list shows its "Completed" block.
  const hideCompleted = $derived(preferences(e, userId).hideCompleted);
  // The synced "hide notes" preference (notes 2026-11-21): no note, nor its subtree, has a row.
  const hideNotes = $derived(preferences(e, userId).hideNotes);
  // The synced "hide completed subtasks" preference (owner 2026-11-24): shown by default, a parent's progress.
  const hideCompletedSubtasks = $derived(preferences(e, userId).hideCompletedSubtasks);
  // Celebrations (UX polish 2): a task with subtasks shows their progress ring.
  const celebrations = $derived(preferences(e, userId).celebrations);
  const tree = createSidebarRows(e, () => ({
    groupBy: v.groupBy,
    hideScheduled: v.hideScheduled,
    hideCompleted,
    hideNotes,
    hideCompletedSubtasks,
    collapsed: v.collapsed,
    doneOpen: v.doneOpen,
    lingering,
    draft,
    mode,
  }));
  onDestroy(tree.dispose);
  const rows = $derived(tree.rows);

  // One fixed height per pointer type (the `ui` density) plus the gap between pills: positions are
  // `index × rowHeight`.
  const coarseQuery = typeof matchMedia === "function" ? matchMedia("(pointer: coarse)") : undefined;
  let coarse = $state(coarseQuery?.matches ?? false);
  onMount(() => {
    const onChange = (ev: MediaQueryListEvent) => (coarse = ev.matches);
    coarseQuery?.addEventListener("change", onChange);
    return () => coarseQuery?.removeEventListener("change", onChange);
  });
  /** The skeleton's lists and their tasks, as the widths (%) of their grey bars. */
  const SKELETON: readonly { list: number; tasks: readonly number[] }[] = [
    { list: 44, tasks: [62, 48] },
    { list: 30, tasks: [70, 54, 40] },
    { list: 38, tasks: [50] },
  ];
  const rowHeight = $derived((coarse ? 44 : 32) + ROW_GAP);

  let list = $state<HTMLElement>();
  let scrollTop = $state(0);
  // The goals scroll with the tree (owner 2026-12-15: pinned above it, they hid the rows passing under them): they sit
  // at the top of the scroller's content, so the tree's rows start `rowsTop` px down; every row y (the window, a
  // reveal, `j` / `k`, a drop) is `rowsTop + index × rowHeight`. No goals in the backlog: 0 there. The window follows
  // the bound height; a reveal, a step and a drop read it live (the binding lands a frame after a change).
  let headBox = $state<HTMLElement>();
  let headHeight = $state(0);
  let goals = $state<HTMLElement>();
  let goalsHeight = $state(0);
  const rowsTop = $derived(backlog ? 0 : headHeight + goalsHeight);
  const rowsTopNow = () => (backlog ? 0 : (headBox?.offsetHeight ?? 0) + (goals?.offsetHeight ?? 0));
  let viewport = $state(typeof innerHeight === "number" ? innerHeight : 0);
  // Lazy O(1) row lookup maps, built on first lookup for the current `rows` array and reused across
  // focus / selection steps, tree keys and drafts without scanning 10k rows per keystroke.
  let indexedRows: readonly Row[] | undefined;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- pure lookup cache rebuilt per `rows` ref
  const byKey = new Map<string, number>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- pure lookup cache rebuilt per `rows` ref
  const byTaskId = new Map<string, number>();
  function ensureIndex(rs: readonly Row[]) {
    if (indexedRows === rs) return;
    indexedRows = rs;
    byKey.clear();
    byTaskId.clear();
    for (let i = 0; i < rs.length; i++) {
      const r = rs[i]!;
      byKey.set(r.key, i);
      if (r.kind === "task" && !byTaskId.has(r.id)) byTaskId.set(r.id, i);
    }
  }
  const indexOfKey = (key: string): number => (ensureIndex(rows), byKey.get(key) ?? -1);
  const firstTaskIndex = (id: string, rs: readonly Row[] = rows): number => (ensureIndex(rs), byTaskId.get(id) ?? -1);

  // The row holding keyboard focus stays mounted while it does, even outside the window; else the
  // selected row does (A28: `j` from a selection scrolled away, and its tint, need it).
  let focusedKey = $state<string | undefined>();
  const focusedIndex = $derived(focusedKey === undefined ? -1 : indexOfKey(focusedKey));
  // The selected row (spec §6.1): the row keyed `selectedKey`, else the task's first row.
  const selectedIndex = $derived.by(() => {
    if (selectedId === undefined) return -1;
    if (selectedKey !== undefined) {
      const keyed = indexOfKey(selectedKey);
      if (keyed >= 0 && rows[keyed]?.kind === "task") return keyed;
    }
    return firstTaskIndex(selectedId);
  });
  const FADE_PX = 28;
  const fadeTop = $derived(searching ? 0 : Math.min(FADE_PX, Math.max(0, Math.round(scrollTop))));
  const fadeBottom = $derived(
    searching || viewport <= 0 ? 0 : Math.min(FADE_PX, Math.max(0, Math.round(rowsTop + rows.length * rowHeight + 16 - (scrollTop + viewport)))),
  );
  const pinnedIndex = $derived(focusedIndex >= 0 ? focusedIndex : selectedIndex >= 0 ? selectedIndex : undefined);
  const range = $derived(visibleRange(scrollTop - rowsTop, viewport, rowHeight, rows.length, pinnedIndex));
  // Separate numbers, so a scroll inside the same window re-renders nothing.
  const start = $derived(range.start);
  const end = $derived(range.end);
  const pinned = $derived(range.pinned);
  // In row order, so the DOM (tab order) follows the tree.
  const shown = $derived.by(() => {
    const out: { row: Row; index: number }[] = [];
    const add = (i: number) => out.push({ row: rows[i] as Row, index: i });
    if (pinned !== undefined && pinned < start) add(pinned);
    // While a drag lifts rows out, the rows below slide up into view: render that many more.
    const last = Math.min(rows.length, end + (room?.lifted.count ?? 0));
    for (let i = start; i < last; i++) add(i);
    if (pinned !== undefined && pinned >= end) add(pinned);
    return out;
  });

  // Plain maps, filled by `bind:this`: the rows' focus and edit entry points for the focus port.
  // Task rows by row key (a task with two tags has two rows in Tag mode), lists by id, tag groups
  // by their collapse key (`t:<tagId>`, `t:none`).
  const taskRows: Record<string, { startEditing(): void; focusTitle(): void } | null | undefined> = {};
  const listRows: Record<string, { startEditing(): void; focusName(): void } | null | undefined> = {};
  const tagRows: Record<string, { startEditing(): void; focusName(): void } | null | undefined> = {};

  // The tree's scroll survives a search (spec §7.1). While it is `display: none` its offset reads
  // 0 and an engine may report that as a `scroll` (WebKit does), which `onscroll` ignores while
  // searching; when the tree shows again its offset is put back from `scrollTop` (whatever the
  // engine kept) and the viewport re-read, so the mounted window matches what is shown.
  // The field scrolls with the tree, so reaching it (`⌘F`, or the engine showing a focused field) moves the list before
  // the first letter: `beforeField` is the offset it was left at, dropped once the person scrolls the field out of view.
  let beforeField: number | undefined;
  let hiddenBySearch = false;
  $effect(() => {
    const s = searching;
    untrack(() => {
      if (!hiddenBySearch && s && !backlog && list) {
        scrollTop = beforeField ?? scrollTop;
        list.scrollTop = 0;
      } else if (hiddenBySearch && !s && list) {
        if (list.clientHeight > 0) viewport = list.clientHeight;
        // WebKit owes the caret of the cleared field a scroll, which would take the list to its top a frame later: focused
        // anew without one, it owes none.
        const caret = list.querySelector<HTMLElement>("input:focus");
        caret?.blur();
        list.scrollTop = scrollTop;
        caret?.focus({ preventScroll: true });
        scrollTop = list.scrollTop;
      }
      hiddenBySearch = s;
    });
  });

  /** Scrolls the window (instantly) so row `index` is in view, the least distance. */
  function reveal(index: number) {
    if (!list) return;
    // `viewport` follows a ResizeObserver and is 0 while the sidebar is hidden (narrow shell): after
    // a pane switch it is stale until the observer fires, so take the live height.
    if (list.clientHeight > 0) viewport = list.clientHeight;
    const above = rowsTopNow();
    const top = above + revealTop(list.scrollTop - above, list.clientHeight, rowHeight, index);
    if (top === list.scrollTop) return;
    list.scrollTop = top;
    scrollTop = list.scrollTop;
  }

  const mounted = (key: string) => list?.querySelector(`[data-key="${CSS.escape(key)}"]`) ?? null;

  /** Runs `fn` once row `key` is mounted: now, or after scrolling the window to it; never for a row that is not in the tree. */
  function withRow(key: string, fn: () => void) {
    if (mounted(key)) return fn();
    const i = indexOfKey(key);
    if (i < 0) return;
    reveal(i);
    void tick().then(() => {
      if (mounted(key)) fn();
    });
  }

  /** Focuses a mounted row's main control (a task's title, a list's or tag's name, else its first button or input). */
  function focusControl(r: Row) {
    if (r.kind === "task") taskRows[r.key]?.focusTitle();
    else if (r.kind === "list") listRows[r.id]?.focusName();
    else if (r.kind === "group" && r.group.by === "tag") tagRows[tagGroupKey(r.group.tagId)]?.focusName();
    else mounted(r.key)?.querySelector<HTMLElement>("button, input")?.focus();
  }

  function focusRow(key: string) {
    withRow(key, () => {
      const i = indexOfKey(key);
      if (i >= 0) focusControl(rows[i]!);
    });
  }

  /** Scrolls row `i` into view (the least distance), then focuses its main control (after a tick when it was outside the window). */
  function goTo(i: number) {
    const r = rows[i];
    if (!r) return;
    reveal(i);
    withRow(r.key, () => focusControl(r));
  }

  /**
   * `j` / `k` (M4c spec §6.2, A10): focuses the next (1) / previous (-1) task row and returns it as
   * the selection; `undefined` when there is none in that direction. In a search, the results'
   * rows. It starts at the selected row, else the focused one, else the first row wholly in view
   * (`j`) / the last (`k`).
   */
  export function stepSelection(by: 1 | -1): SelectionItem | undefined {
    if (searching) return results?.step(by);
    let from = selectedIndex >= 0 ? selectedIndex : focusedIndex;
    if (from < 0) {
      const top = (list?.scrollTop ?? 0) - rowsTopNow();
      const height = list?.clientHeight ?? 0;
      from = by === 1 ? Math.ceil(top / rowHeight) - 1 : Math.floor((top + height) / rowHeight);
    }
    const i = nextTaskRow(rows, from, by);
    const r = i === undefined ? undefined : rows[i];
    if (r?.kind !== "task") return undefined;
    goTo(i!);
    return { id: r.id, surface: "sidebar", key: r.key };
  }

  /**
   * A Shift-click range (ADR 0023, `app`'s `createSelection({range})`): the task rows from the row
   * keyed `anchor` to the row keyed `to`, both included, in row order (list, group, toggle, add and
   * draft rows skipped; only rows in the tree count, so a collapsed child or a hidden scheduled task
   * is none); in a search, the results' rows. `undefined` when either key is not a shown row.
   */
  export function rangeTo(anchor: string, to: string): SelectionItem[] | undefined {
    if (searching) return results?.rangeTo(anchor, to);
    return rangeOf(rows, anchor, to);
  }

  /**
   * A Shift-click range over lists (ADR 0039, `app`'s `createSelection({listRange})`): the custom list rows from
   * `anchor` to `to`, both included, in row order whichever comes first (task rows, the Inbox and the sublists of a
   * collapsed list are not shown rows or not custom lists, so skipped). `undefined` when either is not a shown
   * row, and while searching (the list rows are gone).
   */
  export function listRangeTo(anchor: string, to: string): string[] | undefined {
    if (searching) return undefined;
    const a = indexOfKey(`l:${anchor}`);
    const b = indexOfKey(`l:${to}`);
    if (a < 0 || b < 0) return undefined;
    const out: string[] = [];
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) {
      const r = rows[i]!;
      if (r.kind === "list" && !r.inbox) out.push(r.id);
    }
    return out;
  }

  // The list set needs the list rows (ADR 0039): a search or a grouping but List removes them, so the set goes.
  $effect(() => {
    if (lists !== undefined && lists.size > 0 && (searching || v.groupBy !== "list")) onlistsgone?.();
  });
  /** A list of the set (≥ 2 lists) is a member: its menu is the set's. */
  const listSet = $derived(lists !== undefined && lists.size > 1 ? [...lists] : undefined);

  // Tree keys (spec §6.3, A12): local UI over the rows, from the row holding focus. Ignored with a
  // modifier (`alt+↑` is Move up, `shift+←` a day earlier: the window's) and inside a text input
  // or an open menu; a checkbox is a row control like the buttons. Every one of the six keys on a
  // row is taken (`preventDefault`), also when it does nothing there, so `←` / `→` on a leaf never
  // reach the window's period jumps and `↑` / `↓` never scroll the list natively. `isTreeKey` says
  // whether a key is one whatever the row, so other keys cost no row scan. The handler (`treeKey`)
  // is a lazy chunk (M5c R1): a key pressed before it has landed is taken now and queued (below).
  /** Applies `key` from the row keyed `rowKey`; the key of the row focus goes to (else `rowKey`), undefined when the row is gone. */
  function applyTreeKey(m: typeof import("./tree-keys"), rowKey: string, key: string): string | undefined {
    const index = indexOfKey(rowKey);
    if (index < 0) return undefined;
    const a = m.treeKey(rows, index, key);
    if (!a) return rowKey;
    if ("focus" in a) {
      goTo(a.focus);
      return rows[a.focus]?.key ?? rowKey;
    }
    commands.run(a.command, a.args);
    return rowKey;
  }
  // Keys pressed before the chunk lands queue up, in order: the first is applied from the row that
  // had focus, each later one from the row the one before moved to. The queue is dropped when focus
  // has left that row (or the sidebar) by then, or when the load fails (the next key retries).
  let keyQueue: { rowKey: string; keys: string[] } | undefined;
  function flushTreeKeys(m: typeof import("./tree-keys")) {
    const q = keyQueue;
    keyQueue = undefined;
    if (!q) return;
    const held = document.activeElement?.closest("[data-key]")?.getAttribute("data-key");
    if (held !== q.rowKey || !list?.contains(document.activeElement)) return;
    let at: string | undefined = q.rowKey;
    for (const key of q.keys) {
      if (at === undefined) return;
      at = applyTreeKey(m, at, key);
    }
  }
  function onTreeKey(ev: KeyboardEvent) {
    if (ev.defaultPrevented || ev.isComposing || ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    if (!isTreeKey(ev.key) || !(ev.target instanceof Element)) return;
    if (ev.target.closest('input:not([type="checkbox"]), textarea, [contenteditable]:not([contenteditable="false"]), [role="menu"]')) return;
    const rowKey = ev.target.closest("[data-key]")?.getAttribute("data-key");
    if (rowKey == null || indexOfKey(rowKey) < 0) return;
    ev.preventDefault();
    const m = loadedTreeKeys();
    if (m) {
      applyTreeKey(m, rowKey, ev.key);
      return;
    }
    if (keyQueue) {
      keyQueue.keys.push(ev.key);
      return;
    }
    keyQueue = { rowKey, keys: [ev.key] };
    loadTreeKeys().then(flushTreeKeys, () => (keyQueue = undefined));
  }

  /** `app`'s focus port for `{kind: "search"}` (`app.search`, `⌘F`): the field, its text selected. */
  export function focusSearch(): void {
    if (!backlog && list) {
      beforeField ??= scrollTop;
      list.scrollTop = 0;
    }
    field?.focus();
  }

  /** The group `c` means here when no group is given: the target list (or the Inbox), priority or tag (or "No tags"). */
  function targetGroup(): AddTarget | undefined {
    if (v.groupBy === "priority") return { by: "priority", priority: v.targetPriority };
    if (v.groupBy === "tag") {
      const tag = v.targetTagId === null ? undefined : e.tags.get(v.targetTagId);
      return { by: "tag", tagId: tag && !tag.deletedAt ? tag.id : null };
    }
    const l = v.targetListId === undefined ? undefined : e.lists.get(v.targetListId);
    const id = l && !l.deletedAt ? l.id : inbox;
    return id === undefined ? undefined : { by: "list", listId: id };
  }

  /**
   * `app`'s focus port for `{kind: "newTask", group}` (`c`, a "+ Add task" row, M4b spec §8.4):
   * clears the search, opens the group's draft (`task.new` has expanded it), scrolls it into view
   * and focuses it. A group that is not in the tree (a list or tag gone meanwhile) opens nothing.
   */
  export function openTaskDraft(group?: AddTarget, top?: true): void {
    // Without access no draft opens (billing spec §5.4): `task.new` was refused before its port, the paywall opens.
    if (!commands.canEdit) return;
    const g = group ?? targetGroup();
    if (g === undefined) return;
    leaveSearch();
    // `top` (UX polish 4, a list row's "+"): the list's draft right after its row, creating at the top.
    const next = top && g.by === "list" ? { task: g, top } : { task: g };
    draft = next;
    void tick().then(() => {
      if (draft !== next) return;
      const key = "top" in next && g.by === "list" ? `o:${g.listId}` : `n:${addTargetKey(g)}`;
      if (indexOfKey(key) < 0) draft = undefined;
      else withRow(key, () => mounted(key)?.querySelector("input")?.focus());
    });
  }

  /**
   * `app`'s focus port for `{kind: "newSubtask", parentId}` (add-subtask spec 2026-11-20): clears the search
   * and opens the inline subtask draft after the task's subtasks (`task.newSubtask` has expanded its path).
   * Where no draft row comes (Priority and Tag mode; a scheduled task the sidebar hides) it opens the
   * task's editor instead, whose subtask list adds subtasks.
   */
  export function openSubtaskDraft(parentId: string): void {
    if (!commands.canEdit) return; // as `openTaskDraft`
    leaveSearch();
    const next = { subtask: parentId };
    draft = next;
    void tick().then(() => {
      if (draft !== next) return;
      const key = `s:${parentId}`;
      if (indexOfKey(key) >= 0) return withRow(key, () => mounted(key)?.querySelector("input")?.focus());
      draft = undefined;
      commands.run("task.open", { id: parentId, subtask: true });
    });
  }

  /** The subtask draft of `parentId` closed (Esc, blur): unless another draft replaced it meanwhile. */
  function closeSubtaskDraft(parentId: string) {
    if (draft && "subtask" in draft && draft.subtask === parentId) draft = undefined;
  }

  /** `app`'s focus port for `{kind: "taskTitle", id}`: the task's (first) row, if in the tree or the results, switches to its input. */
  export function focusTaskTitle(id: string): void {
    if (searching) return results?.focusTaskTitle(id);
    const i = firstTaskIndex(id);
    if (i >= 0) {
      const key = rows[i]!.key;
      withRow(key, () => taskRows[key]?.startEditing());
    }
  }

  /** `app`'s focus port for `{kind: "newList", parentId}`: the inline input at the list's future position. */
  export function startNewList(parentId: string | null): void {
    leaveSearch();
    draft = { list: { parentId } };
  }

  /** `app`'s focus port for `{kind: "listName", id}`: the list row (if in the tree) switches to its input. */
  export function focusListName(id: string): void {
    leaveSearch();
    withRow(`l:${id}`, () => listRows[id]?.startEditing());
  }

  /**
   * `app`'s focus port for `{kind: "listRow", id}`: the list's row (if in the tree; scrolled into
   * view first) takes focus on its name button, which `onfocusin` turns into the new-task target.
   * A search is cleared first (A27: `g i`, a list reveal).
   */
  export function focusListRow(id: string): void {
    leaveSearch();
    withRow(`l:${id}`, () => listRows[id]?.focusName());
  }

  /** `app`'s focus port for `{kind: "tagName", id}`: the tag's group header (Tag mode) switches to its input. */
  export function focusTagName(id: string): void {
    leaveSearch();
    withRow(`g:${tagGroupKey(id)}`, () => tagRows[tagGroupKey(id)]?.startEditing());
  }

  function closeDraft() {
    draft = undefined;
  }

  /** The task draft of `group` closed (Esc, blur): unless another draft replaced it meanwhile. */
  function closeTaskDraft(group: AddTarget, top?: true) {
    if (draft && "task" in draft && sameAddTarget(draft.task, group) && draft.top === top) draft = undefined;
  }

  // A row that appears right after a command ran here (a create, an undo that restores one, the
  // draft) is scrolled into view, by its index. A row arriving from another device is not: the flag
  // lives only until the reactive update of the command has been applied (`engine.mutate` is
  // synchronous).
  let afterRun = false;
  onMount(() =>
    commands.onHistoryChange(() => {
      afterRun = true;
      setTimeout(() => (afterRun = false));
    }),
  );

  // Closed: done, or won't do (Won't do 2026-11-22, spec §5.4: its row stays in place showing the ✕ for the same while,
  // with no moment, so a single won't do is seen before the row moves to "Completed").
  const isDone = (id: string) => {
    const t = e.tasks.get(id);
    return t !== undefined && !t.deletedAt && isClosed(t);
  };
  const isOpenIn = (rs: readonly Row[], id: string): boolean => {
    const i = firstTaskIndex(id, rs);
    return i >= 0 && rs[i]!.kind === "task" && !rs[i]!.done;
  };

  // The completion moment (spec M2a §3.6, ruling R9): a task completed by a command of this tab (the
  // row's checkbox or menu, also an undo/redo) keeps its mounted row, now checked, in its place
  // while the Checkbox plays its animation, then moves to "Completed". The store changed at once;
  // only the rendering lingers (`model/sidebar` places lingering rows, R8). Before the DOM update,
  // the ids that just left the open rows for done start lingering, so the row is never unmounted. A
  // completion from another device moves at once, and so does every completion under reduced motion.
  // The Checkbox's animation (`COMPLETE_MS`, ui/motion.ts), plus a few frames so it ends before the move.
  const LINGER_MS = COMPLETE_MS + 50;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- timers are not rendered
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  onDestroy(() => timers.forEach(clearTimeout));
  const reducedMotion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : undefined;
  let lingerSeen: readonly Row[] = [];
  let lingerMode = untrack(() => mode);
  $effect.pre(() => {
    const cur = rows;
    const before = lingerSeen;
    lingerSeen = cur;
    const switched = mode !== lingerMode;
    lingerMode = mode;
    untrack(() => {
      // A panel switch ends every linger (controller ruling C3): a task just completed in the lists
      // would otherwise show as a root of the backlog (done rows show there only while lingering).
      if (switched) {
        if (lingering.size > 0) {
          timers.forEach(clearTimeout);
          timers.clear();
          lingering.clear();
        }
        return;
      }
      const animate = afterRun && !(reducedMotion?.matches ?? false);
      if (!animate && lingering.size === 0) return;
      // A lingering task that is open again (undone meanwhile) simply stays where it is: O(lingering.size).
      for (const id of lingering) if (isOpenIn(cur, id)) endLinger(id);
      if (!animate) return;
      // Single pass over `before` without building any 10k-entry Set of open ids.
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- scratch set for Tag-mode duplicate rows
      const seen = new Set<string>();
      for (const r of before) {
        if (r.kind !== "task" || r.done || seen.has(r.id) || isOpenIn(cur, r.id) || !isDone(r.id)) continue;
        seen.add(r.id);
        clearTimeout(timers.get(r.id));
        timers.set(r.id, setTimeout(() => endLinger(r.id), LINGER_MS));
        lingering.add(r.id);
      }
    });
  });
  function endLinger(id: string) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    lingering.delete(id);
  }

  // Scroll a fresh row into view (see `afterRun`). Switching the grouping or the panel replaces every row: no scroll.
  const isScrollable = (r: Row) => r.kind === "task" || r.kind === "list" || r.kind === "list-draft";
  let scrollSeen: readonly Row[] = [];
  let scrollMode = untrack(() => `${v.groupBy}:${mode}`);
  $effect(() => {
    const cur = rows;
    const prev = scrollSeen;
    const now = `${v.groupBy}:${mode}`;
    scrollSeen = cur;
    const switched = now !== scrollMode;
    scrollMode = now;
    if (!afterRun || switched) return;
    untrack(() => {
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- scratch set, never rendered
      const had = new Set<string>();
      for (const r of prev) if (isScrollable(r)) had.add(r.key);
      for (let i = 0; i < cur.length; i++) {
        const r = cur[i]!;
        if (!isScrollable(r) || had.has(r.key)) continue;
        // A task created from the draft: the draft below it stays in view too.
        reveal(cur[i + 1]?.kind === "task-draft" || cur[i + 1]?.kind === "subtask-draft" ? i + 1 : i);
        return;
      }
    });
  });

  // Keyboard focus survives its row leaving (completed, deleted, moved, collapsed away): the browser
  // drops it to the page when the focused element is removed. Before the update we note which row
  // holds focus; after it, if focus fell to the page, it goes to `focusTarget` over the row keys (the
  // same row if it only moved, else the next row of its kind, else the previous one) or, with no
  // such row left, to the search field (A30). The closed list draft hands focus to the list it
  // created; a closed task draft (`n:<group>`) to its "+ Add task" row (`a:<group>`), and an add row
  // replaced by its draft to the draft. A change that leaves focus anywhere else is not touched.
  let focusSeen: readonly Row[] = [];
  let held: string | undefined;
  $effect.pre(() => {
    void rows;
    const el = document.activeElement;
    held = list && el && list.contains(el) ? (el.closest("[data-key]")?.getAttribute("data-key") ?? undefined) : undefined;
  });
  $effect(() => {
    const next = rows;
    const was = held;
    const prev = focusSeen;
    held = undefined;
    focusSeen = next;
    if (was === undefined) return;
    // After a tick, so a row that moved has registered its new instance in the row maps.
    void tick().then(() => {
      const a = document.activeElement;
      if (a && a !== document.body) return;
      const prevKeys = prev.map((r) => r.key);
      const nextKeys = next.map((r) => r.key);
      const created = was === "draft" ? firstNewId(nextKeys.filter((k) => k.startsWith("l:")), new Set(prevKeys)) : undefined;
      // A closed subtask draft (`s:<parent>`) hands focus to its parent's row (`t:<parent>`).
      // A closed top draft (`o:<list>`) to its list's row (`l:<list>`).
      const twin = was.startsWith("n:") ? `a:${was.slice(2)}` : was.startsWith("a:") ? `n:${was.slice(2)}` : was.startsWith("s:") ? `t:${was.slice(2)}` : was.startsWith("o:") ? `l:${was.slice(2)}` : undefined;
      const key = created ?? (twin !== undefined && nextKeys.includes(twin) ? twin : focusTarget(prevKeys, nextKeys, was));
      if (key !== undefined) focusRow(key);
      else field?.focus();
    });
  });

  // Where `c` creates (M4b spec §8.4): the list of the row last focused or clicked here (a list, a
  // task → its list, a "Completed" toggle, an add row); in Priority mode the priority of the
  // last-focused group; in Tag mode its tag (`data-tag`, "" = "No tags").
  function noteTarget(ev: Event) {
    const el = ev.target instanceof Element ? ev.target.closest("[data-key]") : null;
    if (!el || !list?.contains(el)) return;
    const priority = el.getAttribute("data-priority");
    const tag = el.getAttribute("data-tag");
    const listId = el.getAttribute("data-list");
    if (priority !== null) v.setTarget(v.targetListId, Number(priority) as Priority);
    else if (tag !== null) v.setTarget(v.targetListId, undefined, tag === "" ? null : tag);
    else if (listId !== null) v.setTarget(listId);
  }

  function onfocusin(ev: FocusEvent) {
    noteTarget(ev);
    const el = ev.target instanceof Element ? ev.target.closest("[data-key]") : null;
    focusedKey = el?.getAttribute("data-key") ?? undefined;
  }

  function onfocusout(ev: FocusEvent) {
    const to = ev.relatedTarget;
    if (!(to instanceof Node) || !list?.contains(to)) focusedKey = undefined;
  }

  // Drag-and-drop (spec M2b §5.4, M2c §5.3): `model/drop` resolves the target against the rows
  // current at that moment (a task before / after / inside a task, onto a list, onto a priority or
  // tag group); a drop is exactly one command. Done and lingering tasks and the Inbox are no sources.
  // A mouse drag of a row whose task is a member of the selected set drags the set (multi-selection spec §7, R10;
  // touch and pen drag the row alone, ADR 0023:
  // `liftGroup` as the drag starts); its drop is the set form of the same command, over every member
  // in the sidebar's reading order (`groupItems`: the members' rows in row order, then the rowless ones,
  // a hidden scheduled task or a calendar pick, in the calendar's reading order; D18).
  // In the backlog nothing drops inside the panel and lists are no sources (A13): a task drags to
  // the calendar's zones only (a drop on a day schedules it, which takes it out, A15).
  const NO_DROP = { target: { kind: "none" }, indicator: { kind: "none" } } as const;
  const rules = {
    canMoveList: (id: string, parentId: string | null) => canMoveList(e, id, parentId),
    canNest: (id: string, parentTaskId: string | null, listId: string) => canNest(e, id, parentTaskId, listId),
    doneSubtasks: () => !hideCompletedSubtasks,
  };
  /** The rules of a ⌥ drop: the move's, as a copy (`DropRules.copy`). */
  const copyRules: DropRules = { ...rules, copy: true };
  /**
   * A drop is exactly one command (a group's: the set form, one undo step); with ⌥ (`copy`) a `task.duplicate`
   * of the same members at the move's target (duplicate spec §6.3).
   */
  function runDrop(item: DragItem, t: DropTarget, copy: boolean) {
    const items = item.kind === "task" && item.group !== undefined && item.group.length > 1 ? groupItems(tree.rows, item.group, e, deviceZone()) : undefined;
    if (copy && t.kind !== "list-move" && t.kind !== "none") {
      commands.run("task.duplicate", { items: items ?? [{ id: item.id }], to: t });
      return;
    }
    if (item.kind === "list" && item.group !== undefined && t.kind === "list-move") {
      commands.run("list.move", { ids: item.group, parentId: t.parentId, index: t.index });
      return;
    }
    if (items) {
      const ids = items.map(({ id }) => ({ id }));
      if (t.kind === "task-move") commands.run("task.move", { items: ids, listId: t.listId, parentId: t.parentTaskId, index: t.index });
      else if (t.kind === "task-priority") commands.run("task.setPriority", { items: ids, priority: t.priority });
      else if (t.kind === "task-retag") commands.run("task.retag", { items, to: t.to });
      return;
    }
    if (t.kind === "task-move") commands.run("task.move", { id: item.id, listId: t.listId, parentId: t.parentTaskId, index: t.index });
    else if (t.kind === "task-priority") commands.run("task.setPriority", { id: item.id, priority: t.priority });
    else if (t.kind === "task-retag") commands.run("task.retag", { id: item.id, from: t.from, to: t.to });
    else if (t.kind === "list-move") commands.run("list.move", { id: item.id, parentId: t.parentId, index: t.index });
  }
  const drag = createDrag<DragItem, DropTarget>({
    zones: untrack(() => zones),
    scroller: () => list,
    // Over the goals (above the rows) `resolveDrop` finds no row: no drop.
    resolve: (item, y, copy) => (backlog ? NO_DROP : resolveDrop(tree.rows, item, y - rowsTopNow(), rowHeight, copy ? copyRules : rules)),
    drop: runDrop,
    copies: (item) => item.kind === "task",
    lift: (item, pointer) => liftGroup(item, group, pointer, lists, (ids) => listTreeOrder(e, [...ids]).map((l) => l.id)),
  });
  onDestroy(drag.dispose);
  $effect(() => {
    const d = drag.active === undefined ? undefined : { away: drag.overZone, task: drag.active.kind === "task" };
    untrack(() => ondrag?.(d));
  });
  /** The Inbox's open tasks as its row counts them. */
  export function inboxCount(): number {
    const row = tree.rows.find((r) => r.kind === "list" && r.id === inbox);
    return row?.kind === "list" ? row.openCount : 0;
  }

  // Outside drops (subtask-drag spec, calendar-to-sidebar spec): a drag from elsewhere (the task editor's
  // subtasks, a calendar card) over the list. The zone is the lazy `outside-zone` chunk's (preloaded at idle,
  // notes 2026-11-21 shell cut): registered once it lands, so a drag before that finds no zone here.
  let outsideIndicator = $state.raw<DropIndicator>({ kind: "none" });
  function showOutside(indicator: DropIndicator) {
    if (JSON.stringify(indicator) !== JSON.stringify(outsideIndicator)) outsideIndicator = indicator;
  }
  onMount(() => {
    let off: (() => void) | undefined;
    let gone = false;
    loadOutsideZone().then(
      (m) => {
        if (gone) return;
        off = untrack(() => zones).register(
          m.createOutsideZone({
            engine: e,
            commands,
            list: () => list,
            closed: () => backlog || searching,
            rows: () => tree.rows,
            rowHeight: () => rowHeight,
            rowsTop: rowsTopNow,
            rules,
            hidden: () => ({ scheduled: v.hideScheduled, notes: hideNotes }),
            beside: () => bare,
            runDrop,
            show: showOutside,
          }),
        );
      },
      () => {},
    );
    return () => {
      gone = true;
      off?.();
    };
  });
  /** The indicator drawn over the rows: the sidebar's own drag's, else an outside drag's. */
  const indicator = $derived(drag.active !== undefined ? drag.indicator : outsideIndicator);
  const dragged = $derived(
    drag.active === undefined ? undefined : drag.active.kind === "task" ? (drag.active.key ?? `t:${drag.active.id}`) : `l:${drag.active.id}`,
  );
  const ghostRow = $derived.by(() => {
    if (dragged === undefined) return undefined;
    const i = indexOfKey(dragged);
    return i >= 0 ? rows[i] : undefined;
  });
  /** A group drag's members (their rows dim; the grabbed row lifts out, R10). */
  const members = $derived(
    drag.active?.kind === "task" && drag.active.group !== undefined
      ? new Set(drag.active.group.map((m) => m.id))
      : drag.active?.kind === "list" && drag.active.group !== undefined
        ? new Set(drag.active.group)
        : undefined,
  );
  // The dragged item vanished (trashed or moved away by another tab, a mode switch): nothing is
  // left to drop, so the drag ends instead of dropping a stale id (Review Focus 4).
  $effect(() => {
    if (drag.active !== undefined && ghostRow === undefined) drag.cancel();
  });

  // Making room while a drag is over the list (ADR 0021's make-room, `model/make-room`, as the calendar
  // header does it): the dragged row and its visible subtree are lifted out (hidden; the ghost stands for
  // them) and their hole moves to a line drop, the rows between sliding by its size; it opens right under
  // the pointer, since the drop resolves on the rows as they are. Any other indicator (inside, none,
  // blocked) leaves the hole where it was. A preview by `translate` only; the drop's new rows show at once
  // (the drag's end and the drop are one flush).
  // A copy lifts nothing (the originals stay, spec §6.3): no rows leave and the gap, one row, opens at the line only.
  // O(1) slot arithmetic matching `model/make-room` for contiguous `rows` indices without allocating
  // a 10k-element array per pointer move during a drag.
  const room = $derived.by(() => {
    if (drag.active === undefined || drag.overZone || backlog) return undefined;
    const copy = drag.copy;
    const lifted = copy ? { start: 0, count: 0 } : liftedRows(rows, drag.active);
    if (lifted === undefined) return undefined;
    const end = lifted.start + lifted.count;
    const ind = drag.indicator;
    const line = ind.kind === "line" ? (ind.beforeRow >= end ? ind.beforeRow - lifted.count : Math.min(ind.beforeRow, lifted.start)) : undefined;
    const size = copy ? 1 : lifted.count;
    const at = copy ? line : (line ?? lifted.start);
    const rem = rows.length - lifted.count;
    return { lifted, end, size, at, len: rows.length, gap: line === undefined || at === undefined ? undefined : Math.min(at, rem) };
  });
  /** Row `i`'s slide while the list makes room, as an inline `translate`; none for a row that stays. */
  const slideOf = (i: number): string | undefined => {
    if (room === undefined || (i >= room.lifted.start && i < room.end)) return undefined;
    const j = i < room.lifted.start ? i : i - room.lifted.count;
    const slot = room.at !== undefined && j >= room.at ? j + room.size : j;
    return slot > room.len || slot === i ? undefined : `0 ${(slot - i) * rowHeight}px`;
  };
  const liftedOut = (i: number): boolean => room !== undefined && i >= room.lifted.start && i < room.end;

  const PRIORITY_LABELS: Record<Priority, string> = { 3: t("High"), 2: t("Medium"), 1: t("Low"), 0: tc("priority", "None") };
  /** A group's name for its add row's accessible name: the list's (the Inbox in the UI language), the priority's, the tag's or "No tags". */
  function groupLabel(g: AddTarget): string {
    if (g.by === "list") {
      const l = e.lists.get(g.listId);
      return l === undefined ? "" : listDisplayName(l, inbox);
    }
    if (g.by === "priority") return PRIORITY_LABELS[g.priority];
    return g.tagId === null ? t("No tags") : (e.tags.get(g.tagId)?.name ?? "");
  }
  const addName = (g: AddTarget) => (backlog ? t("Add backlog task to {group}", { group: groupLabel(g) }) : t("Add task to {group}", { group: groupLabel(g) }));

  // The header (M5a A4, A5): ⋯ "More" opens the panel menu; the backlog adds its × (`nav.backlog`). The
  // grouping is in it (UX polish 2026-11-19: the List / Priority / Tag switch crowded the header): the two
  // groupings not shown (the current one's command is unavailable, so the menu drops it).
  const GROUPINGS: GroupBy[] = ["list", "priority", "tag"];
  const PANEL_MENU = [
    { header: t("Group by") },
    ...GROUPINGS.map((by) => ({ id: "sidebar.groupBy" as const, args: { by } })),
    { header: t("View") },
    { id: "sidebar.toggleScheduled" as const },
    { id: "sidebar.toggleCompleted" as const },
    { id: "sidebar.toggleNotes" as const },
    { id: "sidebar.toggleCompletedSubtasks" as const },
    { header: t("Panels") },
    { id: "nav.backlog" as const },
    { id: "nav.trash" as const },
  ];
  let moreOpen = $state(false);
  // The header's buttons: Collapse all (Lists only, matching Android/iOS), ⋯ "More", the backlog's × last.
  // Hiding the panel is the calendar toolbar's button (one place whether the panel is open or hidden, UX polish 2026-11-19).
  const collapseLabel = $derived(backlog ? "" : commands.title("sidebar.toggleCollapseAll"));
  let tools = $state<HTMLElement>();
  const moreButton = () => (tools?.firstElementChild as HTMLElement | null) ?? undefined;
  /** `app`'s focus port for `{kind: "panel"}` (A4): the × in the backlog, else ⋯ "More" (the last button either way). */
  export function focusHeader(): void {
    (tools?.lastElementChild as HTMLElement | null)?.focus();
  }
</script>

<aside class="sidebar" aria-label={panelName} data-surface="sidebar" {hidden} style:--sidebar-w={width}>
  {#if backlog}
    <header class="head">
      <h2 class="title">{title}</h2>
      <span bind:this={tools} class="tools">
        <IconButton label={t("More")} onclick={() => (moreOpen = !moreOpen)}><Icon name="more-horizontal" size={14} /></IconButton>
        <IconButton label={commands.title("nav.backlog")} onclick={() => commands.run("nav.backlog")}><Icon name="x" size={14} /></IconButton>
      </span>
    </header>
    <div class="field">
      <SearchField
        bind:this={field}
        bind:value={() => query, setQuery}
        ondown={() => results?.focusFirst()}
        onenter={() => results?.openFirst()}
      />
    </div>
  {/if}
  {#if moreOpen}
    <CommandMenu {commands} anchor={moreButton()} entries={PANEL_MENU} onclose={() => (moreOpen = false)} />
  {/if}
  <!-- Before the tree in Backlog mode; in Lists mode results render inside `.list` below the scrolling header. -->
  {#if backlog && searching}
    {#if Results}
      <Results
        bind:this={results}
        bind:doneOpen
        bind:answer
        engine={e}
        {commands}
        {search}
        {query}
        {zones}
        {userId}
        {selectedId}
        {selectedKey}
        {group}
        onfield={() => field?.focus()}
      />
    {:else if chunkFailed}
      <p class="status" role="status">{t("Search could not load. Type to try again.")}</p>
    {:else}
      <p class="status" role="status">{t("Searching…")}</p>
    {/if}
  {/if}
  <!-- Hidden, not unmounted, while Backlog results show; in Lists mode the tree and goals hide inside while the header stays mounted. -->
  <div class="list-wrap" hidden={backlog && searching}>
  <div
    bind:this={list}
    bind:clientHeight={viewport}
    class="list"
    class:searching={!backlog && searching}
    class:dragging={drag.active !== undefined}
    class:copying={drag.copy}
    class:blocked={indicator.kind === "blocked"}
    data-drop={drag.active === undefined ? undefined : indicator.kind === "none" || indicator.kind === "blocked" ? "none" : "ok"}
    onscroll={() => {
      if (!list || searching) return;
      scrollTop = list.scrollTop;
      if (scrollTop > headHeight) beforeField = undefined;
    }}
    {onfocusin}
    {onfocusout}
  >
    {#if !backlog}
      <div bind:this={headBox} class="head-box" hidden={bare} bind:offsetHeight={headHeight}>
        <header class="head compact">
          <h2 class="sr-only">{title}</h2>
          <!-- A letter typed into a field out of view: WebKit moves the list to it first, so the place is kept before. -->
          <div class="head-search" onfocusin={() => (beforeField = scrollTop)} onbeforeinput={() => scrollTop > headHeight && (beforeField = scrollTop)}>
            <SearchField
              bind:this={field}
              bind:value={() => query, setQuery}
              ondown={() => results?.focusFirst()}
              onenter={() => results?.openFirst()}
            />
          </div>
          <span bind:this={tools} class="tools">
            <IconButton label={collapseLabel} onclick={() => commands.run("sidebar.toggleCollapseAll")}>
              <Icon name={collapseLabel === t("Expand all") ? "chevrons-up-down" : "chevrons-down-up"} size={14} />
            </IconButton>
            <IconButton label={t("More")} onclick={() => (moreOpen = !moreOpen)}><Icon name="more-horizontal" size={14} /></IconButton>
          </span>
        </header>
      </div>
      {#if searching}
        {#if Results}
          <Results
            bind:this={results}
            bind:doneOpen
            bind:answer
            engine={e}
            {commands}
            {search}
            {query}
            {zones}
            {userId}
            {selectedId}
            {selectedKey}
            {group}
            onfield={() => field?.focus()}
          />
        {:else if chunkFailed}
          <p class="status" role="status">{t("Search could not load. Type to try again.")}</p>
        {:else}
          <p class="status" role="status">{t("Searching…")}</p>
        {/if}
      {/if}
      <div bind:this={goals} class="goals" hidden={searching || bare} bind:offsetHeight={goalsHeight}>
        <GoalsSection engine={e} {commands} {userId} {activeGoalId} collapsed={v.collapsed.has("goals")} synced={inbox !== undefined} {goalBar} />
      </div>
    {/if}
    {#if inbox === undefined}
      <!-- Before the Inbox arrives: the tree's shape in grey (lists and their tasks), shown only after 300 ms so a load from
           the device's cache never flashes it; the words stay for a screen reader (UX polish 2026-12-21). -->
      <div class="skeleton" role="status" hidden={!backlog && searching}>
        <span class="sr-only">{t("Syncing…")}</span>
        {#each SKELETON as { list, tasks }, i (i)}
          <div class="sk-row sk-list" aria-hidden="true"><span class="sk-dot"></span><span class="sk-bar" style:width="{list}%"></span></div>
          {#each tasks as width, j (j)}
            <div class="sk-row sk-task" aria-hidden="true"><span class="sk-box"></span><span class="sk-bar" style:width="{width}%"></span></div>
          {/each}
        {/each}
      </div>
    {:else if backlog && rows.length === 0}
      <p class="status" role="status">{t("The backlog is empty")}</p>
      <p class="status">{t("Press B on a task to move it here.")}</p>
    {:else}
      <div
        class="rows"
        class:gliding={drag.active !== undefined}
        hidden={!backlog && searching}
        role="presentation"
        style:height="{rows.length * rowHeight}px"
        onpointerdown={noteTarget}
        onkeydown={onTreeKey}
      >
        {#each shown as s (s.row.key)}
          {@const r = s.row}
          {#if r.kind === "list"}
            {@const l = e.lists.get(r.id)}
            <div
              class="slot"
              class:dragged={dragged === r.key || members?.has(r.id)}
              class:selected={lists?.has(r.id)}
              style:top="{s.index * rowHeight}px" style:translate={slideOf(s.index)} class:lifted={liftedOut(s.index)}
              style:height="{rowHeight}px"
              data-key={r.key}
              data-depth={r.depth}
              data-list={r.id}
              data-list-id={r.id}
              data-list-item={r.inbox || backlog ? undefined : r.id}
              use:drag.source={{ item: { kind: "list", id: r.id }, enabled: !r.inbox && !backlog && commands.canEdit }}
            >
              {#if l}
                <ListRow
                  bind:this={listRows[r.id]}
                  list={l}
                  depth={r.depth}
                  collapsed={r.collapsed}
                  openCount={r.openCount}
                  inbox={r.inbox}
                  zero={r.inbox && r.openCount === 0 && !backlog}
                  {commands}
                  goals={liveGoals}
                  set={lists?.has(r.id) ? listSet : undefined}
                />
              {/if}
            </div>
          {:else if r.kind === "task"}
            {@const t = e.tasks.get(r.id)}
            {@const priority = v.groupBy === "priority" ? r.parent.slice(1) /* parent is "p<n>" */ : undefined}
            {@const listId = v.groupBy === "list" ? r.parent : undefined}
            {@const tagId = v.groupBy === "tag" ? (r.parent === "t:none" ? "" : r.parent.slice(2)) /* parent is "t:<tagId>" */ : undefined}
            <div
              class="slot"
              class:dragged={!drag.copy && (dragged === r.key || members?.has(r.id))}
              class:selected={s.index === selectedIndex || group?.ids.has(r.id)}
              style:top="{s.index * rowHeight}px" style:translate={slideOf(s.index)} class:lifted={liftedOut(s.index)}
              style:height="{rowHeight}px"
              data-key={r.key}
              data-depth={r.depth}
              data-task-id={r.id}
              data-list={listId}
              data-priority={priority}
              data-tag={tagId}
              use:drag.source={{ item: { kind: "task", id: r.id, key: r.key }, enabled: (!r.done || (!hideCompletedSubtasks && !!t?.parentTaskId)) && commands.canEdit }}
            >
              {#if t}
                <TaskRow
                  bind:this={taskRows[r.key]}
                  task={t}
                  {commands}
                  depth={r.depth + 1}
                  hasChildren={r.hasChildren}
                  collapsed={r.collapsed}
                  subtasks={celebrations ? subtaskProgress(e, r.id) : undefined}
                  group={group?.ids.has(r.id) ? group.items : undefined}
                  {groupClosed}
                  onopen={(mode) => commands.run("task.open", { id: r.id, mode })}
                />
              {/if}
            </div>
          {:else if r.kind === "done-toggle"}
            <div class="slot" style:top="{s.index * rowHeight}px" style:translate={slideOf(s.index)} class:lifted={liftedOut(s.index)} style:height="{rowHeight}px" data-key={r.key} data-list={r.listId}>
              <button
                type="button"
                class="toggle"
                style:--inset={taskInset(r.depth + 1)}
                style:padding-left="calc({taskIndent(r.depth + 1)} - var(--inset))"
                aria-expanded={r.open}
                onclick={() => commands.run("sidebar.toggleDone", { listId: r.listId })}
              >
                <span class="chevron" class:open={r.open}><Icon name="chevron-right" size={14} /></span>
                {t("Completed ({n})", { n: r.count })}
              </button>
            </div>
          {:else if r.kind === "group"}
            {@const g = r.group}
            <div
              class="slot"
              style:top="{s.index * rowHeight}px" style:translate={slideOf(s.index)} class:lifted={liftedOut(s.index)}
              style:height="{rowHeight}px"
              data-key={r.key}
              data-priority={g.by === "priority" ? g.priority : undefined}
              data-tag={g.by === "tag" ? (g.tagId ?? "") : undefined}
            >
              {#if g.by === "tag"}
                {@const tag = g.tagId === null ? null : e.tags.get(g.tagId)}
                {#if tag !== undefined && TagRow}
                  <TagRow
                    bind:this={tagRows[tagGroupKey(g.tagId)]}
                    {tag}
                    collapsed={r.collapsed}
                    openCount={r.openCount}
                    {commands}
                  />
                {:else if tag !== undefined && tagFailed}
                  <span class="slot-note">{t("Tags could not load.")}</span>
                  <button type="button" class="slot-note retry" onclick={() => (tagFailed = false)}>{t("Retry")}</button>
                {:else if tag !== undefined}
                  <span class="slot-note">{t("Loading…")}</span>
                {/if}
              {:else}
                <button
                  type="button"
                  class="toggle group"
                  aria-expanded={!r.collapsed}
                  onclick={() => commands.run("sidebar.toggleCollapsed", { key: priorityKey(g.priority) })}
                >
                  <span class="chevron" class:open={!r.collapsed}><Icon name="chevron-right" size={14} /></span>
                  <span class="label">{PRIORITY_LABELS[g.priority]}</span>
                  {#if r.openCount > 0}<span class="count">{r.openCount}<span class="sr-only"> {tc("count", "open")}</span></span>{/if}
                </button>
              {/if}
            </div>
          {:else if r.kind === "add-task" || r.kind === "task-draft"}
            {@const g = r.group}
            <div
              class="slot"
              style:top="{s.index * rowHeight}px" style:translate={slideOf(s.index)} class:lifted={liftedOut(s.index)}
              style:height="{rowHeight}px"
              data-key={r.key}
              data-list={g.by === "list" ? g.listId : undefined}
              style:--list-ink={g.by === "list" ? `var(--pop-${hueOf(engine.lists.get(g.listId)?.color ?? "")}-ink)` : undefined}
              data-priority={g.by === "priority" ? g.priority : undefined}
              data-tag={g.by === "tag" ? (g.tagId ?? "") : undefined}
            >
              {#if r.kind === "add-task"}
                <AddTaskRow group={g} name={addName(g)} depth={r.depth + 1} empty={r.empty} {commands} />
              {:else if drafts}
                {@const top = r.key.startsWith("o:") ? (true as const) : undefined}
                <drafts.TaskDraft engine={e} group={g} {top} depth={r.depth + 1} {backlog} {commands} onclose={() => closeTaskDraft(g, top)} />
              {/if}
            </div>
          {:else if r.kind === "subtask-draft"}
            <div class="slot" style:top="{s.index * rowHeight}px" style:translate={slideOf(s.index)} class:lifted={liftedOut(s.index)} style:height="{rowHeight}px" data-key={r.key}>
              {#if drafts}<drafts.TaskDraft engine={e} parentId={r.parentId} depth={r.depth + 1} {backlog} {commands} onclose={() => closeSubtaskDraft(r.parentId)} />{/if}
            </div>
          {:else if r.kind === "list-draft"}
            <div class="slot" style:top="{s.index * rowHeight}px" style:translate={slideOf(s.index)} class:lifted={liftedOut(s.index)} style:height="{rowHeight}px" data-key={r.key}>
              {#if drafts}<drafts.ListDraft parentId={r.parentId} depth={r.depth} {commands} onclose={closeDraft} />{/if}
            </div>
          {:else}
            <div class="slot" style:top="{s.index * rowHeight}px" style:translate={slideOf(s.index)} class:lifted={liftedOut(s.index)} style:height="{rowHeight}px" data-key={r.key}>
              <button type="button" class="toggle new-list" onclick={() => commands.run("list.new", {})}>
                <Icon name="plus" size={14} />
                {t("New list")}
              </button>
            </div>
          {/if}
        {/each}
        <!-- At the pill's start of the row they stand for (widgets/tree-indent `listInset` / `taskInset`). -->
        {#if indicator.kind === "line" && room?.gap !== undefined}
          {@const gapLeft = drag.active?.kind === "list" ? listInset(indicator.depth) : taskInset(indicator.depth + 1)}
          <div class="gap" style:translate="0 {room.gap * rowHeight}px" style:height="{room.size * rowHeight}px" style:left={gapLeft} aria-hidden="true"></div>
        {:else if indicator.kind === "line"}
          {@const lineLeft = drag.active?.kind === "list" ? listInset(indicator.depth) : taskInset(indicator.depth + 1)}
          <div class="line" style:top="{indicator.beforeRow * rowHeight}px" style:left={lineLeft} aria-hidden="true"></div>
        {:else if indicator.kind === "inside"}
          {@const target = rows[indicator.row]}
          {@const insideLeft = target?.kind === "list" ? listInset(target.depth) : target?.kind === "task" ? taskInset(target.depth + 1, target.hasChildren) : "0px"}
          <div class="inside" style:top="{indicator.row * rowHeight}px" style:height="{rowHeight}px" style:left={insideLeft} aria-hidden="true"></div>
        {/if}
      </div>
    {/if}
  </div>
  {#if fadeTop > 0}<div class="fade-edge top" style:height="{fadeTop}px" aria-hidden="true"></div>{/if}
  {#if fadeBottom > 0}<div class="fade-edge bottom" style:height="{fadeBottom}px" aria-hidden="true"></div>{/if}
  </div>
  <!-- Over a drop zone (the calendar) the zone draws the ghost, so this one hides (R8); `drag.indicator` is `none` there, so no row indicator shows. -->
  {#if !drag.zoneGhost}
    <DragGhost {drag} count={drag.active?.group?.length}>
      <div inert>
        {#if ghostRow?.kind === "task"}
          {@const t = e.tasks.get(ghostRow.id)}
          {#if t}<TaskRow task={t} {commands} onopen={() => {}} />{/if}
        {:else if ghostRow?.kind === "list"}
          {@const l = e.lists.get(ghostRow.id)}
          {#if l}<ListRow list={l} depth={1} collapsed={ghostRow.collapsed} openCount={ghostRow.openCount} inbox={false} {commands} />{/if}
        {/if}
      </div>
    </DragGhost>
  {/if}
</aside>

<style>
  /* The panel's width, set on the panel itself (here, the trash's and its placeholder) and not inherited: a drag of the
     panel's edge changes it every frame, and restyles that one element, not the page (web speed spec §2.1). */
  @property --sidebar-w {
    syntax: "*";
    inherits: false;
  }
  .sidebar {
    display: flex;
    flex-direction: column;
    flex: none;
    box-sizing: border-box;
    width: var(--sidebar-w, 320px);
    height: 100%;
    margin: 0;
    border: 0;
    overflow: hidden;
    background: transparent;
    color: var(--sidebar-foreground);
    /* Where a list's task's checkbox starts, one level in: under the start of its list's name, as a
       subtask's under its parent's title (widgets/tree-indent; owner 2026-11-23). `ListRow`: padding
       + chevron + gap + dot with its margins + gap + the name's padding, per pointer size. */
    --tree-task-base: 46px;
    /* `TaskRow`'s chevron pull (its own `--chevron-pull`), for the drop indicators' `taskInset`. */
    --chevron-pull: 1.25rem;
  }
  /* On a coarse pointer the tree's indent stops growing past `COARSE_TREE_LEVELS` (widgets/tree-indent; owner
     2026-11-23), so a deep row keeps its 44 px "+" and ⋯ on a phone. */
  @media (pointer: coarse) {
    .sidebar {
      --tree-task-base: 60px;
      --tree-deep-indent: 0;
      --chevron-pull: 1.5rem;
    }
  }
  .sidebar[hidden] {
    display: none;
  }
  /* Narrow screens show one pane at a time: the sidebar takes the whole width. */
  @media (max-width: 767px) {
    .sidebar {
      flex: 1;
      width: 100%;
      height: 100%;
      margin: 0;
      border: 0;
      border-radius: 0;
      background: var(--background);
    }
  }
  /* `--btn` is the IconButton's size; both Lists (Collapse all + More) and Backlog (More + Close) have two buttons.
     The 2rem / 2.75rem values mirror `ui/IconButton.svelte`'s sizes (default / coarse pointer) and must change with them. */
  .head {
    --btn: 2rem;
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: 0.625rem calc(var(--space-3) + var(--space-2) + 2 * var(--btn)) var(--space-2) var(--space-3);
  }
  @media (pointer: coarse) {
    .head {
      --btn: 2.75rem;
    }
  }
  /* As tall as the buttons, so they centre on the first row whether the switch wraps or not. */
  .title {
    display: flex;
    align-items: center;
    min-height: var(--btn);
    margin: 0;
    font-size: var(--text-14);
    font-weight: 500;
    letter-spacing: -0.01em;
  }
  .head-box {
    display: flow-root;
    flex: none;
  }
  .head.compact {
    flex-wrap: nowrap;
    gap: var(--space-1);
    padding: 0.5rem 0 var(--space-2);
  }
  .list.searching .head.compact {
    padding: 0.5rem var(--space-2) var(--space-2);
  }
  .head-search {
    flex: 1;
    min-width: 0;
  }
  .head.compact .tools {
    position: static;
    flex: none;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .tools {
    position: absolute;
    top: 0.625rem;
    right: var(--space-3);
    display: flex;
  }
  .tools :global(.icon-btn:not(:hover)) {
    color: color-mix(in oklch, var(--muted-foreground) 68%, transparent);
  }
  .field {
    padding: 0 var(--space-3) var(--space-2);
  }
  .list-wrap {
    --edge-bg: var(--theme-sidebar-bg, color-mix(in oklab, var(--sidebar) 48%, var(--background)));
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
  .list-wrap[hidden] {
    display: none;
  }
  @media (max-width: 767px) {
    .list-wrap {
      --edge-bg: var(--background);
    }
  }
  /* The scroller: no padding at the top, so a row's y is `rowsTop + index × rowHeight` (the drop maths). */
  .list {
    flex: 1;
    min-height: 0;
    padding: 0 var(--space-2) var(--space-4);
    overflow-y: auto;
  }
  .fade-edge {
    position: absolute;
    right: 0;
    left: 0;
    z-index: 1;
    pointer-events: none;
  }
  .fade-edge.top {
    top: 0;
    background: linear-gradient(to bottom, var(--edge-bg), transparent);
  }
  .fade-edge.bottom {
    bottom: 0;
    background: linear-gradient(to top, var(--edge-bg), transparent);
  }
  .list.searching {
    display: flex;
    flex-direction: column;
    padding: 0;
    overflow: hidden;
  }
  .goals[hidden],
  .rows[hidden] {
    display: none;
  }
  .list.dragging {
    cursor: grabbing;
  }
  .list.copying {
    cursor: var(--cursor-copy);
  }
  /* The rules refuse this list target (spec §5.4); a drop that would only do nothing keeps the grabbing cursor. */
  .list.blocked {
    cursor: not-allowed;
  }
  /* Holds the goals' bottom margin, so its height is all the room above the rows. */
  .goals {
    display: flow-root;
  }
  .rows {
    position: relative;
  }
  /* No transform on a slot: menus inside rows use `position: fixed`. Its padding is the gap between
     two rows' pills (`ROW_GAP`, half on each side), so the row inside keeps its 32 / 44 px. */
  .slot {
    position: absolute;
    right: 0;
    left: 0;
    box-sizing: border-box;
    padding-block: 1px;
  }
  .slot.dragged {
    opacity: 0.4;
  }
  /* Making room for a drop (ADR 0021): the lifted rows hide while the ghost stands for them; the others
     slide by an inline `translate` (only the rows that move carry one, and only during a drag, when no
     row menu is open: a translate, like a transform, would hold a menu's `position: fixed`). */
  .slot.lifted {
    opacity: 0;
  }
  @media (prefers-reduced-motion: no-preference) {
    .gliding > .slot,
    .gliding > .gap {
      transition:
        translate var(--transition-duration-base) var(--ease-out),
        opacity var(--transition-duration-fast) var(--ease-out);
    }
  }
  /* The selected task (M4c A22): the subject of the keys, also while focus is in the palette or the editor. */
  /* On the row's pill (it starts at the row's indent, widgets/tree-indent), under its hover and focus tint. */
  :where(.slot.selected) > :global(.row) {
    background: var(--sidebar-accent);
  }
  .skeleton {
    padding-top: var(--space-1);
    opacity: 0;
    animation:
      sk-in 0s 300ms forwards,
      sk-pulse 1.6s 300ms ease-in-out infinite;
  }
  .sk-row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    height: 32px;
    padding: 0 var(--space-2);
  }
  .sk-task {
    padding-left: calc(var(--tree-task-base, 34px) + 2px);
  }
  .sk-dot,
  .sk-box,
  .sk-bar {
    flex: none;
    background: color-mix(in oklch, var(--foreground) 9%, transparent);
  }
  .sk-dot {
    width: 8px;
    height: 8px;
    margin-left: 18px;
    border-radius: 50%;
  }
  .sk-box {
    width: 14px;
    height: 14px;
    border-radius: var(--radius-check);
  }
  .sk-bar {
    height: 8px;
    border-radius: 999px;
  }
  .sk-list .sk-bar {
    background: color-mix(in oklch, var(--foreground) 12%, transparent);
  }
  @keyframes sk-in {
    to {
      opacity: 1;
    }
  }
  @keyframes sk-pulse {
    50% {
      filter: opacity(0.45);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .skeleton {
      animation: sk-in 0s 300ms forwards;
    }
  }
  @media (pointer: coarse) {
    .sk-row {
      height: 44px;
    }
  }
  .status {
    margin: var(--space-3) var(--space-2);
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
  .slot-note {
    display: inline-flex;
    align-items: center;
    height: 100%;
    padding: 0 var(--space-2);
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
  .slot-note.retry {
    border: 0;
    background: none;
    color: var(--foreground);
    text-decoration: underline;
    cursor: var(--cursor-hand);
  }
  .toggle {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    box-sizing: border-box;
    width: calc(100% - var(--inset, 0px));
    height: 100%;
    margin-left: var(--inset, 0px);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-12);
    text-align: left;
    cursor: var(--cursor-hand);
  }
  /* "New list" as a list's "Add task" (`AddTaskRow`): the Inbox's neutral ink, its 12% wash on hover. */
  .toggle.new-list {
    color: var(--pop-neutral-ink);
    font-weight: var(--weight-title);
  }
  @media (hover: hover) and (pointer: fine) {
    .toggle.new-list:hover {
      background: color-mix(in oklch, var(--pop-neutral-ink) 12%, transparent);
      color: var(--pop-neutral-ink);
    }
  }
  .toggle.new-list :global(svg) {
    stroke-width: 2.5;
  }
  .toggle.group {
    color: var(--foreground);
    font-size: var(--text-13);
    font-weight: 500;
    letter-spacing: -0.006em;
  }
  .label {
    flex: 1;
    min-width: 0;
  }
  .count {
    flex: none;
    color: color-mix(in oklch, var(--muted-foreground) 52%, transparent);
    font-size: var(--text-12);
    font-weight: 400;
    font-variant-numeric: tabular-nums;
  }
  @media (hover: hover) and (pointer: fine) {
    .toggle:hover {
      background: var(--sidebar-accent);
      color: var(--sidebar-accent-foreground);
    }
  }
  .chevron {
    display: inline-flex;
    color: color-mix(in oklch, var(--muted-foreground) 60%, transparent);
    transition: transform var(--transition-duration-fast) var(--ease-out);
  }
  .chevron.open {
    transform: rotate(90deg);
  }
  /* The drop indicators (spec §5.4): an insertion line, or the target highlighted. */
  .line {
    position: absolute;
    right: 0;
    height: 2px;
    margin-top: -1px;
    border-radius: var(--radius-full);
    background: var(--ring);
    pointer-events: none;
  }
  /* The free row a line drop opens (ADR 0021): where the item will land, at its indent; a soft fill, no frame (owner
     2026-12-21: no dashed lines), the look of a focused text field (`ui/TextInput`). */
  .gap {
    position: absolute;
    top: 0;
    right: 0;
    box-sizing: border-box;
    border-radius: var(--radius-control);
    background: color-mix(in oklch, var(--foreground) 7%, transparent);
    pointer-events: none;
  }
  /* The quiet selection look of the calendar's set (`Card` `.in-set`): a 1.25 px line at 58% and a 5% wash (owner 2026-12-21). */
  .inside {
    position: absolute;
    right: 0;
    box-sizing: border-box;
    border: 1.25px solid color-mix(in oklch, var(--selection-ring) 58%, transparent);
    border-radius: var(--radius-control);
    background: color-mix(in oklch, var(--selection-ring) 5%, transparent);
    pointer-events: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .toggle,
    .chevron {
      transition: none;
    }
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
