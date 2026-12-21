<script lang="ts">
  import { onDestroy, onMount, untrack } from "svelte";
  import { createBillingApi, type BillingApi, type BillingError, type Offer } from "../../billing/api";
  import type { Commands } from "../../commands";
  import { Plan, type Access } from "../../sync";
  import { Button, Dialog } from "../../ui";
  import Perks from "./Perks.svelte";
  import { money } from "./plan-text";
  import SwitchConfirm from "./SwitchConfirm.svelte";
  import { dateOf, planCard, yearlySaving } from "./subscription";

  // Settings → Plan, the subscription page (billing UI polish, docs/specs/2026-12-05-billing-ui-polish.md), a lazy
  // section: a card with the plan, its price and period, one status line and the perks; then what the state allows:
  // [Choose a plan] (a trial, an ended plan, a subscription whose cancel is scheduled), [Add a year — $29] and [Get
  // Lifetime — $X] (a year pass, running or ended: ADR 0088), [Switch to yearly — save N%] (a renewing monthly one, after a confirm that
  // says it is prorated), [Resume subscription] (a scheduled cancel), [Payment method & invoices] (`billing.manage`:
  // Paddle's portal in a new tab), [Cancel subscription] (a renewing one, after a confirm) and [Export data] (every
  // account). A cancel, resume or switch waits for its entitlement delta ("Cancelling…"), after `waitMs` says it will
  // show in a minute, and `clearMs` later shows the card's actions again; the webhook is the one path to the plan.
  let {
    access,
    commands,
    now = Date.now,
    api = createBillingApi(),
    waitMs = 20_000,
    clearMs = 60_000,
  }: { access: { readonly current: Access }; commands: Commands; now?: () => number; api?: BillingApi; waitMs?: number; clearMs?: number } = $props();

  type Change = "cancel" | "resume" | "switch";
  const WAITING: Record<Change, string> = { cancel: "Cancelling…", resume: "Resuming…", switch: "Switching to yearly…" };
  /** The plan the change brings, through sync. */
  const ARRIVED: Record<Change, (a: Access) => boolean> = {
    cancel: (a) => !a.renews,
    resume: (a) => a.renews,
    switch: (a) => a.plan === Plan.PRO_YEARLY,
  };

  let offer = $state<Offer | null>(null);
  let confirm = $state<"cancel" | "switch" | null>(null);
  let pending = $state<{ change: Change; sent: boolean; slow: boolean } | null>(null);
  let message = $state<string | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let alive = true;
  onDestroy(() => {
    alive = false;
    clearTimeout(timer);
  });

  const a = $derived(access.current);
  const card = $derived(planCard(a, offer, now()));
  const has = (x: (typeof card.actions)[number]) => card.actions.includes(x);
  const saving = $derived(yearlySaving(offer));
  const until = $derived(a.accessUntilMs === null ? "the end of this period" : dateOf(a.accessUntilMs));

  onMount(() => {
    // The prices on the card; without them the card shows none (the plan and its date are the store's).
    void api.offer().then((r) => {
      if (alive && r.ok) offer = r.value;
    });
  });

  function say(error: BillingError): string {
    switch (error) {
      case "network":
        return "This needs a connection. Try again when you're online.";
      case "no_subscription":
        return "There is no running subscription to change.";
      case "not_scheduled":
        return "Your subscription renews already.";
      case "has_lifetime":
        return "You have Lifetime: there is nothing to resume.";
      case "has_subscription":
        return "Another subscription of yours renews already: there is nothing to resume.";
      case "payment_failed":
        return "Your last payment failed. Update your payment method first.";
      case "same_plan":
        return "You're on yearly already.";
      case "rate_limited":
        return "Too many tries. Try again in a while.";
      default:
        return "Couldn't change your subscription. Try again in a minute.";
    }
  }

  async function change(c: Change) {
    if (pending) return; // one change at a time: a double click sends one request
    confirm = null;
    message = null;
    pending = { change: c, sent: false, slow: false };
    const r = c === "cancel" ? await api.cancel() : c === "resume" ? await api.resume() : await api.switchPlan("pro-yearly");
    if (!alive) return;
    if (!r.ok) {
      pending = null;
      message = say(r.error);
      return;
    }
    pending = { change: c, sent: true, slow: false };
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!pending?.sent) return;
      pending = { ...pending, slow: true };
      // Still no delta a minute later: the card and its actions come back (the webhook may be lost; a retry is safe).
      timer = setTimeout(() => (pending = null), clearMs);
    }, waitMs);
  }

  // The entitlement arrived (Paddle's webhook, then a delta through sync): the card shows the new state.
  $effect(() => {
    const p = pending;
    if (p?.sent && ARRIVED[p.change](a))
      untrack(() => {
        clearTimeout(timer);
        pending = null;
      });
  });
