<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import type { Commands } from "../commands";
  import { plainTitle } from "../core/title-links";
  import type { DragItem, DropTarget } from "../model/drop";
  import { resolveSubtaskDrop } from "../model/subtask-drop";
  import { subtaskRows } from "../model/subtask-list";
  import { isClosed, isNote, isWontDo } from "../model/task";
  import type { SyncEngine, Task } from "../sync";
  import { Checkbox, Icon, NoteMark } from "../ui";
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
  let {
    engine,
    commands,
    parentId,
    onnavigate,
    zones,
    ondragout,
  }: {
    engine: SyncEngine;
    commands: Commands;
    parentId: string;
    onnavigate: (id: string) => void;
    /** Fixed for the instance (the editor remounts between compact and full). */
    zones?: DropZones<DragItem>;
    ondragout?: (out: boolean) => void;
  } = $props();

  // Open and closed (done and won't do) in their sibling order, the sidebar's.
  const rows = $derived(subtaskRows(engine, parentId));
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
      const first = rowsEl?.firstElementChild;
      if (!parent || !first) return { target: { kind: "none" }, indicator: { kind: "none" } };
      return resolveSubtaskDrop(rows, item.id, y, first.getBoundingClientRect().height, { listId: parent.listId, parentTaskId: parentId }, copy);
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
    const parent = engine.tasks.get(t.id)?.parentTaskId;
    const next = rows.find((r) => r.id === parent) ?? rows[Math.min(i, rows.length - 1)];
    const target = next ? titles[next.id] : undefined;
    if (target) target.focus();
    else addField?.focus();
  }
</script>

<!-- The heading shows with the first subtask; until then only "Add subtask" does, and the region keeps its name. -->
<section class="subtasks" aria-labelledby={rows.length > 0 ? headingId : undefined} aria-label={rows.length > 0 ? undefined : "Subtasks"}>
  {#if rows.length > 0}
    <h3 id={headingId} class="heading">
      Subtasks
      {#if total > 0}<span class="count">{doneCount}/{total}</span>{/if}
    </h3>
    <ul bind:this={rowsEl} class="rows" class:dragging={drag.active !== undefined} class:copying={drag.copy}>
      {#each rows as t, i (t.id)}
        {@const isDone = isClosed(t)}
        {@const wontDo = isWontDo(t)}
        {@const displayTitle = plainTitle(t.title)}
        {@const name = accessibleName(t)}
        <li class="row" class:done={isDone} class:wont-do={wontDo} class:source={!drag.copy && dragged?.id === t.id} use:drag.source={{ item: { kind: "task", id: t.id }, enabled: commands.canEdit }}>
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
            data-drag-handle
            aria-label={displayTitle.trim() === "" ? name : undefined}
            onclick={() => onnavigate(t.id)}
            onkeydown={(e) => onRowKeydown(e, t, i)}>{displayTitle}</button
          >
        </li>
      {/each}
      {#if drag.indicator.kind === "line"}
        <li class="line" style:top="calc({drag.indicator.beforeRow} * var(--subtask-row))" aria-hidden="true"></li>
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
      <Icon name="plus" size={16} />
      <input bind:this={addField} bind:value={draft} class="add-input" data-task-title aria-label="Add subtask" placeholder="Add subtask" onkeydown={onAddKeydown} />
    </div>
  {/if}
</section>

<style>
  .subtasks {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }
  .heading {
    display: flex;
    gap: var(--space-2);
    align-items: baseline;
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-15);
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
    display: flex;
    align-items: center;
    gap: var(--space-3);
    box-sizing: border-box;
    height: var(--subtask-row);
    padding: 0 var(--space-2);
    border-radius: var(--radius-control);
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
    font-size: var(--text-15);
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: var(--cursor-hand);
  }
  /* A closed subtask is muted, no strike (owner 2026-11-24), as its sidebar row. */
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
    gap: var(--space-3);
    box-sizing: border-box;
    height: 2rem;
    padding: 0 var(--space-2);
    color: var(--muted-foreground);
  }
  .add-input {
    flex: 1;
    min-width: 0;
    height: 1.75rem;
    padding: 0 var(--space-1);
    border: 0;
    border-radius: var(--radius-control);
    outline: none;
    background: transparent;
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-15);
  }
  .add-input:focus {
    outline: 1px solid var(--ring);
    background: var(--input);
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
