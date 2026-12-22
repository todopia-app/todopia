<script module lang="ts">
  import { SvelteSet } from "svelte/reactivity";

  /** The subtasks folded in the editor's tree, by id: this tab's, kept while it lives (every editor shares it). */
  const folded = new SvelteSet<string>();
</script>

<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import { toggleKey, type Commands } from "../commands";
  import { plainTitle } from "../core/title-links";
  import type { DragItem, DropTarget } from "../model/drop";
  import { resolveSubtaskDrop } from "../model/subtask-drop";
  import { subtaskRows } from "../model/subtask-list";
  import { isClosed, isNote, isWontDo } from "../model/task";
  import type { SyncEngine, Task } from "../sync";
  import { Checkbox, Icon, IconButton, NoteMark } from "../ui";
  import TaskRow from "./TaskRow.svelte";
  import { DragGhost, createDrag, type DropZones } from "./drag";

  // The task editor's subtask section (spec M2c §6.3): the direct children by `sort_key`, open ("open" =
  // `openChildren`: `isOpenTask`, ruling R10-1, or not done under a backlog parent, M5a A9, so a backlog task
  // lists its backlog subtasks) and closed (done, and won't do with the ✕) in one order, the sidebar's (owner
  // 2026-11-24, `subtaskRows`); the heading counts done of all ("1/3"), won't do in neither number. A click on a subtask re-targets the editor (`onnavigate`); `Tab` / `⇧Tab` on one run
  // `task.indent` / `task.outdent` when available (only here: M4 adds global shortcuts); `Enter`
  // in "Add subtask" runs `task.create {parentId}` and keeps the focus there.
  //
  // Drag (subtask-drag spec): any subtask, open or closed (owner 2026-11-24), drags by its title (`widgets/drag`;
  // the checkbox never starts one, a plain click still navigates). Over the list a line shows where it would go
  // (`model/subtask-drop.resolveSubtaskDrop`, one `task.move` with the same parent `before` the row under the
  // line, so the sidebar's filters never shift it); with `zones` (the app's
  // registry, given by the compact editor only: the full one covers the other panes) it can leave
  // the list for the calendar (`task.setSchedule`) or the sidebar (its own `resolveDrop`).
  // `ondragout(true)` while it is over such a zone (the host fades the popover), `false` after.
  // With ⌥ (a mouse) the drag copies: `task.duplicate` at the same target, the row stays and is not faded.
  //
  // The tree (owner 2026-12-11): a subtask's own subtasks show under it, indented (`data-depth`), each parent with a
  // chevron that folds it (this tab's `folded`, shared by every editor), and the heading's button folds or opens every
  // parent at once. Only the direct children drag (a deeper row is dragged in its own parent's editor); the drop
  // slots are their blocks' edges (a block: the row with its shown subtree).
  // Multi-select (owner 2026-12-11): the list is the selection's `editor` surface (`data-surface`, each title
  // `data-task-id`), so a ⌘ / Ctrl- or Shift-click toggles a row into the app's selection (the selection bar acts on
  // the set) and does not open it; `picked` are the selected ids, drawn tinted.
  let {
    engine,
    commands,
    parentId,
    onnavigate,
    zones,
    ondragout,
    picked,
  }: {
    engine: SyncEngine;
    commands: Commands;
    parentId: string;
    onnavigate: (id: string) => void;
    /** Fixed for the instance (the editor remounts between compact and full). */
    zones?: DropZones<DragItem>;
    ondragout?: (out: boolean) => void;
    /** The task ids selected in this list (the selection's `editor` items). */
    picked?: ReadonlySet<string>;
  } = $props();

  // Open and closed (done and won't do) in their sibling order, the sidebar's.
  const rows = $derived(subtaskRows(engine, parentId));
  /** A shown row of the tree: the task, its depth under the editor's task (0: a direct child), whether it has subtasks. */
  type TreeRow = { t: Task; depth: number; kids: boolean };
  // Every subtask under the task, depth first in sibling order; a folded parent's subtree left out (cycle-safe).
  const tree = $derived.by(() => {
    const out: TreeRow[] = [];
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a walk's scratch set, never state
    const seen = new Set([parentId]);
    const walk = (id: string, depth: number, children: Task[]) => {
      for (const t of children) {
        if (seen.has(t.id)) continue;
        seen.add(t.id);
        const below = subtaskRows(engine, t.id);
        out.push({ t, depth, kids: below.length > 0 });
        if (below.length > 0 && !folded.has(t.id)) walk(t.id, depth + 1, below);
      }
    };
    walk(parentId, 0, rows);
    return out;
  });
  const nested = $derived(tree.some((r) => r.kids));
  // "Collapse all" while a parent shows its subtasks, else "Expand all".
  const anyOpen = $derived(tree.some((r) => r.kids && !folded.has(r.t.id)));
  /** Every subtask with subtasks of its own under the task (folded or not). */
  function parentsBelow(): string[] {
    const out: string[] = [];
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a walk's scratch set, never state
    const seen = new Set([parentId]);
    const walk = (id: string) => {
      for (const t of subtaskRows(engine, id)) {
        if (seen.has(t.id)) continue;
        seen.add(t.id);
        if (subtaskRows(engine, t.id).length > 0) {
          out.push(t.id);
          walk(t.id);
        }
      }
    };
    walk(parentId);
    return out;
  }
  function foldAll() {
    const ids = parentsBelow();
    if (anyOpen) for (const id of ids) folded.add(id);
    else for (const id of ids) folded.delete(id);
  }
  const fold = (id: string) => (folded.has(id) ? folded.delete(id) : folded.add(id));
  // The heading's progress counts tasks only (notes spec §5.2): a note is never done, so it is no part of "1/3"; nor is
  // a won't-do subtask, in either number (Won't do 2026-11-22, spec §5.2: "3 of 4" with a fourth won't do reads 3/3).
  const doneCount = $derived(rows.filter((t) => isClosed(t) && !isWontDo(t)).length);
  const total = $derived(doneCount + rows.filter((t) => !isClosed(t) && !isNote(t)).length);
  let draft = $state("");
  const titles: Record<string, HTMLButtonElement | undefined> = $state({});
  let addField = $state<HTMLInputElement>();
  const headingId = $props.id();

  let rowsEl = $state<HTMLUListElement>();
  const drag = createDrag<DragItem, DropTarget>({
    zones: untrack(() => zones),
    scroller: () => rowsEl,
    resolve: (item, y, copy) => {
      const parent = engine.tasks.get(parentId);
      edges = blockEdges();
      const h = rowsEl?.querySelector<HTMLElement>(".row")?.offsetHeight ?? 0;
      if (!parent || edges.length === 0 || h === 0) return { target: { kind: "none" }, indicator: { kind: "none" } };
      // The nearest block edge, as the slot of rows of one height (`resolveSubtaskDrop` reads slots).
      let slot = 0;
      for (let i = 1; i < edges.length; i++) if (Math.abs(y - edges[i]!) < Math.abs(y - edges[slot]!)) slot = i;
      return resolveSubtaskDrop(rows, item.id, Number.isFinite(y) ? slot * h : y, h, { listId: parent.listId, parentTaskId: parentId }, copy);
    },
    drop: (item, t, copy) => {
      if (t.kind !== "task-move") return;
      // ⌥ copies it there (duplicate spec §6.3): the copy takes the move's target.
      if (copy) commands.run("task.duplicate", { items: [{ id: item.id }], to: t });
      else commands.run("task.move", { id: item.id, listId: t.listId, parentId: t.parentTaskId, index: t.index, before: t.before });
    },
    copies: (item) => item.kind === "task",
  });
  onDestroy(drag.dispose);
  // The drop slots' offsets in the list: the top of each direct child's row, then the end of the last block.
  let edges = $state<number[]>([]);
  function blockEdges(): number[] {
    const all = rowsEl ? [...rowsEl.querySelectorAll<HTMLElement>(":scope > .row")] : [];
    const els = all.filter((el) => el.dataset.depth === "0");
    const last = all.at(-1);
    return els.length === 0 || !last ? [] : [...els.map((el) => el.offsetTop), last.offsetTop + last.offsetHeight];
  }
  const dragged = $derived(drag.active?.kind === "task" ? rows.find((t) => t.id === drag.active?.id) : undefined);
  // The dragged subtask left the rows (trashed or moved by another tab): nothing to drop.
  $effect(() => {
    if (drag.active !== undefined && dragged === undefined) drag.cancel();
  });
  $effect(() => {
    if (!drag.overZone) return;
    untrack(() => ondragout?.(true));
    return () => ondragout?.(false);
  });

  // A title can be empty (another client, the server allows it): the controls still need a name.
  const accessibleName = (t: Task) => {
    const clean = plainTitle(t.title);
    return clean.trim() === "" ? "Untitled task" : clean;
  };

  function onAddKeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (commands.run("task.create", { title: draft, parentId }) === "ran") draft = "";
    } else if (e.key === "Escape" && draft !== "") {
      // Clearing the typed text is the innermost layer; an empty field lets `Esc` close the editor.
      e.preventDefault();
      e.stopPropagation();
      draft = "";
    }
  }

  // After a move the subtask leaves this list: focus goes to its new parent when that is a row
  // here (indent), else to the row now in its place (outdent), else to "Add subtask".
  async function onRowKeydown(e: KeyboardEvent, t: Task, i: number) {
    if (e.key !== "Tab" || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
    const id = e.shiftKey ? "task.outdent" : "task.indent";
    if (!commands.available(id, { id: t.id })) return;
    e.preventDefault();
    e.stopPropagation();
    if (commands.run(id, { id: t.id }) !== "ran") return;
    await tick();
    // The moved row where it shows now (under a new parent in the tree), else its new parent, else the row in its place.
    const parent = engine.tasks.get(t.id)?.parentTaskId;
    const next = tree.find((r) => r.t.id === t.id)?.t ?? tree.find((r) => r.t.id === parent)?.t ?? tree[Math.min(i, tree.length - 1)]?.t;
    const target = next ? titles[next.id] : undefined;
    if (target) target.focus();
    else addField?.focus();
  }
</script>

<!-- The heading shows with the first subtask; until then only "Add subtask" does, and the region keeps its name. -->
<section class="subtasks" aria-labelledby={rows.length > 0 ? headingId : undefined} aria-label={rows.length > 0 ? undefined : "Subtasks"}>
  {#if rows.length > 0}
    <div class="head">
      <h3 id={headingId} class="heading">
        Subtasks
        {#if total > 0}<span class="count">{doneCount}/{total}</span>{/if}
      </h3>
      {#if nested}
        <button type="button" class="fold-all" aria-label={anyOpen ? "Collapse all subtasks" : "Expand all subtasks"} title={anyOpen ? "Collapse all" : "Expand all"} onclick={foldAll}>
          <Icon name={anyOpen ? "chevrons-down-up" : "chevrons-up-down"} size={16} />
        </button>
      {/if}
    </div>
    <ul bind:this={rowsEl} class="rows" class:nested class:dragging={drag.active !== undefined} class:copying={drag.copy} data-surface="editor">
      {#each tree as { t, depth, kids }, i (t.id)}
        {@const isDone = isClosed(t)}
        {@const wontDo = isWontDo(t)}
        {@const displayTitle = plainTitle(t.title)}
        {@const name = accessibleName(t)}
        <li
          class="row"
          class:done={isDone}
          class:wont-do={wontDo}
          class:picked={picked?.has(t.id)}
          class:source={!drag.copy && dragged?.id === t.id}
          data-depth={depth}
          style:--depth={depth}
          use:drag.source={{ item: { kind: "task", id: t.id }, enabled: commands.canEdit && depth === 0 }}
        >
          {#if kids}
            <button type="button" class="fold" aria-label={`${folded.has(t.id) ? "Expand" : "Collapse"} ${name}`} aria-expanded={!folded.has(t.id)} onclick={() => fold(t.id)}>
              <Icon name={folded.has(t.id) ? "chevron-right" : "chevron-down"} size={14} />
            </button>
          {:else if nested}
            <span class="fold-gap" aria-hidden="true"></span>
          {/if}
          {#if isNote(t)}
            <NoteMark />
          {:else}
            <Checkbox
              checked={isDone}
              mark={wontDo ? "cross" : "check"}
              label={wontDo ? `Reopen ${name}` : isDone ? `Mark ${name} as not done` : `Complete ${name}`}
              onchange={() => commands.run("task.toggleDone", { id: t.id })}
            />
          {/if}
          <button
            bind:this={titles[t.id]}
            type="button"
            class="title"
            data-task-title
            data-task-id={t.id}
            data-drag-handle
            aria-label={displayTitle.trim() === "" ? name : undefined}
            aria-pressed={picked !== undefined && picked.size > 0 ? picked.has(t.id) : undefined}
            onclick={(e) => !toggleKey(e) && !e.shiftKey && onnavigate(t.id)}
            onkeydown={(e) => onRowKeydown(e, t, i)}>{displayTitle}</button
          >
          {#if commands.canEdit}
            <span class="actions">
              <IconButton label={`Delete ${name}`} onclick={() => commands.run("task.delete", { id: t.id })}>
                <Icon name="trash-2" size={14} />
              </IconButton>
            </span>
          {/if}
        </li>
      {/each}
      {#if drag.indicator.kind === "line"}
        <li class="line" style:top="{edges[drag.indicator.beforeRow] ?? 0}px" aria-hidden="true"></li>
      {/if}
    </ul>
  {/if}
  <!-- Over the calendar the calendar draws the ghost (R8); over the list and the sidebar this copy follows the pointer. -->
  {#if !drag.zoneGhost}
    <DragGhost {drag} copy={drag.copy}>
      <div inert>
        {#if dragged}<TaskRow task={dragged} {commands} onopen={() => {}} />{/if}
      </div>
    </DragGhost>
  {/if}
  <!-- Without access (billing spec §5.4) no field to type into and no drag: the list reads only. -->
  {#if commands.canEdit}
    <div class="add">
      <Icon name="plus" size={14} />
      <input bind:this={addField} bind:value={draft} class="add-input" data-task-title data-add-subtask aria-label="Add subtask" placeholder="Add subtask" onkeydown={onAddKeydown} />
    </div>
  {/if}
</section>

<style>
  .subtasks {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 1.75rem;
  }
  .fold-all,
  .fold {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  .fold-all {
    width: 1.75rem;
    height: 1.75rem;
    margin-right: calc(-1 * var(--space-1));
  }
  .fold,
  .fold-gap {
    width: 1rem;
    height: 1rem;
    margin-right: calc(-1 * var(--space-2));
  }
  @media (hover: hover) and (pointer: fine) {
    .fold-all:hover,
    .fold:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  @media (pointer: coarse) {
    .fold-all {
      width: 2.75rem;
      height: 2.75rem;
    }
  }
  .heading {
    display: flex;
    gap: var(--space-2);
    align-items: baseline;
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-13);
    font-weight: 500;
  }
  .count {
    font-variant-numeric: tabular-nums;
    font-weight: 400;
  }
  /* A row's height, also the drop line's unit (the drop maths measure the first row). */
  .subtasks {
    --subtask-row: 2rem;
  }
  @media (pointer: coarse) {
    .subtasks {
      --subtask-row: 2.75rem;
    }
  }
  .rows {
    position: relative;
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .row {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--space-3);
    box-sizing: border-box;
    height: var(--subtask-row);
    padding: 0 var(--space-2) 0 calc(var(--space-2) + var(--depth, 0) * 1.5rem);
    border-radius: var(--radius-control);
  }
  .actions {
    display: inline-flex;
    flex: none;
    align-items: center;
  }
  .actions :global(.icon-btn) {
    width: 1.5rem;
    height: 1.5rem;
    color: color-mix(in oklch, var(--muted-foreground) 78%, transparent);
  }
  @media (hover: hover) {
    .actions {
      position: absolute;
      top: 0;
      right: 2px;
      bottom: 0;
      padding-left: var(--space-5);
      border-radius: 0 var(--radius-control) var(--radius-control) 0;
      background: linear-gradient(to right, transparent, var(--accent) var(--space-5));
      opacity: 0;
      pointer-events: none;
    }
    .rows:not(.dragging) .row:hover .actions,
    .row .actions:focus-within {
      opacity: 1;
    }
    .rows:not(.dragging) .row:hover .actions :global(button),
    .row .actions:focus-within :global(button) {
      pointer-events: auto;
    }
    .row.picked .actions {
      background: transparent;
    }
  }
  @media (hover: hover) and (pointer: fine) {
    .actions :global(.icon-btn:hover) {
      color: var(--foreground);
    }
  }
  /* With parents in the list, the chevron's column sits before every checkbox, pulled into the row's padding. */
  .rows.nested .row {
    padding-left: calc(var(--depth, 0) * 1.5rem);
  }
  /* A selected subtask (⌘ / Shift-click): the quiet selection look of the calendar's set (`Card` `.in-set`, owner
     2026-12-21), a 1.25 px line at 58% and a 5% wash, so it reads apart from the hover. */
  .row.picked,
  .rows:not(.dragging) .row.picked:hover {
    background: color-mix(in oklch, var(--selection-ring) 5%, transparent);
    box-shadow: inset 0 0 0 1.25px color-mix(in oklch, var(--selection-ring) 58%, transparent);
  }
  /* Focus looks only while the keyboard drives (`data-input`, `ui/input-modality.ts`): a click or an `Esc` leaves none. */
  .rows:not(.dragging) .row:hover,
  :global(:where(html:not([data-input="pointer"]))) .row:focus-within {
    background: var(--accent);
  }
  .rows.copying {
    cursor: copy;
  }
  /* The row being dragged stays in place, faded, while its copy follows the pointer (not while ⌥ copies it). */
  .row.source {
    opacity: 0.4;
  }
  /* The insertion line (as the sidebar's, M2b spec §5.4). */
  .line {
    position: absolute;
    right: var(--space-2);
    left: var(--space-2);
    height: 2px;
    margin-top: -1px;
    border-radius: 1px;
    background: var(--ring);
    pointer-events: none;
  }
  .title {
    flex: 1;
    min-width: 0;
    height: 1.75rem;
    padding: 0 var(--space-1);
    overflow: hidden;
    border: 0;
    background: transparent;
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-13);
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: var(--cursor-hand);
  }
  .row :global(.box) {
    --input: transparent;
  }
  /* A closed subtask is muted, no strike (owner 2026-11-24), as its sidebar row. */
  .done {
    --primary: color-mix(in oklch, var(--muted-foreground) 24%, var(--card, var(--background)));
    --primary-foreground: color-mix(in oklch, var(--foreground) 72%, transparent);
  }
  .done .title {
    color: var(--muted-foreground);
  }
  /* On the --accent row, --muted-foreground is 4.47:1 (light): the first Loam token that passes. */
  .done:hover .title,
  :global(:where(html:not([data-input="pointer"]))) .done:focus-within .title {
    color: var(--secondary-foreground);
  }
  .add {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    box-sizing: border-box;
    height: 2rem;
    padding: 0;
    color: color-mix(in oklch, var(--muted-foreground) 75%, transparent);
  }
  .add-input {
    flex: 1;
    min-width: 0;
    height: 1.75rem;
    padding: 0;
    border: 0;
    outline: none;
    background: transparent;
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-13);
  }
  @media (pointer: coarse) {
    .add {
      height: 2.75rem;
    }
    .add-input {
      font-size: var(--text-16);
    }
  }
</style>
