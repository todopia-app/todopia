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
  import { createBillingApi, type BillingApi, type BillingError, type Product } from "../../billing/api";
  import { closeCheckout, loadPaddle, openCheckout, type CheckoutEvent, type CheckoutTotals, type Paddle } from "../../billing/paddle";
  import type { Commands } from "../../commands";
  import { Plan, type Access } from "../../sync";
  import { Button, Dialog, Icon, IconButton } from "../../ui";
  import { isPro, money, paidAccess } from "./plan-text";
  import { dateOf, yearlySaving } from "./subscription";
  import PaywallMascot from "./PaywallMascot.svelte";
  import SwitchConfirm from "./SwitchConfirm.svelte";

  // The paywall (billing spec §5.4, §5.5; billing UI polish §5–6; pay once, ADR 0088), a lazy dialog: "Choose your
  // plan" — the Founding Lifetime as the highlighted card (the server's ladder: its price, a slim bar of this tier's
  // seats, "then $X", the money-back line) beside one year, once ($29, no subscription), one primary button per card,
  // the perks as a checklist, the tax line, "Export my data" while expired. No subscription is sold. Only what the
  // server would sell (its checkout refuses a year while a subscription renews, a past-due switch and anything to a
  // Lifetime account): a renewing monthly subscriber gets "Switch to yearly", a renewing yearly one (or a past-due
  // monthly one) the Lifetime alone with the plan it is on and [Manage subscription] (Settings → Plan), a Lifetime
  // account nothing to buy; a subscription whose cancel is scheduled the Lifetime and the year (which starts where the
  // paid period ends), with [Resume subscription] beside it. The switch to yearly asks first (`SwitchConfirm`).
  // Buying: the server creates the transaction, Paddle.js opens it inline in our checkout view (our order summary beside
  // Paddle's form), and `checkout.completed` turns to "Thank you — activating…" until the entitlement arrives through
  // sync (`access`), or after 60 s "Payment received — …" ("Your subscription continues — …" after a resume, no payment); then a quiet welcome with the theme's completion moment. Every
  // price is the server's (`GET /api/billing/offer`).
  let {
    commands,
    access,
    plan,
    dark = false,
    onclose,
    api = createBillingApi(),
    paddle = { load: loadPaddle, open: openCheckout, close: closeCheckout },
    slowMs = 60_000,
    loadMs = 15_000,
    mascotLoad,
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
    slowMs?: number;
    /** How long the checkout view waits for Paddle's form before offering a retry. */
    loadMs?: number;
    /** The mascot's engine module (`PaywallMascot`'s `load`); a fake in tests. */
    mascotLoad?: ComponentProps<typeof PaywallMascot>["load"];
  } = $props();

  type Phase = "choose" | "opening" | "checkout" | "activating" | "done" | "slow";
  let phase = $state<Phase>("choose");
  /** What is being bought or changed: a product's checkout, or the switch to yearly. */
  let buying = $state<Product | "switch" | null>(null);
  /** What the done panel welcomes: a purchase, the switch to yearly or a resumed subscription. */
  let bought = $state<Product | "switch" | "resume">("year-pass");
  /** A running year pass's end when another year is bought: the purchase has arrived once the end moves later. */
  let untilBefore: number | null = null;
  /** The switch's confirm is open. */
  let confirmSwitch = $state(false);
  /** The resume is the request in flight. */
  let resuming = $state(false);
  let CheckoutView = $state(checkoutChunk.loaded()?.CheckoutView);
  let offer = $state<Offer | null>(lastOffer);
  /** The plans waited for long enough (`SHOW_AFTER_MS`): the dialog shows without them ("Loading…"). */
  let waited = $state(false);
  let offerFailed = $state(false);
  /** The dialog opens at its full size: never a small "Loading…" that grows a moment later. */
  const shown = $derived(offer !== null || offerFailed || waited);
  let message = $state<string | null>(null);
  /** The 409 that says a subscription runs: the subscription page is the way, not a second checkout. */
  let manageInstead = $state(false);
  /** Paddle's order summary and whether its form is in the frame. */
  let totals = $state<CheckoutTotals | null>(null);
  let loaded = $state(false);
  /** The Paddle.js whose inline checkout is open, closed when the view goes. */
  let open: Paddle | null = null;
  /** What the purchase must bring before "activating" ends. */
  let arrived: (a: Access) => boolean = paidAccess;
  let slowTimer: ReturnType<typeof setTimeout> | undefined;
  let alive = true;
  onDestroy(() => {
    alive = false;
    clearTimeout(slowTimer);
    closePaddle();
  });

  const ids = $props.id();
  const a = $derived(access.current);
  /** A subscription that renews: the server refuses a second one (`has_subscription`); a scheduled cancel does not count. */
  const subscribed = $derived(isPro(a) && a.renews);
  /** A renewing monthly subscription that may switch: a past-due one cannot (`payment_failed`), the portal first. */
  const monthly = $derived(subscribed && a.plan === Plan.PRO_MONTHLY && !a.paymentFailed);
  /** The subscription it is on, shown instead of Pro's plans: nothing of Pro to buy or switch to. */
  const current = $derived(subscribed && !monthly);
  /** A Pro whose cancel is scheduled, with access left: its Pro card resumes it instead of selling a second one. */
  const scheduled = $derived(isPro(a) && !a.renews && a.canEdit);
  const lifetime = $derived(a.plan === Plan.LIFETIME);
  /** The products this account can check out now (the landing's `?plan=` starts nothing else). */
  const offered = (p: Product) => !lifetime && (p === "lifetime" || !subscribed);

  function closePaddle() {
    const p = open;
    open = null;
    if (p) paddle.close(p);
  }

  async function loadOffer() {
    offerFailed = false;
    const r = await api.offer();
    if (!alive) return;
    if (!r.ok) {
      offerFailed = true;
      return;
    }
    offer = lastOffer = r.value;
    // The plans are in: focus goes to the Lifetime's button (Enter buys), not to the dialog's ×, unless the person has
    // moved it to something of their own already.
    await tick();
    const active = document.activeElement;
    const buy = document.querySelector<HTMLElement>("[data-paywall] .buy button");
    if (buy && (!(active instanceof HTMLElement) || active === document.body || active.closest("[data-paywall]") && !active.closest(".cards"))) buy.focus();
  }

  function say(error: BillingError) {
    manageInstead = error === "has_subscription" || error === "payment_failed";
    message =
      error === "network"
        ? "Checkout needs a connection. Try again when you're online."
        : error === "lifetime_closed"
          ? "Lifetime Pro has just sold out."
          : error === "has_subscription"
            ? "You already have a subscription. Change it from the subscription page."
            : error === "has_lifetime"
              ? "You have Lifetime already — thank you."
              : error === "no_subscription"
                ? "There is no subscription to switch."
                : error === "same_plan"
                  ? "You're on that plan already."
                  : error === "not_scheduled"
                    ? "Your subscription renews already."
                  : error === "plan_retired"
                    ? "This plan is no longer sold. Reload to see today's plans."
                  : error === "pass_ahead"
                    ? "You already have more than a year ahead."
                  : error === "has_pass"
                    ? "You have a year of Pro already, so your subscription stays cancelled."
                  : error === "contact_support"
                    ? "Something's off with this account's billing. Write to hello@todopia.app."
                    : error === "payment_failed"
                      ? "Your last payment failed. Update your payment method first."
                      : "Couldn't open the checkout. Try again in a minute.";
  }

  /** The subscription page (Settings → Plan) over the planner; the paywall goes. */
  function manage() {
    commands.run("nav.settingsSection", { section: "plan" });
    onclose();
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
    else if (e === "checkout.completed") {
      const before = untilBefore;
      activating(before === null ? paidAccess : (x) => paidAccess(x) && (x.accessUntilMs ?? 0) > before);
      closePaddle();
    }
    // Closed, or failed (Paddle's `checkout.error`): back to the plans. After a completed payment it changes nothing.
    else if ((e === "checkout.closed" || e === "checkout.error") && phase === "checkout") {
      phase = "choose";
      if (e === "checkout.error") message = "Couldn't open the checkout. Try again in a minute.";
      closePaddle();
    }
  }

  function back() {
    phase = "choose";
    closePaddle();
  }

  async function buy(product: Product) {
    // One checkout at a time: a double click (or a second button before the first answer) starts nothing more.
    if (phase !== "choose") return;
    message = null;
    manageInstead = false;
    buying = product;
    untilBefore = product === "year-pass" && a.plan === Plan.YEAR_PASS && a.canEdit ? a.accessUntilMs : null;
    phase = "opening";
    const r = await api.checkout(product);
    if (!alive) return;
    if (!r.ok) {
      if (r.error === "lifetime_closed" && offer) offer = { ...offer, lifetime: { ...offer.lifetime, open: false } };
      say(r.error);
      phase = "choose";
      return;
    }
    let p: Paddle;
    try {
      // Paddle.js and our checkout view, together.
      const [loadedPaddle, view] = await Promise.all([paddle.load(r.value.clientToken, r.value.environment), checkoutChunk.load()]);
      p = loadedPaddle;
      CheckoutView = view.CheckoutView;
    } catch (e) {
      console.error("paywall: the checkout did not load", e);
      if (!alive) return;
      message = "Couldn't load the checkout. Check your connection and try again.";
      phase = "choose";
      return;
    }
    if (!alive) return;
    bought = product;
    totals = null;
    loaded = false;
    phase = "checkout";
    await tick(); // the frame's element is in the page before Paddle.js looks for it
    if (!alive || phase !== "checkout") return;
    open = p;
    paddle.open(p, r.value.transactionId, r.value.email, onEvent, { dark, locale: document.documentElement.lang });
  }

  /** A new checkout of the same product (the view's [Try again] when Paddle's form did not load). */
  function retry() {
    const product = buying;
    back();
    if (product && product !== "switch") void buy(product);
  }

  async function resume() {
    if (phase !== "choose") return;
    message = null;
    manageInstead = false;
    resuming = true;
    phase = "opening";
    const r = await api.resume();
    if (!alive) return;
    resuming = false;
    if (!r.ok) {
      say(r.error);
      phase = "choose";
      return;
    }
    bought = "resume";
    activating((x) => x.renews);
  }

  async function switchToYearly() {
    confirmSwitch = false;
    if (phase !== "choose") return;
    message = null;
    buying = "switch";
    phase = "opening";
    const r = await api.switchPlan("pro-yearly");
    if (!alive) return;
    if (!r.ok) {
      say(r.error);
      phase = "choose";
      return;
    }
    bought = "switch";
    activating((x) => x.plan === Plan.PRO_YEARLY);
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
    // Only a checkout the page offers: anything else (a Lifetime account, Pro for a subscriber) just opens the paywall,
    // never a checkout the server refuses; a renewing subscriber's `?plan=year-pass` lands on its plan, a click away.
    if (plan && offered(plan)) void buy(plan);
  });

  // Feather's shield: the money-back line's mark (here, not in the shell's icon table).
  const SHIELD = '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>';
  let mascot = $state<{ react(kind: "hop" | "nod"): void; setAdoring(adoring: boolean): void }>();
  /** When a year bought now ends, "Dec 2027": it starts where the access paid for ends (a scheduled cancel's period, a
   *  running pass), else today (ADR 0088). */
  const yearEnd = $derived.by(() => {
    const paidAhead = (scheduled || a.plan === Plan.YEAR_PASS) && a.canEdit && a.accessUntilMs !== null ? a.accessUntilMs : Date.now();
    const end = new Date(paidAhead);
    end.setFullYear(end.getFullYear() + 1);
    return end.toLocaleDateString("en-US", { month: "short", year: "numeric" });
  });
  /** What the person picked; the choice shown is the year whenever the Lifetime is closed (fresh plans can reopen it:
   *  a remembered closed ladder never sticks). */
  let picked = $state<Product>("lifetime");
  const choice = $derived<Product>(offer && !offer.lifetime.open ? "year-pass" : picked);
  /** A tile picked: the choice, and the mascot's answer to it (only when it changes). */
  function pick(p: Product) {
    if (choice === p) return;
    picked = p;
    mascot?.react(p === "lifetime" ? "hop" : "nod");
  }
  const busy = $derived(phase === "opening");
  const label = (p: Product | "switch", text: string) => (busy && buying === p ? (p === "switch" ? "Switching…" : "Opening checkout…") : text);
  const saving = $derived(yearlySaving(offer));
  const welcome = $derived(
    bought === "lifetime"
      ? { title: "Welcome, founder", line: "Lifetime is yours. Thank you for backing todopia early." }
      : bought === "switch"
        ? { title: "You're on Pro yearly", line: "Thank you. Your plan now renews once a year." }
        : bought === "resume"
          ? { title: "Pro continues", line: "Your subscription renews again. Thank you for staying." }
        : { title: "A year of Pro is yours", line: "Everything is unlocked, on every device. Nothing renews by itself." },
  );
