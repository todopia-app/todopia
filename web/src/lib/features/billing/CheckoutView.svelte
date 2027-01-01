<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { t, lang, locale } from "../../core/i18n";
  import type { Product } from "../../billing/api";
  import { FRAME_TARGET, type CheckoutTotals } from "../../billing/paddle";
  import { Button, Dialog, Icon } from "../../ui";

  // The checkout, ours (billing UI polish §6): the order summary on the left — the product and what the buyer pays (the
  // total, tax included: the price the paywall advertised where tax is inclusive), then subtotal,
  // tax and total, all from Paddle's `checkout.loaded` / `checkout.updated` data (the server prices the Lifetime when
  // the transaction is made, so the offer the paywall opened with may be out of date: none of it is shown here; Dodo's
  // form tells the same in its own events, ADR 0113) — and Paddle's inline payment form on the right, in the element with the class `FRAME_TARGET` (Paddle.js appends its
  // frame there). Below 768 px the dialog is a sheet and the summary sits above the form. A click on the scrim keeps the
  // dialog (typed card details would be lost); `Esc` and × close it. Focus stays on the back link when the form loads
  // (keys typed inside Paddle's frame never reach the dialog, so `Esc` would not work there); Tab from it reaches the form, and Tab out of its end comes back to the dialog's start (a sentinel after the frame: keys
  // typed inside Paddle's frame never reach the dialog's trap). No `checkout.loaded` within `loadMs`: "Couldn't load the
  // checkout." with [Try again].
  let {
    product,
    totals,
    loaded,
    declined = 0,
    loadMs = 15_000,
    onback,
    onretry,
    onclose,
  }: {
    product: Product;
    /** Paddle's figures; null until its first event. */
    totals: CheckoutTotals | null;
    /** Paddle's form is in the frame (`checkout.loaded`). */
    loaded: boolean;
    /** How often a card was refused where the till's form does not say so. */
    declined?: number;
    loadMs?: number;
    onback: () => void;
    /** A new checkout of the same product. */
    onretry: () => void;
    onclose: () => void;
  } = $props();

  // Feather's arrow-left (the back link only: out of the shell's icon table).
  const BACK = '<line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline>';

  let back = $state<HTMLButtonElement>();
  let target = $state<HTMLDivElement>();
  let stalled = $state(false);
  const timer = setTimeout(() => (stalled = true), untrack(() => loadMs));
  onDestroy(() => clearTimeout(timer));

  /** Before Paddle's data: our name for the product, no price. */
  const LABEL: Record<Product, string> = { lifetime: t("Lifetime Pro"), "year-pass": t("Pro, 1 year"), chill: "Chill" };
  const fmt = (n: number, currency: string, whole = false) =>
    new Intl.NumberFormat(lang() === "en" ? "en-US" : locale(), { style: "currency", currency, ...(whole && Number.isInteger(n) ? { maximumFractionDigits: 0 } : {}) }).format(n);
  const per = (interval: string | null) => (interval === null ? t("once") : interval === "year" ? t("a year") : interval === "month" ? t("a month") : t("every {interval}", { interval }));
  const name = $derived(totals?.product || LABEL[product]);
  const note = $derived(product === "chill" ? t("7-day money back · Nothing renews by itself") : t("30-day money back, no questions."));
  const frame = () => target?.querySelector("iframe") ?? null;

  // The form is there: no retry. Focus stays where it is (the back link): keys typed inside Paddle's cross-origin frame
  // never reach the dialog, so `Esc` would stop working there; Tab reaches the frame.
  $effect(() => {
    if (!loaded) return;
    untrack(() => {
      clearTimeout(timer);
      stalled = false;
    });
  });

  /** Tab out of Paddle's frame lands here (no related target: it came from the frame) and goes back to the dialog's
   * start; Shift+Tab wrapping from the dialog's first control (a related target in the dialog) goes to the frame. */
  function wrap(e: FocusEvent) {
    const from = e.relatedTarget;
    const dialog = target?.closest('[role="dialog"]');
    if (from instanceof Node && dialog?.contains(from)) (frame() ?? back)?.focus();
    else back?.focus();
  }
</script>

