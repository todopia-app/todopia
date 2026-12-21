<script lang="ts" module>
  import { createLazyChunk } from "../../core/lazy";

  // The checkout view, a chunk of its own: loaded when a checkout opens, beside Paddle.js.
  const checkoutChunk = createLazyChunk(() => import("./billing-checkout"));
</script>

<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { createBillingApi, type BillingApi, type BillingError, type Offer, type Product } from "../../billing/api";
  import { closeCheckout, loadPaddle, openCheckout, type CheckoutEvent, type CheckoutTotals, type Paddle } from "../../billing/paddle";
  import type { Commands } from "../../commands";
  import { Plan, type Access } from "../../sync";
  import { Button, Checkbox, Dialog, Icon } from "../../ui";
  import Perks from "./Perks.svelte";
  import { isPro, money, paidAccess } from "./plan-text";
  import { dateOf, yearlySaving } from "./subscription";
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
  let offer = $state<Offer | null>(null);
  let offerFailed = $state(false);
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
    if (r.ok) offer = r.value;
    else offerFailed = true;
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
    void loadOffer();
    // Only a checkout the page offers: anything else (a Lifetime account, Pro for a subscriber) just opens the paywall,
    // never a checkout the server refuses; a renewing subscriber's `?plan=year-pass` lands on its plan, a click away.
    if (plan && offered(plan)) void buy(plan);
  });

  // Feather's shield: the money-back line's mark (here, not in the shell's icon table).
  const SHIELD = '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>';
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

{#if phase === "choose" || phase === "opening"}
  <Dialog title={lifetime ? "Your plan" : "Choose your plan"} size="lg" sheet dataAttrs={{ "data-paywall": "" }} {onclose}>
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
        {#if a.plan === Plan.TRIAL && a.canEdit && a.trialDaysLeft !== null}
          <p class="context">{a.trialDaysLeft} {a.trialDaysLeft === 1 ? "day" : "days"} left in your trial. Your tasks and lists stay yours, whichever you choose.</p>
        {:else if !a.canEdit}
          <p class="context">Your tasks and lists are safe. Pick a plan to keep editing.</p>
        {/if}
        <div class="cards">
          <section class="card founding" data-plan="lifetime" aria-labelledby="{ids}-lifetime">
            {#if l.open}<span class="badge">Best value</span>{/if}
            <h3 id="{ids}-lifetime">Lifetime Pro</h3>
            {#if l.open}
              <p class="price"><b>{money(l.price)}</b><span>once</span></p>
              {#if l.price < 2 * offer.pass.usd}<p class="value">Less than two years of the yearly pass, and yours forever.</p>{/if}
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
          {:else}
            <section class="card" data-plan="year-pass" aria-labelledby="{ids}-year">
              <h3 id="{ids}-year">1 year</h3>
              <p class="price"><b>{money(offer.pass.usd)}</b><span>once</span></p>
              <p class="fine">One-time payment. No subscription.</p>
              <p class="fine">{scheduled && a.accessUntilMs !== null ? `Starts when your Pro ends, ${dateOf(a.accessUntilMs)}.` : "Buy another year whenever you like."}</p>
              <div class="cta">
                <Button disabled={busy} onclick={() => buy("year-pass")}>{label("year-pass", `Get a year — ${money(offer.pass.usd)}`)}</Button>
                {#if scheduled}
                  <Button variant="ghost" disabled={busy} onclick={resume}>{busy && resuming ? "Resuming…" : "Resume subscription"}</Button>
                {/if}
              </div>
            </section>
          {/if}
        </div>
        <p class="guarantee"><Icon paths={SHIELD} size={16} />30-day money back, no questions. Nothing renews by itself.</p>
        <div class="included">
          <p class="kicker">Every plan includes</p>
          <Perks label="Every plan" soon={false} />
        </div>
        <div class="founder">
          <img class="face" src="/app/founder.webp" alt="" width="40" height="40" loading="lazy" decoding="async" />
          <p>Hi, I'm Dima. I build todopia on my own, and your purchase keeps it going.</p>
        </div>
        <p class="tax">Prices in USD. Sales tax is added at checkout where it applies.</p>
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
      <!-- The theme's completion moment on a checked box (ui Checkbox's `flash`), decoration only. -->
      <span class="moment" inert aria-hidden="true"><Checkbox checked flash label="Plan active" onchange={() => {}} /></span>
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
  .fine,
  .tax,
  .kicker {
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
  .card.founding {
    position: relative;
    border-color: var(--primary);
    box-shadow: var(--shadow-md);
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
  .context {
    margin: 0;
    font-size: var(--text-13);
    color: var(--muted-foreground);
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
  .founder {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }
  .founder p {
    margin: 0;
    font-size: var(--text-13);
    color: var(--muted-foreground);
  }
  .face {
    flex: none;
    width: 40px;
    height: 40px;
    border-radius: var(--radius-full);
    object-fit: cover;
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
  .included {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .tax {
    font-size: var(--text-12);
  }
  .welcome {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-6) 0 var(--space-2);
    text-align: center;
  }
  .moment {
    display: inline-flex;
    margin-bottom: var(--space-3);
    transform: scale(1.75);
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
