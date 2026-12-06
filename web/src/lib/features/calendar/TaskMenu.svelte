<script lang="ts">
  import type { Commands, SelectionGroup } from "../../commands";
  import { wontDoOnly } from "../../model/task";
  import type { SyncEngine } from "../../sync";
  import { CommandMenu, setMenuEntries, taskMenuEntries } from "../../widgets";

  // The task menu of a calendar card or bar (owner 2026-11-22; the multi-selection spec's follow-up, §8), a lazy chunk
  // (`task-menu-chunk.ts`): the menu a sidebar row opens (`taskMenuEntries`) for the item's task and occurrence (its
  // button's `data-task-id` / `data-occurrence`, as the compact editor's `⋯` opened from that card), or the set's
  // (`setMenuEntries`) on an item of a multi-set's task. The calendar opens it at `at`; a task gone meanwhile closes it.
  let {
    engine,
    commands,
    group,
    item,
    at,
    onclose,
  }: {
    engine: SyncEngine;
    commands: Commands;
    /** The selection's multi-set (≥ 2 items), as the calendar receives it. */
    group?: SelectionGroup;
    /** The card's or bar's box (`[data-task-item]`). */
    item: Element;
    at: { x: number; y: number };
    onclose: () => void;
  } = $props();

  const entries = $derived.by(() => {
    const button = item.querySelector("[data-task-id]");
    const id = button?.getAttribute("data-task-id");
    if (!button || !id) return [];
    if (group !== undefined && group.items.length > 1 && group.ids.has(id)) {
      return setMenuEntries(group.items, wontDoOnly(group.items.map((i) => engine.tasks.get(i.id))));
    }
    const t = engine.tasks.get(id);
    return t === undefined || t.deletedAt ? [] : taskMenuEntries(t, button.getAttribute("data-occurrence") ?? undefined);
  });

  $effect(() => {
    if (entries.length === 0) onclose();
  });
</script>

{#if entries.length > 0}
  <CommandMenu {commands} {entries} {at} {onclose} />
{/if}
