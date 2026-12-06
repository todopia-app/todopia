<script lang="ts">
  import type { Commands } from "../../commands";
  import type { Access } from "../../sync";
  import { chipOf } from "./plan-text";

  // The top bar's quiet chip (billing spec §5.4): "Trial · 9 days" during a trial, accented in its last 3 days, opening
  // the paywall; "Update payment" for a past-due subscription, opening the customer portal. Nothing otherwise (Pro,
  // Lifetime, billing off, an ended trial: the banner speaks then).
  let { access, commands }: { access: Access; commands: Commands } = $props();

  const chip = $derived(chipOf(access));
</script>

{#if chip}
  <button type="button" class="chip" class:accent={chip.accent} data-trial-chip onclick={() => commands.run(chip.command)}>{chip.label}</button>
{/if}

<style>
  .chip {
    display: inline-flex;
    flex: none;
    align-items: center;
    height: 1.75rem;
    padding: 0 var(--space-3);
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-15);
    white-space: nowrap;
    cursor: var(--cursor-hand);
  }
  .chip.accent {
    border-color: transparent;
    background: var(--primary);
    color: var(--primary-foreground);
  }
  @media (hover: hover) and (pointer: fine) {
    .chip:not(.accent):hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  .chip:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }
</style>
