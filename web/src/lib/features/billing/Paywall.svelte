<script lang="ts" module>
  import { createLazyChunk } from "../../core/lazy";
  import type { Offer } from "../../billing/api";

  /** How long a first paywall waits for the plans before it shows without them. */
  const SHOW_AFTER_MS = 500;

  // The checkout view, a chunk of its own: loaded when a checkout opens, beside Paddle.js.
  const checkoutChunk = createLazyChunk(() => import("./billing-checkout"));

  // The last offer this page loaded: the next paywall opens at its full size at once, then takes the fresh one.
  let lastOffer: Offer | null = null;
</script>

<script lang="ts">
  import { onDestroy, onMount, tick, untrack, type ComponentProps } from "svelte";
  import { t as tr, tn } from "../../core/i18n";
  import { createBillingApi, type BillingApi, type BillingError, type Product, type Upgrade } from "../../billing/api";
  import { loadDodo, openDodo } from "../../billing/dodo";
  import { closeCheckout, loadPaddle, openCheckout, type CheckoutEvent, type CheckoutTotals, type Paddle } from "../../billing/paddle";
  import { site } from "../../core/site";
  import { claimPurchase } from "../../billing/first";
  import type { Commands } from "../../commands";
  import { Plan, type Access } from "../../sync";
  import { Button, Dialog, Icon, IconButton } from "../../ui";
  import { arrivedWith, money, ownsChill } from "./purchase";
  import { yearEndOf } from "./subscription";
  import PaywallMascot from "./PaywallMascot.svelte";

  // The paywall (billing spec §5.4, §5.5; billing UI polish §5–6; pay once, ADR 0088), a lazy dialog: "Keep todopia" —
  // one choice between the Founding Lifetime (the server's ladder) and one year, once, and one button. No subscription
  // is sold, switched or managed here (owner 2026-12-22); a Lifetime account has nothing to buy.
  // Buying: the server creates the transaction at the site's till (ADR 0113), whose script opens it inline in our checkout view (our order summary beside
  // its form), and `checkout.completed` turns to "Thank you — activating…" until the entitlement arrives through
  // sync (`access`), or after 60 s "Payment received — …"; then a quiet welcome with the theme's completion moment. Every
  // price is the server's (`GET /api/billing/offer`).
  let {
    commands,
    access,
    plan,
    dark = false,
    onclose,
    api = createBillingApi(),
    paddle = { load: loadPaddle, open: openCheckout, close: closeCheckout },
    dodo = { load: loadDodo, open: openDodo },
    slowMs = 60_000,
    loadMs = 15_000,
    mascotLoad,
    first = site.codeOnly,
  }: {
    commands: Commands;
    access: { readonly current: Access };
    /** Straight into this plan's checkout (the landing's `?plan=`). */
    plan?: Product;
    /** The theme on screen is dark: Paddle's form follows. */
    dark?: boolean;
    onclose: () => void;
    api?: BillingApi;
    paddle?: { load(token: string, env: "sandbox" | "production"): Promise<Paddle>; open: typeof openCheckout; close: typeof closeCheckout };
    /** The other till (ADR 0113): the server says in a checkout's answer which of the two it is. */
    dodo?: { load: typeof loadDodo; open: typeof openDodo };
    slowMs?: number;
    /** How long the checkout view waits for Paddle's form before offering a retry. */
    loadMs?: number;
    /** The mascot's engine module (`PaywallMascot`'s `load`); a fake in tests. */
    mascotLoad?: ComponentProps<typeof PaywallMascot>["load"];
    /** The site sells Chill first (ADR 0111): a tile of its own, chosen; elsewhere it is one line under the plans. */
    first?: boolean;
  } = $props();

  type Phase = "choose" | "opening" | "checkout" | "activating" | "done" | "slow";
  let phase = $state<Phase>("choose");
  /** The product whose checkout is opening or open. */
  let buying = $state<Product | null>(null);
  /** What the done panel welcomes. */
  let bought = $state<Product>("year-pass");
  let CheckoutView = $state(checkoutChunk.loaded()?.CheckoutView);
  let offer = $state<Offer | null>(lastOffer);
  /** The plans waited for long enough (`SHOW_AFTER_MS`): the dialog shows without them ("Loading…"). */
  let waited = $state(false);
  let offerFailed = $state(false);
  /** The dialog opens at its full size: never a small "Loading…" that grows a moment later. */
  const shown = $derived(offer !== null || offerFailed || waited);
  let message = $state<string | null>(null);
  /** Paddle's order summary and whether its form is in the frame. */
  let totals = $state<CheckoutTotals | null>(null);
  let loaded = $state(false);
  /** How often a card was refused in this checkout, where the form itself does not say so (`dodo.ts`). */
  let declined = $state(0);
  /** Closes the till's form in our view; null when none is open. */
  let shut: (() => void) | null = null;
  /** What the purchase must bring before "activating" ends. */
  let arrived: (a: Access) => boolean = () => false;
  /** The access before the checkout: what was bought shows as a difference from it. */
  let before: Access = untrack(() => access.current);
  let slowTimer: ReturnType<typeof setTimeout> | undefined;
  let alive = true;
  onDestroy(() => {
    alive = false;
    clearTimeout(slowTimer);
    closeTill();
  });

  const ids = $props.id();
  const a = $derived(access.current);
  const lifetime = $derived(a.plan === Plan.LIFETIME);
  /** The account owns Chill (ADR 0110): the Lifetime costs the difference, which the server works out (`upgrade`). */
  const chill = $derived(ownsChill(a));
  let upgrade = $state<Upgrade | null>(null);
  /** The Lifetime's price for this account; null until the server has said the difference. */
  const lifetimePrice = $derived(!chill ? (offer?.lifetime.price ?? null) : (upgrade?.amount ?? null));

  function closeTill() {
    const close = shut;
    shut = null;
    close?.();
  }

  async function loadOffer() {
    offerFailed = false;
    const [r, u] = await Promise.all([api.offer(), chill ? api.upgrade() : null]);
    if (!alive) return;
    if (u?.ok) upgrade = u.value;
    if (!r.ok || (u && !u.ok)) {
      offerFailed = true;
      return;
    }
    offer = lastOffer = r.value;
    // The plans are in: focus goes to the Lifetime's button (Enter buys), not to the dialog's ×, unless the person has
    // moved it to something of their own already.
    await tick();
    const active = document.activeElement;
    const buy = document.querySelector<HTMLElement>("[data-paywall] .buy button");
    if (buy && (!(active instanceof HTMLElement) || active === document.body || active.closest("[data-paywall]") && !active.closest(".options"))) buy.focus();
  }

  function say(error: BillingError) {
    message =
      error === "network"
        ? tr("Checkout needs a connection. Try again when you're online.")
        : error === "lifetime_closed"
          ? tr("Lifetime Pro has just sold out.")
          : error === "has_subscription"
            ? tr("An old subscription on this account still renews. Write to hello@todopia.app.")
            : error === "has_lifetime"
              ? tr("You have Lifetime already — thank you.")
              : error === "plan_retired"
                ? tr("This plan is no longer sold. Reload to see today's plans.")
                : error === "has_chill"
                  ? tr("You have Chill already — thank you.")
                  : error === "pass_ahead"
                  ? tr("You already have more than a year ahead.")
                  : error === "contact_support"
                    ? tr("Something's off with this account's billing. Write to hello@todopia.app.")
                    : tr("Couldn't open the checkout. Try again in a minute.");
  }

  function activating(until: (a: Access) => boolean) {
    arrived = until;
    phase = "activating";
    clearTimeout(slowTimer);
    slowTimer = setTimeout(() => {
      if (phase === "activating") phase = "slow";
    }, slowMs);
  }

  function onEvent(e: CheckoutEvent, t?: CheckoutTotals) {
    if (!alive) return;
    if (t) totals = t;
    if (e === "checkout.loaded") loaded = true;
    else if (e === "checkout.declined") declined++;
    else if (e === "checkout.completed") {
      activating(arrivedWith(bought, before));
      closeTill();
    }
    // Closed, or failed (Paddle's `checkout.error`): back to the plans. After a completed payment it changes nothing.
    else if ((e === "checkout.closed" || e === "checkout.error") && phase === "checkout") {
      phase = "choose";
      if (e === "checkout.error") message = tr("Couldn't open the checkout. Try again in a minute.");
      closeTill();
    }
  }

  function back() {
    phase = "choose";
    closeTill();
  }

  async function buy(product: Product) {
    // One checkout at a time: a double click (or a second button before the first answer) starts nothing more.
    if (phase !== "choose") return;
    message = null;
    buying = product;
    before = a;
    phase = "opening";
    const r = await api.checkout(product);
    if (!alive) return;
    if (!r.ok) {
      if (r.error === "lifetime_closed" && offer) offer = { ...offer, lifetime: { ...offer.lifetime, open: false } };
      say(r.error);
      phase = "choose";
      return;
    }
    const s = r.value;
    let start: () => () => void;
    try {
      // The till's script and our checkout view, together.
      const [opens, view] = await Promise.all([
        s.till === "dodo"
          ? dodo.load().then((sdk) => () => dodo.open(sdk, s, onEvent))
          : paddle.load(s.clientToken, s.environment).then((p) => () => {
              paddle.open(p, s.transactionId, s.email, onEvent, { dark, locale: document.documentElement.lang });
              return () => paddle.close(p);
            }),
        checkoutChunk.load(),
      ]);
      start = opens;
      CheckoutView = view.CheckoutView;
    } catch (e) {
      console.error("paywall: the checkout did not load", e);
      if (!alive) return;
      message = tr("Couldn't load the checkout. Check your connection and try again.");
      phase = "choose";
      return;
    }
    if (!alive) return;
    bought = product;
    totals = null;
    loaded = false;
    declined = 0;
    phase = "checkout";
    await tick(); // the frame's element is in the page before the till's script looks for it
    if (!alive || phase !== "checkout") return;
    shut = start();
  }

  /** A new checkout of the same product (the view's [Try again] when Paddle's form did not load). */
  function retry() {
    const product = buying;
    back();
    if (product) void buy(product);
  }

  // The entitlement arrived (a delta through sync): editing works again, without a reload.
  $effect(() => {
    if ((phase === "activating" || phase === "slow") && arrived(a))
      untrack(() => {
        clearTimeout(slowTimer);
        phase = "done";
      });
  });

  onMount(() => {
    const wait = setTimeout(() => (waited = true), SHOW_AFTER_MS);
    onDestroy(() => clearTimeout(wait));
    void loadOffer();
    // Where one pays before there is an account, a purchase of this browser that has not reached it is claimed once more: it
    // arrives through sync, and nobody pays twice (ADR 0111).
    if (site.codeOnly && !chill) void claimPurchase();
    // Never a checkout the server refuses: a Lifetime account has nothing more to buy.
    if (plan && !lifetime) void buy(plan);
  });

  let mascot = $state<{ react(kind: "hop" | "nod"): void; setAdoring(adoring: boolean): void }>();
  /** When a year bought now ends, "Dec 2027": it starts where a running pass ends, else today (ADR 0088). */
  const yearEnd = $derived(yearEndOf(a.plan === Plan.YEAR_PASS && a.level === "full" && a.canEdit ? (a.fullUntilMs ?? a.accessUntilMs ?? Date.now()) : Date.now()));
  /** What the person picked; the choice shown is the year whenever the Lifetime is closed (fresh plans can reopen it:
   *  a remembered closed ladder never sticks). */
  let picked = $state<Product>(untrack(() => (first ? "chill" : "lifetime")));
  const chillTile = $derived(first && offer?.chill !== undefined && !chill);
  const choice = $derived<Product>(picked === "chill" && chillTile ? "chill" : offer && (!offer.lifetime.open || lifetimePrice === null) ? "year-pass" : picked === "chill" ? "lifetime" : picked);
  /** A tile picked: the choice, and the mascot's answer to it (only when it changes). */
  function pick(p: Product) {
    if (choice === p) return;
    picked = p;
    mascot?.react(p === "year-pass" ? "nod" : "hop");
  }
  const busy = $derived(phase === "opening");
  const label = (p: Product, text: string) => (busy && buying === p ? tr("Opening checkout…") : text);
  const welcome = $derived(
    bought === "chill"
      ? { title: tr("Chill is yours"), line: tr("Yours for good") }
      : bought === "lifetime"
        ? { title: tr("Welcome, founder"), line: tr("Lifetime is yours. Thank you for backing todopia early.") }
        : { title: tr("A year of Pro is yours"), line: tr("Everything is unlocked, on every device. Nothing renews by itself.") },
  );