</script>

<section class="plan" aria-label="Your plan" data-plan-section>
  <div class="card">
    <div class="head">
      <p class="name">
        {card.name}{#if card.period}<span class="period">{card.period}</span>{/if}{#if card.pro}<span class="mark">PRO</span>{/if}
      </p>
      {#if card.price}<p class="price">{card.price}</p>{/if}
    </div>
    {#if pending}
      <p class="status" role="status">{pending.slow ? "Done — it will show here in a minute." : WAITING[pending.change]}</p>
    {:else}
      <p class="status" class:warn={card.warn} data-status>{card.status}</p>
    {/if}
    {#if message}<p class="message" role="alert">{message}</p>{/if}
    {#if !pending && (has("choose") || has("extend") || has("lifetime") || has("switch") || has("resume") || has("portal"))}
      <div class="actions">
        {#if has("choose")}<Button variant="primary" onclick={() => commands.run("billing.open")}>Choose a plan</Button>{/if}
        {#if has("extend")}<Button variant="primary" onclick={() => commands.run("billing.open", { plan: "year-pass" })}>{offer ? `Add a year — ${money(offer.pass.usd)}` : "Add a year"}</Button>{/if}
        {#if has("lifetime") && (offer?.lifetime.open ?? true)}<Button onclick={() => commands.run("billing.open", { plan: "lifetime" })}>{offer ? `Get Lifetime — ${money(offer.lifetime.price)}` : "Get Lifetime"}</Button>{/if}
        {#if has("switch")}<Button variant="primary" onclick={() => (confirm = "switch")}>{saving ? `Switch to yearly — save ${saving}` : "Switch to yearly"}</Button>{/if}
        {#if has("resume")}<Button variant="primary" onclick={() => change("resume")}>Resume subscription</Button>{/if}
        {#if has("portal")}<Button onclick={() => commands.run("billing.manage")}>Payment method & invoices</Button>{/if}
      </div>
    {/if}
    {#if card.perks}
      <div class="perks"><Perks label="Included" /></div>
    {/if}
  </div>
  <div class="more">
    <Button variant="ghost" onclick={() => commands.run("data.export")}>Export data</Button>
    {#if has("cancel") && !pending}<Button variant="ghost" onclick={() => (confirm = "cancel")}>Cancel subscription</Button>{/if}
  </div>
</section>

{#if confirm === "cancel"}
  <Dialog title="Cancel subscription?" onclose={() => (confirm = null)}>
    <p class="confirm">You keep Pro until {until}. Your data stays.</p>
    <div class="buttons">
      <Button onclick={() => (confirm = null)}>Keep Pro</Button>
      <Button variant="danger" onclick={() => change("cancel")}>Cancel subscription</Button>
    </div>
  </Dialog>
{:else if confirm === "switch"}
  <SwitchConfirm {offer} onconfirm={() => change("switch")} oncancel={() => (confirm = null)} />
{/if}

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
  .period {
    color: var(--muted-foreground);
    font-size: var(--text-13);
    font-weight: 400;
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
  .message {
    color: var(--pop-red-ink);
  }
  .actions,
  .more,
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  .perks {
    padding-top: var(--space-3);
    border-top: 1px solid var(--border);
    color: var(--muted-foreground);
  }
  .more {
    justify-content: space-between;
  }
  .confirm {
    margin-bottom: var(--space-5);
  }
  .buttons {
    justify-content: flex-end;
  }
</style>
