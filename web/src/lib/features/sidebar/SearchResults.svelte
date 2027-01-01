<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { t } from "../../core/i18n";
  import { deviceZone } from "../../core/time";
  import { plainTitle } from "../../core/title-links";
  import type { Commands, SelectionGroup, SelectionItem } from "../../commands";
  import type { DragItem, DropTarget } from "../../model/drop";
  import { preferences } from "../../model/settings";
  import { closedSet, isClosed } from "../../model/task";
  import { inboxId } from "../../model/tasks";
  import { liveTags } from "../../model/tag";
  import type { Search, SearchResult } from "../../search";
  import { markTerms } from "../../search/highlight";
  import { matchTags, parseQuery } from "../../search/query";
  import type { SyncEngine } from "../../sync";
  import { Icon } from "../../ui";
  import { DragGhost, TaskRow, createDrag, markSegments, type DropZones } from "../../widgets";
  import { nextStop, nextTaskStop, resultMeta, resultRows, survivingStop, type ResultRow } from "./results";
  import { liftGroup, rangeOf } from "./rows";
  import { ROW_GAP, visibleRange } from "./window";

  // The sidebar's search results (M4b spec §7.2–§7.5), a lazy chunk (A22, `search-chunk.ts`). It
  // asks `search` for the field's `query` (the `#tag` tokens matched against the live tags here; an
  // unknown one answers "No tag matches" without asking), keeps the last answer until the next one
  // arrives and drops stale ones; the answer is a snapshot (rows read live fields, but membership
  // and order change only with the next answer, A18). `doneOpen` and `answer` belong to the sidebar
  // (plan R15: it resets them when the field is cleared). Rows are two-line `TaskRow`s, windowed.
  let {
    engine,
    commands,
    search,
    query,
    zones,
    userId,
    onfield,
    selectedId,
    selectedKey,
    group,
    doneOpen = $bindable(false),
    answer = $bindable(),
  }: {
    engine: SyncEngine;
    commands: Commands;
    search: Search;
    /** The field's text, not blank. */
    query: string;
    zones: DropZones<DragItem>;
    /** The signed-in user, for the clock of the dates (`preferences`). */
    userId: string | undefined;
    /** Focus goes back to the field (`↑` on the first result, `Esc` in a result). */
    onfield: () => void;
    /** The selected task and row key (M4c spec §6.1, from the sidebar): the row is tinted and `j` / `k` start there. */
    selectedId?: string;
    selectedKey?: string;
    /** The selection's multi-set (≥ 2 items; ADR 0023): every row of its tasks is tinted, as in the tree. */
    group?: SelectionGroup;
    doneOpen?: boolean;
    answer?: SearchResult;
  } = $props();

  const e = untrack(() => engine);
  // A multi-set of only won't-do tasks (notes aside): its rows' menus list one "Reopen N tasks" (Won't do 2026-11-22).
  const groupClosed = $derived(group && closedSet(group.items.map((i) => e.tasks.get(i.id))));
  const zone = deviceZone();
  const hour12 = $derived(preferences(e, userId).hour12);
  const inbox = $derived(inboxId(e));

  const parsed = $derived(parseQuery(query));
  const tags = $derived(liveTags(e));
  const groups = $derived(matchTags(parsed.tagTokens, tags));
  // The first token no live tag starts with (A15).
  const unknownTag = $derived(groups === null ? parsed.tagTokens.find((t) => matchTags([t], tags) === null) : undefined);
  const chips = $derived.by(() => {
    const ids = new Set(groups?.flat());
    return tags.filter((t) => ids.has(t.id));
  });

  // Every call resolves (superseded ones too): only the latest asked is shown.
  let seq = 0;
  let destroyed = false;
  // "Completed" starts expanded when nothing open matches (A17), once per query text: collapsing
  // it afterwards keeps it collapsed.
  let autoOpened: string | undefined;
  onDestroy(() => (destroyed = true));
  $effect(() => {
    const text = parsed.text;
    const g = groups;
    const withDone = doneOpen;
    const mine = ++seq;
    if (g === null) return;
    void search.query({ text, tags: g }, { open: 100, done: withDone ? 100 : 0 }).then((r) => {
      if (destroyed || mine !== seq) return;
      // Nothing open matches: "Completed" opens and the same query is asked with its rows (A17);
      // the rows shown so far stay until that answer.
      if (!withDone && r.openTotal === 0 && r.doneTotal > 0 && autoOpened !== query) {
        autoOpened = query;
        doneOpen = true;
      } else answer = r;
    });
  });

  const live = (id: string) => {
    const t = e.tasks.get(id);
    return t !== undefined && !t.deletedAt;
  };
  const rows = $derived(answer === undefined || unknownTag !== undefined ? [] : resultRows(answer, doneOpen, live));

  // Windowed like the list tree (one fixed height per pointer type; the focused row stays mounted).
  const coarseQuery = typeof matchMedia === "function" ? matchMedia("(pointer: coarse)") : undefined;
  let coarse = $state(coarseQuery?.matches ?? false);
  onMount(() => {
    const onChange = (ev: MediaQueryListEvent) => (coarse = ev.matches);
    coarseQuery?.addEventListener("change", onChange);
    return () => coarseQuery?.removeEventListener("change", onChange);
  });
  const rowHeight = $derived((coarse ? 56 : 48) + ROW_GAP);
  let scroller = $state<HTMLElement>();
  let scrollTop = $state(0);
  let viewport = $state(typeof innerHeight === "number" ? innerHeight : 0);
  let focusedKey = $state<string | undefined>();
  const focusedIndex = $derived(focusedKey === undefined ? -1 : rows.findIndex((r) => r.key === focusedKey));
  // The selected result: the row keyed `selectedKey` (`o:<id>` / `c:<id>`), else the task's first row.
  const selectedIndex = $derived.by(() => {
    if (selectedId === undefined) return -1;
    const keyed = selectedKey === undefined ? -1 : rows.findIndex((r) => r.key === selectedKey && r.kind === "task");
    return keyed >= 0 ? keyed : rows.findIndex((r) => r.kind === "task" && r.id === selectedId);
  });
  const pinnedIndex = $derived(focusedIndex >= 0 ? focusedIndex : selectedIndex >= 0 ? selectedIndex : undefined);
  const range = $derived(visibleRange(scrollTop, viewport, rowHeight, rows.length, pinnedIndex));
  const start = $derived(range.start);
  const end = $derived(range.end);
  const pinned = $derived(range.pinned);
  const shown = $derived.by(() => {
    const out: { row: ResultRow; index: number }[] = [];
    const add = (i: number) => out.push({ row: rows[i] as ResultRow, index: i });
    if (pinned !== undefined && pinned < start) add(pinned);
    for (let i = start; i < end; i++) add(i);
    if (pinned !== undefined && pinned >= end) add(pinned);
    return out;
  });

  const taskRows: Record<string, { startEditing(): void; focusTitle(): void } | null | undefined> = {};
  const mounted = (key: string) => scroller?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`) ?? null;

  function reveal(index: number) {
    if (!scroller) return;
    const top = index * rowHeight;
    const bottom = top + rowHeight;
    if (top < scroller.scrollTop) scroller.scrollTop = top;
    else if (bottom > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = bottom - scroller.clientHeight;
    scrollTop = scroller.scrollTop;
  }

  /** Runs `fn` once row `key` is mounted (scrolled to first); never for a row not in the results. */
  function withRow(key: string, fn: () => void) {
    const i = rows.findIndex((r) => r.key === key);
    if (i < 0) return;
    reveal(i);
    if (mounted(key)) fn();
    else void tick().then(() => mounted(key) && fn());
  }

  function focusStop(key: string) {
    withRow(key, () => {
      if (key === "toggle") mounted(key)?.querySelector("button")?.focus();
      else taskRows[key]?.focusTitle();
    });
  }

  // Keyboard focus survives its row leaving (a result deleted, by its button, its menu or
  // elsewhere): before the update the focused row's key is noted; after it, if focus fell to the
  // page, it goes to the next stop that is still there (else the previous one), else to the field
  // (A30). Focus anywhere else is not touched.
  let held: string | undefined;
  let seenRows: readonly ResultRow[] = [];
  $effect.pre(() => {
    void rows;
    const el = document.activeElement;
    held = scroller && el && scroller.contains(el) ? (el.closest("[data-key]")?.getAttribute("data-key") ?? undefined) : undefined;
  });
  $effect(() => {
    const next = rows;
    const was = held;
    const prev = seenRows;
    held = undefined;
    seenRows = next;
    if (was === undefined) return;
    void tick().then(() => {
      if (destroyed) return;
      const a = document.activeElement;
      if (a && a !== document.body) return;
      const to = survivingStop(prev, next, was);
      if (to === undefined) onfield();
      else focusStop(to);
    });
  });

  const firstTask = () => rows.find((r) => r.kind === "task");

  /** `↓` in the field: the first result's title (or the "Completed" toggle); false when there is none. */
  export function focusFirst(): boolean {
    const first = rows.find((r) => r.kind !== "more");
    if (first) focusStop(first.key);
    return first !== undefined;
  }

  /** `Enter` in the field: opens the first result (its title takes focus first, so the compact editor sits at it). */
  export function openFirst(): void {
    const first = firstTask();
    if (first?.kind !== "task") return;
    withRow(first.key, () => {
      taskRows[first.key]?.focusTitle();
      commands.run("task.open", { id: first.id, mode: "compact" });
    });
  }

  /**
   * `j` / `k` in a search (M4c spec §6.2, A10): focuses the next (1) / previous (-1) task row (the
   * toggle and the footer are skipped) and returns it as the selection; `undefined` at the end. It
   * starts at the selected row, else the focused one, else the first row wholly in view (`j`) /
   * the last (`k`).
   */
  export function step(by: 1 | -1): SelectionItem | undefined {
    let from = selectedIndex >= 0 ? selectedIndex : focusedIndex;
    if (from < 0) {
      const top = scroller?.scrollTop ?? 0;
      const height = scroller?.clientHeight ?? 0;
      from = by === 1 ? Math.ceil(top / rowHeight) - 1 : Math.floor((top + height) / rowHeight);
    }
    const i = nextTaskStop(rows, from, by);
    const r = i === undefined ? undefined : rows[i];
    if (r?.kind !== "task") return undefined;
    focusStop(r.key);
    return { id: r.id, surface: "sidebar", key: r.key };
  }

  /** A Shift-click range over the results (ADR 0023): their task rows from `anchor` to `to`, both included, in row order (the toggle and the footer skipped); `undefined` when either key is not a result row. */
  export function rangeTo(anchor: string, to: string): SelectionItem[] | undefined {
    return rangeOf(rows, anchor, to);
  }

  /** `task.startRename` of a shown result: its row switches to the title input. */
  export function focusTaskTitle(id: string): void {
    const r = rows.find((x) => x.kind === "task" && x.id === id);
    if (r) withRow(r.key, () => taskRows[r.key]?.startEditing());
  }

  // Keys (A19): `↓` / `↑` walk the results (the toggle is a stop; `↑` on the first goes to the
  // field); `Esc` in a result goes to the field, unless the task editor is open: it is the layer on
  // top, and the open of a titled task leaves focus on its result (owner, 2026-11-18), so that `Esc`
  // closes the editor first. A text input (a rename) and an open menu keep theirs.
  function onkeydown(ev: KeyboardEvent) {
    if (ev.defaultPrevented || ev.isComposing || !(ev.target instanceof Element)) return;
    if (ev.target.closest("input:not([type=checkbox]), [role=menu]")) return;
    if (ev.key === "Escape") {
      if (commands.available("task.closeEditor")) return;
      ev.preventDefault();
      onfield();
      return;
    }
    if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp") return;
    const key = ev.target.closest("[data-key]")?.getAttribute("data-key");
    const to = key ? nextStop(rows, key, ev.key === "ArrowDown" ? 1 : -1) : undefined;
    if (to === undefined) return;
    ev.preventDefault();
    if (to === "field") onfield();
    else focusStop(to);
  }

  function onfocusin(ev: FocusEvent) {
    focusedKey = (ev.target instanceof Element ? ev.target.closest("[data-key]")?.getAttribute("data-key") : undefined) ?? undefined;
  }
  function onfocusout(ev: FocusEvent) {
    if (!(ev.relatedTarget instanceof Node) || !scroller?.contains(ev.relatedTarget)) focusedKey = undefined;
  }

  // A result drags to the calendar's zones only: no reorder here (spec §7.4), so the list itself
  // is never a target. A member of the selected set drags the set, as a tree row does (multi-selection
  // R10, `liftGroup`): the ghost's badge counts it, the other members' rows dim.
  const drag = createDrag<DragItem, DropTarget>({
    zones: untrack(() => zones),
    scroller: () => scroller,
    resolve: () => ({ target: { kind: "none" }, indicator: { kind: "none" } }),
    drop: () => {},
    copies: (item) => item.kind === "task",
    lift: (item, pointer) => liftGroup(item, group, pointer),
  });
  onDestroy(drag.dispose);
  const dragged = $derived(drag.active?.kind === "task" ? drag.active.key : undefined);
  const ghost = $derived(drag.active?.kind === "task" ? e.tasks.get(drag.active.id) : undefined);
  const members = $derived(drag.active?.kind === "task" && drag.active.group !== undefined ? new Set(drag.active.group.map((m) => m.id)) : undefined);
  $effect(() => {
    if (drag.active !== undefined && (ghost === undefined || !rows.some((r) => r.key === dragged))) drag.cancel();
  });
</script>

<div class="results" role="presentation" {onkeydown} {onfocusin} {onfocusout}>
  {#if chips.length > 0}
    <p class="chips">{#each chips as c (c.id)}<span class="chip">#{c.name}</span>{/each}</p>
  {/if}
  {#if unknownTag !== undefined}
    <p class="status" role="status">{t("No tag matches #{tag}", { tag: unknownTag })}</p>
  {:else if answer !== undefined && rows.length === 0}
    <p class="status" role="status">{t("No tasks match “{query}”", { query: query.trim() })}</p>
  {/if}
  <div
    bind:this={scroller}
    bind:clientHeight={viewport}
    class="scroller"
    class:dragging={drag.active !== undefined}
    class:copying={drag.copy}
    onscroll={() => scroller && (scrollTop = scroller.scrollTop)}
  >
    <div class="rows" role="list" aria-label={t("Search results")} style:height="{rows.length * rowHeight}px">
      {#each shown as s (s.row.key)}
        {@const r = s.row}
        <div
          class="slot"
          class:dragged={!drag.copy && (dragged === r.key || (r.kind === "task" && members?.has(r.id)))}
          class:selected={s.index === selectedIndex || (r.kind === "task" && group?.ids.has(r.id))}
          role="listitem"
          style:top="{s.index * rowHeight}px"
          style:height="{rowHeight}px"
          data-key={r.key}
          data-task-id={r.kind === "task" ? r.id : undefined}
        >
          {#if r.kind === "task"}
            {@const task = e.tasks.get(r.id)}
            {#if task}
              {#snippet meta()}
                {@const m = resultMeta(task, r.hit, e, zone, hour12, inbox)}
                {#if m.backlog}<span class="backlog">{t("Backlog")}</span>{/if}
                <span class="dot" style:--hue-ink="var(--pop-{m.hue}-ink)" aria-hidden="true"></span>
                <span class="meta-text">
                  {#if "snippet" in m}{#each markSegments(m.snippet.text, m.snippet.ranges) as seg, i (i)}{#if seg.mark}<mark>{seg.text}</mark>{:else}{seg.text}{/if}{/each}{:else}{m.text}{/if}
                </span>
              {/snippet}
              <div class="source" use:drag.source={{ item: { kind: "task", id: r.id, key: r.key }, enabled: !isClosed(task) && commands.canEdit }}>
                <TaskRow
                  bind:this={taskRows[r.key]}
                  {task}
                  {commands}
                  marks={markTerms(plainTitle(task.title), r.hit.terms)}
                  {meta}
                  group={group?.ids.has(r.id) ? group.items : undefined}
                  {groupClosed}
                  onopen={(mode) => commands.run("task.open", { id: r.id, mode })}
                />
              </div>
            {/if}
          {:else if r.kind === "toggle"}
            <button type="button" class="toggle" aria-expanded={r.open} onclick={() => (doneOpen = !doneOpen)}>
              <span class="chevron" class:open={r.open}><Icon name="chevron-right" size={16} /></span>
              {t("Completed ({n})", { n: r.count })}
            </button>
          {:else}
            <p class="more">{t("{n} more — refine the search", { n: r.count })}</p>
          {/if}
        </div>
      {/each}
    </div>
  </div>
  {#if !search.archiveIndexed}
    <p class="note">{t("Older tasks are still loading")}</p>
  {/if}
</div>
<!-- Over the calendar the zone draws the ghost. -->
{#if !drag.zoneGhost}
  <DragGhost {drag} count={drag.active?.kind === "task" ? drag.active.group?.length : undefined}>
    <div inert>{#if ghost}<TaskRow task={ghost} {commands} onopen={() => {}} />{/if}</div>
  </DragGhost>
{/if}

<style>
  .results {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
  .scroller {
    flex: 1;
    min-height: 0;
    padding: 0 var(--space-2) var(--space-4);
    overflow-y: auto;
  }
  .scroller.dragging {
    cursor: grabbing;
  }
  .scroller.copying {
    cursor: var(--cursor-copy);
  }
  .rows {
    position: relative;
  }
  /* No transform on a slot: menus inside rows use `position: fixed`. Its padding is the gap between
     two rows' pills (`ROW_GAP`), as in the tree. */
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
  /* The selected task (M4c A22), as in the tree. */
  .slot.selected {
    border-radius: var(--radius-control);
    background: var(--sidebar-accent);
    background-clip: content-box;
  }
  .source {
    height: 100%;
  }
  .status,
  .note,
  .more {
    margin: var(--space-3) var(--space-4);
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
  .note,
  .more {
    font-size: var(--text-13);
  }
  .more {
    margin: 0;
    padding: var(--space-3) var(--space-2);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
    margin: 0 var(--space-4) var(--space-2);
  }
  .chip {
    padding: 0 var(--space-2);
    border-radius: var(--radius-control);
    background: var(--secondary);
    color: var(--secondary-foreground);
    font-size: var(--text-13);
  }
  .dot {
    flex: none;
    width: 0.5rem;
    height: 0.5rem;
    border-radius: var(--radius-full);
    background: var(--hue-ink);
  }
  /* A backlog task's mark (M5a A17): a small caps label before the meta. */
  .backlog {
    flex: none;
    color: var(--muted-foreground);
    font-size: var(--text-11);
    font-weight: 500;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  .meta-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* Matched words are bold, as in the palette. */
  mark {
    background: transparent;
    color: inherit;
    font-weight: 600;
  }
  .toggle {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    box-sizing: border-box;
    width: 100%;
    height: 100%;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-13);
    text-align: left;
    cursor: var(--cursor-hand);
  }
  @media (hover: hover) and (pointer: fine) {
    .toggle:hover {
      background: var(--sidebar-accent);
      color: var(--sidebar-accent-foreground);
    }
  }
  .chevron {
    display: inline-flex;
    transition: transform var(--transition-duration-fast) var(--ease-out);
  }
  .chevron.open {
    transform: rotate(90deg);
  }
  @media (prefers-reduced-motion: reduce) {
    .toggle,
    .chevron {
      transition: none;
    }
  }
</style>
