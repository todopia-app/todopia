// Dodo's checkout in our page (ADR 0113): the till of Chill Planner's site. Their script (`dodopayments-checkout`) is in
// our own build, fetched when a checkout opens; the form itself is a frame of theirs. Its events are told in the words of
// Paddle's (`paddle.ts` `CheckoutEvent`), so the paywall and `buyFirst` are the same for both tills.
import { FRAME_TARGET, type CheckoutEvent, type CheckoutTotals } from "./paddle";
import type { DodoSession } from "./session";

/** The part of their script we use. */
export interface Dodo {
  Initialize(o: { mode: "test" | "live"; displayType: "inline"; onEvent: (e: { event_type: string; data?: Record<string, unknown> }) => void }): void;
  Checkout: { open(o: { checkoutUrl: string; elementId: string; options: Record<string, unknown> }): void; close(): void };
}

export const loadDodo = async (): Promise<Dodo> => (await import("dodopayments-checkout")).DodoPayments as unknown as Dodo;

/** What happened, and what it costs when that is what the event says; `go` is the bank's page, which the form asks us to open. */
export type Heard = { event: CheckoutEvent; totals?: CheckoutTotals } | { go: string };

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** Their event in our words; undefined for one that changes nothing here. */
export function readDodo(e: { event_type: string; data?: Record<string, unknown> }): Heard | undefined {
  // Some events come wrapped in `data.message`, others (Apple Pay's outcome) bare.
  const inner = e.data?.message;
  const d = (typeof inner === "object" && inner !== null ? inner : (e.data ?? {})) as Record<string, unknown>;
  switch (e.event_type) {
    case "checkout.form_ready":
      return { event: "checkout.loaded" };
    case "checkout.breakdown": {
      // Cents, the tax inside the price.
      const total = num(d.finalTotal) ?? num(d.total);
      const currency = d.finalTotalCurrency ?? d.currency;
      if (total === undefined || typeof currency !== "string") return undefined;
      const tax = num(d.tax) ?? 0;
      return { event: "checkout.updated", totals: { currency, subtotal: (total - tax) / 100, discount: (num(d.discount) ?? 0) / 100, tax: tax / 100, total: total / 100, product: "", interval: null } };
    }
    case "checkout.status":
      // After a refused card the form takes another, but says nothing (seen in test mode, 2027-01-01): we do.
      if (d.status === "succeeded" || d.status === "processing") return { event: "checkout.completed" };
      return d.status === "failed" || d.status === "requires_payment_method" ? { event: "checkout.declined" } : undefined;
    case "checkout.redirect_requested":
      return typeof d.redirect_to === "string" && d.redirect_to.startsWith("https://") ? { go: d.redirect_to } : undefined;
    case "checkout.link_expired":
      return { event: "checkout.error" };
    default:
      // `checkout.error` too: often only a wallet's button failed and the card's form is on its way; whoever waits for
      // `checkout.loaded` offers a retry when it does not come.
      return undefined;
  }
}

/**
 * Opens the session in the element with the class `FRAME_TARGET`, as `openCheckout` does at Paddle; returns what closes it.
 * `go` leaves for the bank's page (3-D Secure), which comes back to the session's return address.
 */
export function openDodo(dodo: Dodo, session: DodoSession, onEvent: (e: CheckoutEvent, totals?: CheckoutTotals) => void, go: (url: string) => void = (url) => location.assign(url)): () => void {
  const target = document.querySelector<HTMLElement>(`.${FRAME_TARGET}`);
  if (!target) throw new Error("dodo: no element for the form");
  // Their form goes dark with the element it stands in, its words staying the page's dark blue: it is on light paper for
  // everybody, in a dark theme of the app too.
  Object.assign(target.style, { colorScheme: "light", background: "#fffdfa", borderRadius: "14px" });
  target.id ||= FRAME_TARGET; // their script finds it by an id
  let open = true;
  dodo.Checkout.close(); // one that a closed window left behind
  dodo.Initialize({
    mode: session.mode,
    displayType: "inline",
    onEvent: (e) => {
      const heard = open ? readDodo(e) : undefined;
      if (!heard) return;
      if ("go" in heard) go(heard.go);
      else onEvent(heard.event, heard.totals);
    },
  });
  // We leave the page ourselves: a refused card sends nobody away.
  dodo.Checkout.open({ checkoutUrl: session.url, elementId: target.id, options: { manualRedirect: true, showTimer: false, showSecurityBadge: false, compactFooter: true } });
  return () => {
    if (!open) return;
    open = false;
    dodo.Checkout.close();
  };
}
