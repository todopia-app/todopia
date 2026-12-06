<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    variant = "secondary",
    type = "button",
    disabled = false,
    onclick,
    children,
  }: {
    variant?: "primary" | "secondary" | "danger" | "ghost";
    type?: "button" | "submit";
    disabled?: boolean;
    onclick?: () => void;
    children?: Snippet;
  } = $props();
</script>

<button class="btn {variant}" {type} {disabled} {onclick}>{@render children?.()}</button>

<style>
  /* Loam's pill button (components.css `ds-btn`): flat, 14px / 600, 32px (44px on a coarse pointer). */
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    gap: var(--space-2);
    box-sizing: border-box;
    height: 2rem;
    padding: 0 var(--space-4);
    border: 1px solid transparent;
    border-radius: var(--radius-control);
    font: inherit;
    font-size: var(--text-15);
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    cursor: var(--cursor-hand);
    user-select: none;
    touch-action: manipulation;
    transition:
      scale var(--transition-duration-fast) var(--ease-out),
      background-color var(--transition-duration-fast) var(--ease-out),
      border-color var(--transition-duration-fast) var(--ease-out),
      color var(--transition-duration-fast) var(--ease-out);
  }
  .btn:active:not(:disabled) {
    scale: 0.96;
  }
  /* Disabled stays recognisable: faded, no pointer, no hover or press feedback. */
  .btn:disabled {
    opacity: 0.5;
    cursor: var(--cursor-arrow);
  }
  .primary {
    background: var(--primary);
    color: var(--primary-foreground);
    box-shadow: var(--shadow-xs);
  }
  .secondary {
    background: var(--secondary);
    color: var(--secondary-foreground);
    box-shadow: var(--shadow-2xs);
  }
  .ghost {
    background: transparent;
    color: var(--muted-foreground);
  }
  /* Loam's soft danger (pop red), not a saturated fill: white on --destructive fails WCAG AA. */
  .danger {
    background: var(--pop-red-surface);
    color: var(--pop-red-ink);
    border-color: var(--pop-red-border);
  }
  @media (hover: hover) and (pointer: fine) {
    .primary:hover:not(:disabled) {
      background: color-mix(in oklab, var(--primary) 90%, transparent);
    }
    .secondary:hover:not(:disabled),
    .ghost:hover:not(:disabled) {
      background: var(--accent);
      color: var(--accent-foreground);
    }
    .danger:hover:not(:disabled) {
      border-color: var(--pop-red-ink);
    }
  }
  @media (pointer: coarse) {
    .btn {
      height: 2.75rem;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .btn {
      transition: none;
    }
    .btn:active:not(:disabled) {
      scale: none;
    }
  }
</style>
