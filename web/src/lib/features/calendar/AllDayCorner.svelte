<script lang="ts">
  import { t } from "../../core/i18n";
  import type { Commands } from "../../commands";
  import { Icon } from "../../ui";

  // The corner beside the header lanes: how many bars the collapsed header hides, and the way to show and hide them.
  let {
    commands,
    expanded,
    hiddenBars,
  }: {
    commands: Commands;
    expanded: boolean;
    /** Bars the collapsed header does not show. */
    hiddenBars: number;
  } = $props();

  /** Shown when collapsing hides bars, or while expanded so the user can always collapse it back. */
  const expandable = $derived(hiddenBars > 0 || expanded);
  const title = $derived(commands.title("calendar.toggleHeader"));
</script>

<div class="all-day">
  {#if expandable}
    <!-- Compact disclosure aligned with the hour labels' right edge: `+N ⌄` collapsed, `⌃` expanded. -->
    <button
      type="button"
      class="toggle"
      data-no-gesture
      aria-label={expanded ? title : t("{title}: {n} more", { title, n: hiddenBars })}
      data-tip={expanded ? title : t("{title} ({n} more)", { title, n: hiddenBars })}
      data-tip-key={commands.keyFor("calendar.toggleHeader")}
      aria-expanded={expanded}
      onclick={() => commands.run("calendar.toggleHeader")}
    >
      {#if !expanded}<span class="all-day-label">+{hiddenBars}</span>{/if}
      <Icon name={expanded ? "chevron-up" : "chevron-down"} size={12} />
    </button>
  {/if}
</div>

<style>
  /* The corner (UX polish 2026-11-19): "All day" centred on the first lane, right-aligned with the
     hour labels; when collapsing hides bars it is the toggle itself, "All day ⌄" / "All day ⌃" (owner:
     a separate "+N" or chevron on another lane read as stray). */
  .all-day {
    display: flex;
    align-items: flex-end;
    justify-content: flex-end;
    box-sizing: border-box;
    height: 100%;
    padding: 0 var(--space-2) 0.5rem 0;
    color: color-mix(in oklch, var(--muted-foreground) 68%, transparent);
    font-size: var(--text-11);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .toggle {
    display: inline-flex;
    align-items: center;
    gap: 0.125rem;
    height: 1.25rem;
    /* Its content's right edge on the hour labels' (the padding hangs out). */
    margin-right: -0.25rem;
    padding: 0 0.25rem;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: var(--cursor-hand);
  }
  @media (hover: hover) and (pointer: fine) {
    .toggle:hover {
      background: var(--muted);
      color: var(--foreground);
    }
  }
  /* A 44 px touch target on a coarse pointer (ui/AGENTS.md): an inset pseudo-element, no layout shift. */
  @media (pointer: coarse) {
    .toggle {
      position: relative;
    }
    .toggle::before {
      position: absolute;
      inset: -0.75rem;
      content: "";
    }
  }
  .toggle:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 1px;
  }
</style>