</script>

{#if (phase === "choose" || phase === "opening") && shown && !lifetime}
  <!-- The simple paywall (owner 2026-12-21): one choice, one button, the money back, one warm touch; nothing else. -->
  <Dialog labelledby="{ids}-keep" size="sm" sheet dataAttrs={{ "data-paywall": "" }} {onclose}>
    <div class="pw">
      <div class="close"><IconButton label={tr("Close")} onclick={onclose}><Icon name="x" size={16} /></IconButton></div>
      <div class="mascot"><PaywallMascot bind:this={mascot} {dark} size={104} load={mascotLoad} /></div>
      <h2 id="{ids}-keep">{chill ? tr("The full version") : tr("Keep todopia")}</h2>
      <p class="sub">{chill ? tr("The full version adds calendars from other apps, AI assistants, imports and more room for files.") : tr("Pay once. No subscription, ever.")}</p>
      {#if message}
        <p class="message" role="alert">{message}</p>
      {/if}
      {#if offer}
        {@const l = offer.lifetime}
        <div class="options" class:three={chillTile} role="radiogroup" aria-label={tr("Plan")}>
          {#if chillTile && offer.chill}
            <button type="button" role="radio" aria-checked={choice === "chill"} class="opt" data-plan="chill" onclick={() => pick("chill")}>
              <span class="what"><span class="name">Chill</span><span class="note">{tr("Yours for good")}</span></span>
              <span class="amt">{money(offer.chill.usd)}</span>
              <span class="dot" aria-hidden="true"><Icon name="check" size={12} /></span>
            </button>
          {/if}
          {#if l.open && lifetimePrice !== null}
            <button type="button" role="radio" aria-checked={choice === "lifetime"} class="opt" data-plan="lifetime" onclick={() => pick("lifetime")}>
              <span class="what"><span class="name">{tr("Lifetime")} <span class="pill">{tr("Best value")}</span></span><span class="note">{#if chill}{tr("You pay only the difference")}{:else}{tn(l.left, "{n} left at this price", "{n} left at this price")}{#if l.next !== null}<br />{tr("then {money}", { money: money(l.next) })}{/if}{/if}</span></span>
              <span class="amt">{money(lifetimePrice)}</span>
              <span class="dot" aria-hidden="true"><Icon name="check" size={12} /></span>
            </button>
          {/if}
          <button type="button" role="radio" aria-checked={choice === "year-pass"} class="opt" data-plan="year-pass" onclick={() => pick("year-pass")}>
            <span class="what"><span class="name">{tr("1 year")}</span><span class="note">{tr("Pro until {date}", { date: yearEnd })}<br />{tr("then decide again")}</span></span>
            <span class="amt">{money(offer.pass.usd)}</span>
            <span class="dot" aria-hidden="true"><Icon name="check" size={12} /></span>
          </button>
        </div>
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="buy"
          onmouseenter={() => mascot?.setAdoring(true)}
          onmouseleave={() => mascot?.setAdoring(false)}
          onfocusin={() => mascot?.setAdoring(true)}
          onfocusout={() => mascot?.setAdoring(false)}
        >
          <Button variant="primary" disabled={busy} onclick={() => buy(choice)}>
            {label(choice, choice === "chill" ? tr("Get Chill — {money}", { money: money(offer.chill!.usd) }) : choice === "lifetime" ? tr("Get Lifetime — {money}", { money: money(lifetimePrice ?? l.price) }) : tr("Get 1 year — {money}", { money: money(offer.pass.usd) }))}
          </Button>
        </div>
        {#if chillTile}
          <p class="assure">{tr("The full version adds calendars from other apps, AI assistants, imports and more room for files.")}</p>
        {:else if offer.chill && !chill}
          <!-- The smaller of the two levels, in words: everything but what only the full version has (ADR 0110). -->
          <p class="assure">{tr("Or everything except calendars from other apps, AI assistants and imports:")} <button type="button" class="less" disabled={busy} data-plan="chill" onclick={() => buy("chill")}>{tr("Chill for {money}, once", { money: money(offer.chill.usd) })}</button></p>
        {/if}
        <p class="assure">{choice === "chill" ? tr("7-day money back · Nothing renews by itself") : tr("30-day money back · Nothing renews by itself")}</p>
        <figure class="maker">
          <blockquote><span>{tr("I built todopia for my own busy days.")}</span> <span>{tr("I hope it makes yours lighter.")}</span></blockquote>
          <figcaption><img class="avatar" src="/app/founder.webp" alt="" width="22" height="22" />Dima</figcaption>
        </figure>
      {:else if offerFailed}
        <p class="message" role="alert">{tr("Plans need a connection.")}</p>
        <Button onclick={loadOffer}>{tr("Try again")}</Button>
      {:else}
        <p class="sub" role="status">{tr("Loading…")}</p>
      {/if}
      {#if !a.canEdit}<Button variant="ghost" onclick={() => commands.run("data.export")}>{tr("Export my data")}</Button>{/if}
    </div>
  </Dialog>
{:else if (phase === "choose" || phase === "opening") && shown}
  <Dialog title={tr("Your plan")} size="sm" sheet dataAttrs={{ "data-paywall": "" }} {onclose}>
    <p class="lead" data-current="lifetime">{tr("You have Lifetime — thank you. There is nothing more to buy.")}</p>
  </Dialog>
{:else if phase === "checkout" && buying && CheckoutView}
  <CheckoutView product={buying} {totals} {loaded} {declined} {loadMs} onback={back} onretry={retry} {onclose} />
{:else if phase === "done"}
  <Dialog labelledby="{ids}-welcome" size="sm" dataAttrs={{ "data-paywall": "" }} {onclose}>
    <div class="welcome">
      <!-- The mascot's celebration (a leap with a full turn), decoration only: the purchase is the moment. -->
      <PaywallMascot {dark} size={112} cheer load={mascotLoad} />
      <h2 id="{ids}-welcome">{welcome.title}</h2>
      <p class="lead" role="status">{welcome.line}</p>
      <Button variant="primary" onclick={onclose}>{tr("Start planning")}</Button>
    </div>
  </Dialog>
{:else if phase === "activating" || phase === "slow"}
  <Dialog title={tr("Your plan")} size="sm" dataAttrs={{ "data-paywall": "" }} {onclose}>
    <p class="lead" role="status">
      {phase === "activating"
        ? tr("Thank you — activating…")
        : tr("Payment received — your plan will appear in a minute. You can close this.")}
    </p>
  </Dialog>
{/if}

<style>
  p {
    margin: 0;
    font-size: var(--text-13);
  }
  .lead {
    color: var(--muted-foreground);
  }
  .message {
    color: var(--pop-red-ink);
  }
  .less {
    padding: 0;
    border: 0;
    background: none;
    color: var(--foreground);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: var(--cursor-hand, pointer);
  }
  /* The simple paywall. */
  .pw {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-2) var(--space-1);
    text-align: center;
  }
  .pw .close {
    position: absolute;
    top: calc(-1 * var(--space-2));
    right: calc(-1 * var(--space-2));
  }
  .pw .mascot {
    margin: 0 0 -4px;
  }
  .pw h2 {
    margin: 0;
    font-size: 1.75rem;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .pw .sub {
    margin: -8px 0 var(--space-1);
    font-size: var(--text-14, 0.875rem);
    color: var(--muted-foreground);
  }
  /* The plans as two tiles side by side (owner 2026-12-21): the name quiet, the price large, one line under it; the
     chosen one in green with a tick in its corner, "Best value" on the Lifetime's top edge. */
  .options {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-3);
    width: 100%;
    margin-top: var(--space-3);
  }
  .three {
    grid-template-columns: repeat(auto-fit, minmax(7.5rem, 1fr));
  }
  .opt {
    position: relative;
    display: grid;
    grid-template-rows: auto auto auto;
    justify-items: center;
    align-content: start;
    min-width: 0;
    padding: 28px var(--space-4) 24px;
    border: 0;
    border-radius: 16px;
    background: color-mix(in oklch, var(--foreground) 4%, transparent);
    box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--foreground) 9%, transparent);
    color: var(--foreground);
    font: inherit;
    text-align: center;
    cursor: var(--cursor-hand, pointer);
    transition:
      box-shadow 160ms ease,
      background-color 160ms ease;
  }
  .opt:hover {
    box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--foreground) 18%, transparent);
  }
  .opt[aria-checked="true"] {
    background: oklch(0.7 0.16 155 / 0.06);
    box-shadow: inset 0 0 0 1.5px oklch(0.72 0.16 155);
  }
  .what {
    display: contents;
  }
  .name {
    grid-row: 1;
    font-size: var(--text-13);
    font-weight: 500;
    color: var(--muted-foreground);
  }
  .opt[aria-checked="true"] .name {
    color: var(--foreground);
  }
  .amt {
    grid-row: 2;
    margin: 6px 0 10px;
    font-size: 2.5rem;
    font-weight: 700;
    line-height: 1;
    letter-spacing: -0.035em;
    font-variant-numeric: tabular-nums;
  }
  .note {
    grid-row: 3;
    max-width: 100%;
    font-size: var(--text-12);
    line-height: 1.45;
    color: var(--muted-foreground);
    text-wrap: balance;
  }
  .pill {
    position: absolute;
    top: 0;
    left: 50%;
    translate: -50% -50%;
    padding: 3px 9px;
    border-radius: var(--radius-control);
    background: oklch(0.72 0.16 155);
    color: oklch(0.17 0.03 155);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.08em;
    line-height: 1.2;
    text-transform: uppercase;
    white-space: nowrap;
  }
  .dot {
    position: absolute;
    top: 12px;
    right: 12px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    border-radius: var(--radius-full);
    box-shadow: inset 0 0 0 1.5px color-mix(in oklch, var(--foreground) 20%, transparent);
    color: transparent;
    transition:
      background-color 160ms ease,
      box-shadow 160ms ease;
  }
  .opt[aria-checked="true"] .dot {
    box-shadow: none;
    background: oklch(0.72 0.16 155);
    color: oklch(0.17 0.03 155);
  }
  @media (prefers-reduced-motion: reduce) {
    .opt,
    .dot {
      transition: none;
    }
  }
  .pw .buy {
    width: 100%;
    margin-top: var(--space-2);
  }
  .pw .buy :global(.btn) {
    width: 100%;
    min-height: 44px;
    font-size: var(--text-14, 0.875rem);
  }
  .assure {
    margin: 0;
    font-size: var(--text-12);
    color: var(--muted-foreground);
  }
  /* The maker's note (owner 2026-12-21): one line in quotes, signed with his photo and name, as a friend's. */
  .maker {
    display: grid;
    justify-items: center;
    gap: var(--space-2);
    margin: var(--space-3) 0 0;
  }
  .maker blockquote {
    max-width: 24em;
    margin: 0;
    font-size: var(--text-13);
    line-height: 1.5;
    color: color-mix(in oklch, var(--foreground) 80%, transparent);
    text-wrap: balance;
  }
  /* A sentence never breaks in its middle: the line breaks between the two. */
  .maker blockquote span {
    display: inline-block;
  }
  .maker blockquote::before {
    content: "\201C";
  }
  .maker blockquote::after {
    content: "\201D";
  }
  .maker figcaption {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--text-12);
    color: var(--muted-foreground);
  }
  .avatar {
    flex: none;
    width: 22px;
    height: 22px;
    border-radius: var(--radius-full);
    object-fit: cover;
  }
  /* The Lifetime's button: the trial chip's green, the one accented action of the dialog. */
  .buy :global(.btn) {
    background: var(--pro);
    border-color: transparent;
    color: var(--pro-foreground);
  }
  /* The buy button under the pointer (owner 2026-12-21): its green lights up, a thin highlight on its top edge (ui
     Button's primary hover would turn it the theme's colour); the mascot hops beside it (`cheerOnHover`). */
  @media (hover: hover) and (pointer: fine) {
    .buy :global(.btn:hover:not(:disabled)) {
      background: linear-gradient(oklch(0.79 0.16 155), oklch(0.7 0.17 155));
      box-shadow: inset 0 1px 0 oklch(1 0 0 / 0.35);
    }
  }
  .welcome {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-6) 0 var(--space-2);
    text-align: center;
  }
  .welcome h2 {
    margin: 0;
    font-size: var(--text-18);
    font-weight: 600;
  }
  .welcome :global(.btn) {
    margin-top: var(--space-3);
  }
</style>
