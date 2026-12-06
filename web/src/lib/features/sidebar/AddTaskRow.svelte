<script lang="ts">
  import type { Commands } from "../../commands";
  import type { AddTarget } from "../../model/sidebar";
  import { Icon } from "../../ui";
  import { taskIndent, taskInset } from "../../widgets";

  // "+ Add task" at the end of a group's open tasks (M4b spec §8.2, A23): runs `task.new {group}`,
  // which opens the group's draft in its place. Quiet: its content shows on hover or focus, always
  // on a coarse pointer and in a group without open tasks (`empty`); otherwise it is transparent
  // and keeps its height (the drop maths and the windowing count it as a row).
  // `name` is the accessible name, from the sidebar ("Add task to Work", in the backlog "Add backlog
  // task to Work", M5a A32); the visible text stays "Add task".
  // `inboxZero` (UX polish 2026-11-19): the Inbox has no open task, so the row says so at its end, a
  // quiet "Inbox zero 🎉" (the capture list sorted: a small reward, nothing to act on).
  let {
    group,
    name,
    depth,
    empty,
    inboxZero = false,
    commands,
  }: { group: AddTarget; name: string; depth: number; empty: boolean; inboxZero?: boolean; commands: Commands } = $props();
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
  <Icon name="plus" size={16} />
  <span class="label">Add task</span>
  {#if inboxZero}<span class="zero">Inbox zero 🎉</span>{/if}
</button>

<style>
  /* The task rows' height and indent; the plus sits where their checkbox does. */
  .add {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    box-sizing: border-box;
    /* The pill starts where a task row's does (widgets/tree-indent `taskInset`). */
    width: calc(100% - var(--inset));
    margin-left: var(--inset);
    height: 100%;
    padding-right: var(--space-2);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-15);
    text-align: left;
    cursor: var(--cursor-hand);
    opacity: 0;
    transition:
      opacity var(--transition-duration-fast) var(--ease-out),
      background-color var(--transition-duration-fast) var(--ease-out);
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
  .zero {
    margin-left: auto;
    font-size: var(--text-15);
    white-space: nowrap;
  }
  /* Its focus tint only while the keyboard drives (`data-input`, `ui/input-modality.ts`); focused, it shows in every mode. */
  :global(:where(html:not([data-input="pointer"]))) .add:focus-visible {
    background: var(--accent);
  }
  @media (hover: hover) and (pointer: fine) {
    .add:hover {
      background: var(--sidebar-accent);
      color: var(--sidebar-accent-foreground);
    }
  }
  @media (pointer: coarse) {
    .add {
      opacity: 1;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .add {
      transition: none;
    }
  }
</style>
