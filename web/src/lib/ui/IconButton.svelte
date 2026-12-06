<script lang="ts">
  import type { Snippet } from "svelte";

  // `label` is the accessible name and the app's tooltip (`data-tip`, `tooltip.ts`); `shortcut` its command's key
  // (`commands.keyFor`, a registry shortcut), drawn in the tooltip beside the label. The child is the icon. `active` draws it lit, in the text's
  // colour rather than the quiet grey (a panel it shows is open): a look only, the label says the state.
  let {
    label,
    onclick,
    shortcut,
    active = false,
    children,
  }: { label: string; onclick: () => void; shortcut?: string; active?: boolean; children?: Snippet } = $props();
</script>

<button type="button" class="icon-btn" class:active aria-label={label} data-tip={label} data-tip-key={shortcut} {onclick}>{@render children?.()}</button>

<style>
  /* Ghost and round (Loam's ghost button, icon only): 32px, 44px on a coarse pointer. */
  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: 2rem;
    height: 2rem;
    padding: 0;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    cursor: var(--cursor-hand);
    touch-action: manipulation;
    transition:
      background-color var(--transition-duration-fast) var(--ease-out),
      color var(--transition-duration-fast) var(--ease-out);
  }
  .icon-btn.active {
    color: var(--foreground);
  }
  @media (hover: hover) and (pointer: fine) {
    .icon-btn:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  @media (pointer: coarse) {
    .icon-btn {
      width: 2.75rem;
      height: 2.75rem;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .icon-btn {
      transition: none;
    }
  }
</style>
