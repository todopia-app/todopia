<script lang="ts">
  import type { Commands } from "../../commands";
  import type { Access } from "../../sync";
  import { chipOf } from "./plan-text";

  // The top bar's accented Pro CTA chip (billing spec §5.4): "Keep Pro · Nd" during a trial (with full days left in
  // its tooltip), opening the paywall; "Update payment" for a past-due subscription, opening the customer portal.
  // Nothing otherwise (Pro, Lifetime, billing off, an ended trial: the banner speaks then).
  let { access, commands }: { access: Access; commands: Commands } = $props();

  const chip = $derived(chipOf(access));
</script>

{#if chip}
  <button type="button" class="chip" data-trial-chip data-tip={chip.tip} onclick={() => commands.run(chip.command)}>{chip.label}</button>
{/if}

<style>
  /* Signature todopia emerald-mint pill echoing the mascot on the left of the top bar. */
  .chip {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 0.3125rem;
    height: 1.625rem;
    padding: 0 0.625rem;
    border: 0;
    border-radius: var(--radius-control);
    background: linear-gradient(oklch(0.73 0.16 155), oklch(0.65 0.165 155));
    color: oklch(0.15 0.03 155);
    box-shadow: inset 0 1px 0 oklch(1 0 0 / 0.32);
    font: inherit;
    font-size: var(--text-12);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    white-space: nowrap;
    cursor: var(--cursor-hand);
  }
  .chip[data-tip]::before {
    content: "✦" / "";
    font-size: 0.6875rem;
  }
  @media (hover: hover) and (pointer: fine) {
    .chip:hover {
      filter: brightness(1.07);
    }
  }
  .chip:active {
    scale: 0.97;
  }
  .chip:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }
</style>
