<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { createBillingApi, type BillingApi, type Offer } from "../../billing/api";
  import type { Commands } from "../../commands";
  import type { Access } from "../../sync";
  import { Button } from "../../ui";
  import Perks from "./Perks.svelte";
  import { money } from "./plan-text";
  import { planCard } from "./subscription";

  // Settings → Plan (billing UI polish, docs/specs/2026-12-05-billing-ui-polish.md; pay once, ADR 0088), a lazy section:
  // a card with the plan, its price, one status line and the perks; then what the state allows: [Choose a plan] (a trial,
  // running or ended), [Add a year — $29] and [Get Lifetime — $X] (a year pass, running or ended), and [Export data]
  // (every account). Nothing renews, so there is nothing to cancel, switch or manage (owner 2026-12-22).
  let { access, commands, now = Date.now, api = createBillingApi() }: { access: { readonly current: Access }; commands: Commands; now?: () => number; api?: BillingApi } = $props();

  let offer = $state<Offer | null>(null);
  let alive = true;
  onDestroy(() => (alive = false));

  const card = $derived(planCard(access.current, offer, now()));
  const has = (x: (typeof card.actions)[number]) => card.actions.includes(x);

  onMount(() => {
    // The prices on the card; without them the card shows none (the plan and its date are the store's).
    void api.offer().then((r) => {
      if (alive && r.ok) offer = r.value;
    });
  });
</script>

<section class="plan" aria-label="Your plan" data-plan-section>
  <div class="card">
    <div class="head">
      <p class="name">
        {card.name}{#if card.pro}<span class="mark">PRO</span>{/if}
      </p>
      {#if card.price}<p class="price">{card.price}</p>{/if}
    </div>
    <p class="status" class:warn={card.warn} data-status>{card.status}</p>
    {#if card.actions.length > 0}
      <div class="actions">
        {#if has("choose")}<Button variant="primary" onclick={() => commands.run("billing.open")}>Choose a plan</Button>{/if}
        {#if has("extend")}<Button variant="primary" onclick={() => commands.run("billing.open", { plan: "year-pass" })}>{offer ? `Add a year — ${money(offer.pass.usd)}` : "Add a year"}</Button>{/if}
        {#if has("lifetime") && (offer?.lifetime.open ?? true)}<Button onclick={() => commands.run("billing.open", { plan: "lifetime" })}>{offer ? `Get Lifetime — ${money(offer.lifetime.price)}` : "Get Lifetime"}</Button>{/if}
      </div>
    {/if}
    {#if card.perks}
      <div class="perks"><Perks label="Included" /></div>
    {/if}
  </div>
  <div class="more">
    <Button variant="ghost" onclick={() => commands.run("data.export")}>Export data</Button>
  </div>
</section>

<style>
  .plan {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-5);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--card);
    color: var(--card-foreground);
  }
  p {
    margin: 0;
    font-size: var(--text-13);
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }
  .name {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--text-18);
    font-weight: 600;
  }
  /* The welcome tour's and the account menu's PRO mark. */
  .mark {
    padding: 0 0.3125rem;
    border-radius: var(--radius-control);
    background: var(--pop-amber-surface);
    color: var(--pop-amber-ink);
    font-size: var(--text-12);
    font-weight: 700;
    letter-spacing: 0.03em;
  }
  .price {
    color: var(--muted-foreground);
    font-variant-numeric: tabular-nums;
  }
  .status {
    color: var(--muted-foreground);
  }
  .status.warn {
    color: var(--pop-red-ink);
  }
  .actions,
  .more {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  .perks {
    padding-top: var(--space-3);
    border-top: 1px solid var(--border);
    color: var(--muted-foreground);
  }
</style>
