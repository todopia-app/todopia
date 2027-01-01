<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { t } from "../../core/i18n";
  import { createBillingApi, type BillingApi, type Offer, type Till, type Upgrade } from "../../billing/api";
  import type { Commands } from "../../commands";
  import type { Access } from "../../sync";
  import { Button } from "../../ui";
  import { site } from "../../core/site";
  import Perks from "./Perks.svelte";
  import { money, ownsChill } from "./purchase";
  import { planCard } from "./subscription";

  // Settings → Plan (billing UI polish, docs/specs/2026-12-05-billing-ui-polish.md; pay once, ADR 0088), a lazy section:
  // a card with the plan, its price, one status line and the perks; then what the state allows: [Choose a plan] (a trial,
  // running or ended), [Add a year — $29] and [Get Lifetime — $X] (a year pass, running or ended), and [Export data]
  // (every account), and [Receipts] at the till that was paid (ADR 0113). Nothing renews, so there is nothing to cancel, switch or manage (owner 2026-12-22).
  let { access, commands, now = Date.now, api = createBillingApi(), go = (url) => location.assign(url) }: { access: { readonly current: Access }; commands: Commands; now?: () => number; api?: BillingApi; go?: (url: string) => void } = $props();

  let offer = $state<Offer | null>(null);
  /** What the full version costs an account with Chill now (ADR 0110). */
  let upgrade = $state<Upgrade | null>(null);
  /** Who has receipts of this account, the latest first. */
  let tills = $state<Till[]>([]);
  let message = $state<string | null>(null);
  const TILL: Record<Till, string> = { paddle: "Paddle", dodo: "Dodo Payments" };
  let alive = true;
  onDestroy(() => (alive = false));

  const card = $derived(planCard(access.current, offer, now()));
  const has = (x: (typeof card.actions)[number]) => card.actions.includes(x);

  onMount(() => {
    // The prices on the card; without them the card shows none (the plan and its date are the store's).
    void api.offer().then((r) => {
      if (alive && r.ok) offer = r.value;
    });
    void api.receipts().then((r) => {
      if (alive && r.ok) tills = r.value;
    });
    if (ownsChill(access.current))
      void api.upgrade().then((r) => {
        if (alive && r.ok) upgrade = r.value;
      });
  });

  async function receipts(till: Till) {
    message = null;
    const r = await api.portal(till);
    if (!alive) return;
    if (r.ok) go(r.value);
    else message = t("Couldn't open your receipts. Write to {email} and we'll send them.", { email: site.support });
  }
</script>

<section class="plan" aria-label={t("Your plan")} data-plan-section>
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
        {#if has("choose")}<Button variant="primary" onclick={() => commands.run("billing.open")}>{t("Choose a plan")}</Button>{/if}
        {#if has("extend")}<Button variant="primary" onclick={() => commands.run("billing.open", { plan: "year-pass" })}>{offer ? t("Add a year — {money}", { money: money(offer.pass.usd) }) : t("Add a year")}</Button>{/if}
        {#if has("upgrade") && (upgrade?.open ?? true)}<Button variant="primary" onclick={() => commands.run("billing.open", { plan: "lifetime" })}>{upgrade ? t("Upgrade — {money}", { money: money(upgrade.amount) }) : t("Upgrade")}</Button>{/if}
        {#if has("lifetime") && (offer?.lifetime.open ?? true)}<Button onclick={() => commands.run("billing.open", { plan: "lifetime" })}>{upgrade || offer ? t("Get Lifetime — {money}", { money: money(upgrade?.amount ?? offer!.lifetime.price) }) : t("Get Lifetime")}</Button>{/if}
      </div>
    {/if}
    {#if has("upgrade")}<p class="status">{t("The full version adds calendars from other apps, AI assistants, imports and more room for files.")}</p>{/if}
    {#if card.perks}
      <div class="perks"><Perks label={t("Included")} /></div>
    {/if}
  </div>
  <div class="more">
    <Button variant="ghost" onclick={() => commands.run("data.export")}>{t("Export data")}</Button>
    {#each tills as till (till)}
      <Button variant="ghost" onclick={() => receipts(till)}>{tills.length > 1 ? `${t("Receipts")} · ${TILL[till]}` : t("Receipts")}</Button>
    {/each}
    {#if message}<p class="status warn" role="alert">{message}</p>{/if}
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
