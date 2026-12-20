<script lang="ts">
  import type { Snippet } from "svelte";

  // One settings row (settings polish 2026-11-21, item D): the label and an optional hint on the left, the control
  // on the right, wrapping under the text when the row is narrow; `stack` puts a wide control under the text (the
  // default reminders editor, the storage bar). `as="label"`: the whole row is the label of its one input (a switch),
  // so a click anywhere on it toggles. The control gets the label's and the hint's ids (`aria-labelledby`,
  // `aria-describedby`). The rule for controls: on / off a `Switch`, two or three choices a `Segmented`, more a menu.
  let {
    label,
    hint,
    stack = false,
    as = "div",
    children,
  }: {
    label: string;
    hint?: string;
    stack?: boolean;
    as?: "div" | "label";
    /** The control; none where what the row names stands under it. */
    children?: Snippet<[{ labelId: string; hintId: string | undefined }]>;
  } = $props();
  const id = $props.id();
</script>

{#snippet inner()}
  <span class="text">
    <span class="label" id="{id}-label">{label}</span>
    {#if hint}<span class="hint" id="{id}-hint">{hint}</span>{/if}
  </span>
  {#if children}<span class="control">{@render children({ labelId: `${id}-label`, hintId: hint ? `${id}-hint` : undefined })}</span>{/if}
{/snippet}

<!-- Two branches, not `<svelte:element>`: its runtime helper would land in the shell's shared chunk. -->
{#if as === "label"}
  <label class="row" class:stack>{@render inner()}</label>
{:else}
  <div class="row" class:stack>{@render inner()}</div>
{/if}

<style>
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2) var(--space-4);
    min-height: 2.75rem;
    padding: var(--space-3) 0;
    box-sizing: border-box;
  }
  .row.stack {
    flex-direction: column;
    align-items: stretch;
  }
  .text {
    display: flex;
    flex: 1 1 8rem;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .label {
    font-size: var(--text-13);
    font-weight: 500;
  }
  .hint {
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }
  .control {
    display: flex;
    flex: none;
    align-items: center;
    max-width: 100%;
  }
  /* In a column the text's 8rem basis would be its height. */
  .stack .text {
    flex: none;
  }
  .stack .control {
    display: block;
  }
</style>