</script>

{#if (phase === "choose" || phase === "opening") && shown && !lifetime && !current && !monthly}
  <!-- The simple paywall (owner 2026-12-21): one choice, one button, the money back, one warm touch; nothing else. -->
  <Dialog labelledby="{ids}-keep" size="sm" sheet dataAttrs={{ "data-paywall": "" }} {onclose}>
    <div class="pw">
      <div class="close"><IconButton label="Close" onclick={onclose}><Icon name="x" size={16} /></IconButton></div>
      <div class="mascot"><PaywallMascot bind:this={mascot} {dark} size={104} load={mascotLoad} /></div>
      <h2 id="{ids}-keep">Keep todopia</h2>
      <p class="sub">Pay once. No subscription, ever.</p>
      {#if message}
        <p class="message" role="alert">{message}</p>
        {#if manageInstead}<Button onclick={manage}>Manage subscription</Button>{/if}
      {/if}
      {#if offer}
        {@const l = offer.lifetime}
        <div class="options" role="radiogroup" aria-label="Plan">
          {#if l.open}
            <button type="button" role="radio" aria-checked={choice === "lifetime"} class="opt" data-plan="lifetime" onclick={() => pick("lifetime")}>
              <span class="what"><span class="name">Lifetime <span class="pill">Best value</span></span><span class="note">{l.left} left at this price{#if l.next !== null}<br />then {money(l.next)}{/if}</span></span>
              <span class="amt">{money(l.price)}</span>
              <span class="check" aria-hidden="true"><Icon name="check" size={12} /></span>
            </button>
          {/if}
          <button type="button" role="radio" aria-checked={choice === "year-pass"} class="opt" data-plan="year-pass" onclick={() => pick("year-pass")}>
            <span class="what"><span class="name">1 year</span><span class="note">Pro until {yearEnd}<br />then decide again</span></span>
            <span class="amt">{money(offer.pass.usd)}</span>
            <span class="check" aria-hidden="true"><Icon name="check" size={12} /></span>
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
            {label(choice, choice === "lifetime" ? `Get Lifetime — ${money(l.price)}` : `Get 1 year — ${money(offer.pass.usd)}`)}
          </Button>
        </div>
        {#if scheduled}<Button variant="ghost" disabled={busy} onclick={resume}>{busy && resuming ? "Resuming…" : "Resume subscription instead"}</Button>{/if}
        <p class="assure">30-day money back · Nothing renews by itself</p>
        <figure class="maker">
          <blockquote><span>I built todopia for my own busy days.</span> <span>I hope it makes yours lighter.</span></blockquote>
          <figcaption><img src="/app/founder.webp" alt="" width="22" height="22" />Dima</figcaption>
        </figure>
      {:else if offerFailed}
        <p class="message" role="alert">Plans need a connection.</p>
        <Button onclick={loadOffer}>Try again</Button>
      {:else}
        <p class="sub" role="status">Loading…</p>
      {/if}
      {#if !a.canEdit}<Button variant="ghost" onclick={() => commands.run("data.export")}>Export my data</Button>{/if}
    </div>
  </Dialog>
{:else if (phase === "choose" || phase === "opening") && shown}
  <Dialog title={lifetime ? "Your plan" : "Keep planning with todopia"} size="lg" sheet dataAttrs={{ "data-paywall": "" }} {onclose}>
    <div class="paywall">
      {#if message}
        <div class="notice">
          <p class="message" role="alert">{message}</p>
          {#if manageInstead}<Button onclick={manage}>Manage subscription</Button>{/if}
        </div>
      {/if}
      {#if lifetime}
        <p class="lead" data-current="lifetime">You have Lifetime — thank you. There is nothing more to buy.</p>
      {:else if offer}
        {@const l = offer.lifetime}
        {@const tierSold = l.next === null ? l.founders : l.founders % 25}
        <div class="cards">
          <section class="card founding" data-plan="lifetime" aria-labelledby="{ids}-lifetime">
            {#if l.open}<span class="badge">Best value</span>{/if}
            <h3 id="{ids}-lifetime">Lifetime Pro</h3>
            {#if l.open}
              <p class="price"><b>{money(l.price)}</b><span>once</span></p>
              {#if l.price < 2 * offer.pass.usd}<p class="value">Less than two years of the yearly pass.</p>{/if}
              {#if tierSold > 0}<div class="seats" aria-hidden="true"><span style:--sold={tierSold / (tierSold + l.left)}></span></div>{/if}
              <p class="fine">{l.left} {l.left === 1 ? "seat" : "seats"} left at this price{#if l.next !== null}, then {money(l.next)}{/if}</p>
              <div class="cta buy">
                <Button variant="primary" disabled={busy} onclick={() => buy("lifetime")}>{label("lifetime", `Keep todopia forever — ${money(l.price)}`)}</Button>
              </div>
            {:else}
              <p class="fine">Lifetime Pro is closed: all its seats are taken.</p>
            {/if}
          </section>
          {#if current}
            <section class="card" data-current={a.plan === Plan.PRO_YEARLY ? "pro-yearly" : "pro-monthly"} aria-labelledby="{ids}-pro">
              <h3 id="{ids}-pro">Pro</h3>
              <p class="fine">You're on Pro {a.plan === Plan.PRO_YEARLY ? "yearly" : "monthly"}.{a.paymentFailed ? " Your last payment failed." : ""}</p>
              <div class="cta"><Button onclick={manage}>Manage subscription</Button></div>
            </section>
          {:else if monthly}
            <section class="card" data-plan="pro-yearly" aria-labelledby="{ids}-pro">
              <h3 id="{ids}-pro">Pro</h3>
              <p class="price"><b>{money(Math.round((offer.pro.yearly / 12) * 100) / 100)}</b><span>/ month</span></p>
              <p class="fine">Billed yearly — {money(offer.pro.yearly)} a year{saving ? `, save ${saving}` : ""}</p>
              <p class="fine">You're on monthly now.</p>
              <div class="cta">
                <Button variant="primary" disabled={busy} onclick={() => (confirmSwitch = true)}>{label("switch", `Switch to yearly — ${money(offer.pro.yearly)}`)}</Button>
              </div>
            </section>
          {/if}
        </div>
        <p class="guarantee"><Icon paths={SHIELD} size={16} />30-day money back, no questions. Nothing renews by itself.</p>
      {:else if offerFailed}
        <p class="message" role="alert">Plans need a connection.</p>
        <div><Button onclick={loadOffer}>Try again</Button></div>
      {:else}
        <p class="lead" role="status">Loading…</p>
      {/if}
      {#if !a.canEdit}
        <div><Button variant="ghost" onclick={() => commands.run("data.export")}>Export my data</Button></div>
      {/if}
    </div>
    {#if confirmSwitch}<SwitchConfirm {offer} onconfirm={switchToYearly} oncancel={() => (confirmSwitch = false)} />{/if}
  </Dialog>
{:else if phase === "checkout" && buying && buying !== "switch" && CheckoutView}
  <CheckoutView product={buying} {totals} {loaded} {loadMs} onback={back} onretry={retry} {onclose} />
{:else if phase === "done"}
  <Dialog labelledby="{ids}-welcome" size="sm" dataAttrs={{ "data-paywall": "" }} {onclose}>
    <div class="welcome">
      <!-- The mascot's celebration (a leap with a full turn), decoration only: the purchase is the moment. -->
      <PaywallMascot {dark} size={112} cheer load={mascotLoad} />
      <h2 id="{ids}-welcome">{welcome.title}</h2>
      <p class="lead" role="status">{welcome.line}</p>
      <Button variant="primary" onclick={onclose}>Start planning</Button>
    </div>
  </Dialog>
{:else if phase === "activating" || phase === "slow"}
  <Dialog title="Your plan" size="sm" dataAttrs={{ "data-paywall": "" }} {onclose}>
    <p class="lead" role="status">
      {phase === "activating"
        ? "Thank you — activating…"
        : bought === "resume"
          ? "Your subscription continues — it will show here in a minute."
          : "Payment received — your plan will appear in a minute. You can close this."}
    </p>
  </Dialog>
{/if}

<style>
  .paywall {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }
  p {
    margin: 0;
    font-size: var(--text-13);
  }
  .lead,
  .fine {
    color: var(--muted-foreground);
  }
  .notice {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-3);
  }
  .message {
    color: var(--pop-red-ink);
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-4);
  }
  @media (max-width: 639px) {
    .cards {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-5);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--card);
    color: var(--card-foreground);
  }
  /* Lifetime Pro (the Founding Lifetime) is the highlighted card: the theme's highlight on its edge, lifted by the theme's shadow. */
  /* The highlighted card: the badge's and the button's green on its edge, a soft glow of it around. */
  .card.founding {
    position: relative;
    border-color: oklch(0.7 0.16 155);
    box-shadow:
      0 0 0 1px oklch(0.7 0.16 155 / 0.5),
      0 8px 32px -8px oklch(0.7 0.16 155 / 0.35);
  }
  /* The highlighted card's mark, on its top edge (the reference's "POPULAR"). */
  .badge {
    position: absolute;
    top: 0;
    left: 50%;
    translate: -50% -50%;
    padding: 2px var(--space-2);
    border-radius: var(--radius-full);
    background: linear-gradient(oklch(0.73 0.16 155), oklch(0.65 0.165 155));
    color: oklch(0.15 0.03 155);
    font-size: var(--text-11);
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    white-space: nowrap;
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
    border-radius: var(--radius-full);
    background: oklch(0.72 0.16 155);
    color: oklch(0.17 0.03 155);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.08em;
    line-height: 1.2;
    text-transform: uppercase;
    white-space: nowrap;
  }
  .check {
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
  .opt[aria-checked="true"] .check {
    box-shadow: none;
    background: oklch(0.72 0.16 155);
    color: oklch(0.17 0.03 155);
  }
  @media (prefers-reduced-motion: reduce) {
    .opt,
    .check {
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
  .maker img {
    flex: none;
    width: 22px;
    height: 22px;
    border-radius: var(--radius-full);
    object-fit: cover;
  }
  .value {
    margin: 0;
    font-size: var(--text-13);
    color: var(--foreground);
  }
  /* The Lifetime's button: the trial chip's green, the one accented action of the dialog. */
  .buy :global(.btn) {
    background: linear-gradient(oklch(0.73 0.16 155), oklch(0.65 0.165 155));
    border-color: transparent;
    color: oklch(0.15 0.03 155);
  }
  /* The buy button under the pointer (owner 2026-12-21): its green lights up, a thin highlight on its top edge (ui
     Button's primary hover would turn it the theme's colour); the mascot hops beside it (`cheerOnHover`). */
  @media (hover: hover) and (pointer: fine) {
    .buy :global(.btn:hover:not(:disabled)) {
      background: linear-gradient(oklch(0.79 0.16 155), oklch(0.7 0.17 155));
      box-shadow: inset 0 1px 0 oklch(1 0 0 / 0.35);
    }
  }
  .guarantee {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    margin: 0;
    font-size: var(--text-13);
    color: var(--foreground);
  }
  h3 {
    margin: 0;
    font-size: var(--text-13);
    font-weight: 600;
  }
  .price {
    display: flex;
    align-items: baseline;
    gap: var(--space-1);
    margin-top: var(--space-2);
    color: var(--muted-foreground);
  }
  .price b {
    color: var(--card-foreground);
    font-size: calc(var(--text-18) * 1.75);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.01em;
    line-height: 1.1;
  }
  .seats {
    height: 0.25rem;
    overflow: hidden;
    border-radius: var(--radius-control);
    background: var(--muted);
  }
  .seats span {
    display: block;
    height: 100%;
    background: var(--primary);
    transform: scaleX(var(--sold, 0));
    transform-origin: left;
  }
  /* The buttons of both cards on one line, whatever the text above them. */
  .cta {
    display: flex;
    margin-top: auto;
    padding-top: var(--space-3);
  }
  .cta :global(.btn) {
    flex: 1;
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
