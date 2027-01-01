<script lang="ts">
  import type { Commands } from "../../commands";
  import { t } from "../../core/i18n";
  import type { AddTarget } from "../../model/sidebar";
  import { Icon } from "../../ui";
  import { taskIndent, taskInset } from "../../widgets";

  // "+ Add task" at the end of a group's open tasks (M4b spec §8.2, A23): runs `task.new {group}`,
  // which opens the group's draft in its place. Quiet: its content shows on hover or focus, always
  // on a coarse pointer and in a group without open tasks (`empty`); otherwise it is transparent
  // and keeps its height (the drop maths and the windowing count it as a row).
  // `name` is the accessible name, from the sidebar ("Add task to Work", in the backlog "Add backlog
  // task to Work", M5a A32); the visible text stays "Add task".
  // In a list it speaks in the list's colour (`--list-ink`, set on the row's slot by the sidebar; UX polish 2026-12-21:
  // the grey row read as a hint, not a button), the plus a heavier stroke; elsewhere (a priority or tag group) the neutral ink, the Inbox's.
  let {
    group,
    name,
    depth,
    empty,
    commands,
  }: { group: AddTarget; name: string; depth: number; empty: boolean; commands: Commands } = $props();
</script>

<button
  type="button"
  class="add"
  class:empty
  aria-label={name}
  style:--inset={taskInset(depth)}
  style:padding-left="calc({taskIndent(depth)} - var(--inset))"
  onclick={() => commands.run("task.new", { group })}
>
  <Icon name="plus" size={14} />
  <span class="label">{t("Add task")}</span>
</button>

<style>
  /* The task rows' height and indent; the plus sits where their checkbox does. */
  .add {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    box-sizing: border-box;
    /* The pill starts where a task row's does (widgets/tree-indent `taskInset`). */
    width: calc(100% - var(--inset));
    margin-left: var(--inset);
    height: 100%;
    padding-right: var(--space-2);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--list-ink, var(--pop-neutral-ink));
    font: inherit;
    font-size: var(--text-12);
    font-weight: var(--weight-title);
    text-align: left;
    cursor: var(--cursor-hand);
    opacity: 0;
  }
  .add :global(svg) {
    stroke-width: 2.5;
  }
  .add:hover,
  .add:focus,
  .add.empty {
    opacity: 1;
  }
  /* The text gives way, as a task row's title does: at the tenth nested list the indent leaves it little room,
     and a row that kept its text would push the whole list sideways (and a phone's counts and ⋯ off screen). */
  .label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* Its focus tint only while the keyboard drives (`data-input`, `ui/input-modality.ts`); focused, it shows in every mode. */
  :global(:where(html:not([data-input="pointer"]))) .add:focus-visible {
    background: var(--accent);
  }
  @media (hover: hover) and (pointer: fine) {
    .add:hover {
      background: color-mix(in oklch, var(--list-ink, var(--pop-neutral-ink)) 12%, transparent);
    }
  }
  @media (pointer: coarse) {
    .add {
      opacity: 1;
    }
  }
</style>