<Dialog title={t("Checkout")} size="lg" sheet scrimCloses={false} dataAttrs={{ "data-paywall": "", "data-checkout": product }} {onclose}>
  <div class="checkout">
    <aside class="summary" aria-label={t("Order summary")}>
      <button type="button" class="back" bind:this={back} onclick={onback}><Icon paths={BACK} size={16} />{t("All plans")}</button>
      <p class="product">{name}</p>
      {#if totals}
        <p class="price"><b>{fmt(totals.total, totals.currency, true)}</b><span>{per(totals.interval)}</span></p>
        <dl class="totals" data-totals>
          <div><dt>{t("Subtotal")}</dt><dd>{fmt(totals.subtotal, totals.currency)}</dd></div>
          {#if totals.discount > 0}<div><dt>{t("Discount")}</dt><dd>−{fmt(totals.discount, totals.currency)}</dd></div>{/if}
          <div><dt>{t("Tax")}</dt><dd>{fmt(totals.tax, totals.currency)}</dd></div>
          <div class="total"><dt>{t("Total today")}</dt><dd>{fmt(totals.total, totals.currency)}</dd></div>
        </dl>
      {:else}
        <p class="price" data-price-placeholder><span class="skeleton" aria-hidden="true"></span></p>
        <p class="fine">{t("Tax is worked out from your address.")}</p>
      {/if}
      <p class="fine">{note}</p>
    </aside>
    <div class="pay">
      {#if !loaded}
        {#if stalled}
          <div class="stalled">
            <p class="message" role="alert">{t("Couldn't load the checkout.")}</p>
            <Button onclick={onretry}>{t("Try again")}</Button>
          </div>
        {:else}
          <p class="loading" role="status">{t("Loading the secure checkout…")}</p>
        {/if}
      {/if}
      {#if declined > 0}
        <!-- The form's Pay button is far below on a phone: the answer comes to the eye, and again for the next card. -->
        {#key declined}<p class="message declined" role="alert" {@attach (note: HTMLElement) => note.scrollIntoView({ block: "center" })}>{t("The card was declined and nothing was charged. Try again or use another one.")}</p>{/key}
      {/if}
      <div class={FRAME_TARGET} bind:this={target} data-checkout-frame></div>
      <!-- A focus sentinel, not a control: Tab out of Paddle's frame lands on it and it hands focus on (see `wrap`). -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <span class="sentinel" tabindex={loaded ? 0 : -1} aria-hidden="true" onfocus={wrap}></span>
    </div>
  </div>
</Dialog>

<style>
  .checkout {
    display: grid;
    grid-template-columns: minmax(0, 14rem) minmax(312px, 1fr);
    gap: var(--space-6);
    align-items: start;
  }
  @media (max-width: 767px) {
    .checkout {
      grid-template-columns: minmax(0, 1fr);
      gap: var(--space-4);
    }
  }
  .summary {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  p {
    margin: 0;
    font-size: var(--text-13);
  }
  .back {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    align-self: flex-start;
    margin-left: calc(-1 * var(--space-2));
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-13);
    cursor: var(--cursor-hand);
  }
  .back:hover {
    background: var(--accent);
    color: var(--accent-foreground);
  }
  .back:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 0;
  }
  .product {
    font-weight: 600;
  }
  .price {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
    color: var(--muted-foreground);
  }
  .price b {
    color: var(--foreground);
    font-size: var(--text-18);
    font-variant-numeric: tabular-nums;
  }
  .totals {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: var(--space-3) 0;
    border-block: 1px solid var(--border);
    font-size: var(--text-13);
  }
  .totals div {
    display: flex;
    justify-content: space-between;
    gap: var(--space-3);
  }
  dt {
    color: var(--muted-foreground);
  }
  dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
  }
  .total dt,
  .total dd {
    color: var(--foreground);
    font-weight: 600;
  }
  .fine,
  .loading {
    color: var(--muted-foreground);
  }
  .message {
    color: var(--pop-red-ink);
  }
  .declined {
    padding-bottom: var(--space-3);
  }
  .stalled {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-3);
  }
  /* The price's place until Paddle's figures arrive. */
  .skeleton {
    display: block;
    width: 5rem;
    height: var(--text-18);
    border-radius: var(--radius-sm);
    background: var(--muted);
  }
  .sentinel {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    outline: none;
  }
  .pay {
    position: relative;
    min-width: 0;
  }

  /* Paddle's inline frame (deploy/AGENTS.md, "Paddle in the CSP"): Paddle.js v2 gives it `frameStyle` with
     `setAttribute("style", …)`, which the app's CSP (`style-src 'self' …`, no 'unsafe-inline') refuses; these rules give
     the same values (`FRAME_STYLE`) from the billing chunk's sheet. The height is Paddle's `height` attribute
     (`frameInitialHeight`, then the frame's size pings), never set here. The class name is Paddle.js's
     (`paddle-frame-inline`, read from https://cdn.paddle.com/paddle/v2/paddle.js on 2026-12-05): a Paddle.js update that
     renames it leaves the frame at the browser's default width; the sandbox checkout is the check. Its scrollbar rule
     is Paddle.js's own `<style>` element, refused by the CSP too. */
  :global(iframe.paddle-frame-inline) {
    display: block;
    width: 100%;
    min-width: 312px;
    border: none;
    background-color: transparent;
  }
  :global(iframe.paddle-frame-inline::-webkit-scrollbar) {
    display: none;
  }
</style>
