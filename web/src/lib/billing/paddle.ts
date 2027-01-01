// Paddle.js v2 (billing spec §5.5): loaded once, lazily, when a checkout opens — never with the app. The script comes
// from Paddle's CDN (Paddle: "Always load Paddle.js directly from https://cdn.paddle.com/"; the CSP of /app allows it,
// deploy/Caddyfile); `VITE_PADDLE_JS_URL` overrides the URL for a build that needs another (ruling R3). Paddle.js keeps
// one `Initialize` per page, so its event callback is ours once and forwards to the open checkout's listener.

const DEFAULT_URL = "https://cdn.paddle.com/paddle/v2/paddle.js";
export const PADDLE_JS_URL: string = (import.meta.env.VITE_PADDLE_JS_URL as string | undefined) || DEFAULT_URL;

/**
 * The events a checkout reports (Paddle.js `eventCallback`); only these change the paywall. `checkout.declined` is the other
 * till's alone (`dodo.ts`): its form does not say that the card was refused, Paddle's does.
 */
export type CheckoutEvent = "checkout.loaded" | "checkout.updated" | "checkout.completed" | "checkout.closed" | "checkout.error" | "checkout.declined";

/**
 * The order summary of a checkout event's data (https://developer.paddle.com/paddlejs/general/checkout-loaded: numbers in
 * major units, `currency_code`, `totals`, `items[].product.name`, `items[].billing_cycle`): what our summary shows
 * beside Paddle's form.
 */
export interface CheckoutTotals {
  currency: string;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  /** The first item's product name, "" when the data has none. */
  product: string;
  /** The first item's billing interval: "month", "year", or null for a one-time price. */
  interval: string | null;
}

/** Inline checkout's container: Paddle.js finds it by this class name (`frameTarget`, the first element with it). */
export const FRAME_TARGET = "tp-paddle-checkout";

/**
 * The inline frame's declarations, also in the checkout view's sheet (`iframe.paddle-frame-inline`): under the app's CSP
 * Paddle.js's `setAttribute("style", frameStyle)` is refused and the sheet applies; on a page without the CSP (Vite's dev
 * server) this string applies, and without one Paddle.js would give the inline frame its full-screen overlay style.
 * Its height is Paddle's `height` attribute (`frameInitialHeight`, then the frame's size pings).
 */
export const FRAME_STYLE = "width: 100%; min-width: 312px; background-color: transparent; border: none;";

/** The part of Paddle.js's global we use. */
export interface Paddle {
  Environment: { set(env: "sandbox" | "production"): void };
  Initialize(o: { token: string; eventCallback?: (e: { name?: string; data?: unknown }) => void }): void;
  Checkout: {
    open(o: {
      transactionId: string;
      customer?: { email: string };
      settings?: {
        displayMode?: "inline";
        frameTarget?: string;
        frameInitialHeight?: number;
        frameStyle?: string;
        variant?: "one-page";
        theme?: "light" | "dark";
        locale?: string;
        allowLogout?: boolean;
      };
    }): void;
    close(): void;
  };
}

type Win = Window & { Paddle?: Paddle };

let loading: Promise<Paddle> | undefined;
let initialized: string | undefined;
let listener: ((e: CheckoutEvent, totals?: CheckoutTotals) => void) | undefined;

const EVENTS: ReadonlySet<string> = new Set<CheckoutEvent>(["checkout.loaded", "checkout.updated", "checkout.completed", "checkout.closed", "checkout.error"]);

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** The summary of an event's data, or undefined when it has no totals (a close, an error, an unexpected shape). */
export function totalsOf(data: unknown): CheckoutTotals | undefined {
  const d = data as { currency_code?: unknown; totals?: Record<string, unknown>; items?: unknown } | null | undefined;
  const t = d?.totals;
  const total = num(t?.total);
  if (!t || total === undefined || typeof d.currency_code !== "string") return undefined;
  const item = (Array.isArray(d.items) ? d.items[0] : undefined) as { product?: { name?: unknown }; billing_cycle?: { interval?: unknown } | null } | undefined;
  const name = item?.product?.name;
  const interval = item?.billing_cycle?.interval;
  return {
    currency: d.currency_code,
    subtotal: num(t.subtotal) ?? total,
    discount: num(t.discount) ?? 0,
    tax: num(t.tax) ?? 0,
    total,
    product: typeof name === "string" ? name : "",
    interval: typeof interval === "string" ? interval : null,
  };
}

/** Injects the script once; a failed load is forgotten, so the next checkout tries again. */
function inject(doc: Document, url: string): Promise<Paddle> {
  return new Promise<Paddle>((resolve, reject) => {
    const s = doc.createElement("script");
    s.src = url;
    s.async = true;
    s.onload = () => {
      const p = (doc.defaultView as Win | null)?.Paddle;
      if (p) resolve(p);
      else reject(new Error("paddle: the script loaded without window.Paddle"));
    };
    s.onerror = () => {
      s.remove();
      reject(new Error("paddle: the script did not load"));
    };
    doc.head.append(s);
  });
}

/** Paddle.js, loaded and initialised for `token` in `env`. */
export async function loadPaddle(token: string, env: "sandbox" | "production", doc: Document = document): Promise<Paddle> {
  const existing = (doc.defaultView as Win | null)?.Paddle;
  loading ??= existing
    ? Promise.resolve(existing)
    : inject(doc, PADDLE_JS_URL).catch((e: unknown) => {
        loading = undefined;
        throw e;
      });
  const paddle = await loading;
  if (initialized !== token) {
    paddle.Environment.set(env);
    paddle.Initialize({
      token,
      eventCallback: (e) => {
        if (e?.name && EVENTS.has(e.name)) listener?.(e.name as CheckoutEvent, totalsOf(e.data));
      },
    });
    initialized = token;
  }
  return paddle;
}

/**
 * Opens Paddle's inline checkout of the server's transaction in the element with the class `FRAME_TARGET` (it must be in
 * the page), the account's address prefilled and fixed, on one page, in the app's light or dark and the page's
 * language (https://developer.paddle.com/paddlejs/methods/paddle-checkout-open); `onEvent` gets its events, with the
 * order summary when the data has one, until the next checkout replaces it.
 */
export function openCheckout(
  paddle: Paddle,
  transactionId: string,
  email: string,
  onEvent: (e: CheckoutEvent, totals?: CheckoutTotals) => void,
  o: { dark?: boolean; locale?: string } = {},
): void {
  listener = onEvent;
  paddle.Checkout.open({
    transactionId,
    ...(email ? { customer: { email } } : {}),
    settings: {
      displayMode: "inline",
      frameTarget: FRAME_TARGET,
      frameInitialHeight: 450,
      frameStyle: FRAME_STYLE,
      variant: "one-page",
      theme: o.dark ? "dark" : "light",
      locale: o.locale || "en",
      allowLogout: false,
    },
  });
}

/** Closes the open checkout: Paddle.js removes its frame. */
export function closeCheckout(paddle: Paddle): void {
  paddle.Checkout.close();
}

/** Forgets the loaded script and the listener (tests). */
export function resetPaddleForTest(): void {
  loading = undefined;
  initialized = undefined;
  listener = undefined;
}
