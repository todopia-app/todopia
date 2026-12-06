<script lang="ts">
  import type { Snippet } from "svelte";

  // A group of settings rows (settings polish 2026-11-21, item D): a filled card on the content pane's darker ground
  // (no border; the owner's choice: surfaces by background, not by lines), its rows divided by a groove of that
  // ground, an optional title above it. A `fieldset`, so `disabled` greys and disables every control inside
  // (a section's rows while its settings row has not arrived). Named by its title, else by `label`.
  let {
    title,
    label,
    disabled = false,
    children,
  }: { title?: string; label?: string; disabled?: boolean; children: Snippet } = $props();
  const id = $props.id();
</script>

<div class="wrap">
  {#if title}<h4 class="title" id="{id}-title">{title}</h4>{/if}
  <fieldset class="group" {disabled} aria-labelledby={title ? `${id}-title` : undefined} aria-label={title ? undefined : label}>
    {@render children()}
  </fieldset>
</div>

<style>
  .wrap {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .title {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-15);
    font-weight: 500;
  }
  .group {
    display: flex;
    flex-direction: column;
    min-width: 0;
    margin: 0;
    padding: 0 var(--space-4);
    border: 0;
    border-radius: var(--radius-lg);
    background: var(--card);
  }
  .group:disabled {
    opacity: 0.5;
  }
  /* The groove between rows: the ground showing through. */
  .group > :global(* + *) {
    border-top: 1px solid var(--background);
  }
</style>
