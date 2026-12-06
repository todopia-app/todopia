<script lang="ts">
  import type { Offer } from "../../billing/api";
  import { Button, Dialog } from "../../ui";
  import { money } from "./plan-text";

  // The monthly → yearly switch's confirm (billing UI polish), Settings → Plan's and the paywall's: the prices from the
  // offer, and that the change is prorated (Paddle's `prorated_immediately`).
  let { offer, onconfirm, oncancel }: { offer: Offer | null; onconfirm: () => void; oncancel: () => void } = $props();
</script>

<Dialog title="Switch to yearly?" onclose={oncancel}>
  <p class="text">
    {#if offer}{money(offer.pro.yearly)} a year instead of {money(offer.pro.monthly)} a month.{/if}
    The change is prorated: you get credit for the unused part of this month and pay the difference now.
  </p>
  <div class="buttons">
    <Button onclick={oncancel}>Not now</Button>
    <Button variant="primary" onclick={onconfirm}>Switch to yearly</Button>
  </div>
</Dialog>

<style>
  .text {
    margin: 0 0 var(--space-5);
    font-size: var(--text-15);
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-2);
  }
</style>
