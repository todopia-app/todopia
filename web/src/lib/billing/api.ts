// The client of the server's billing endpoints (`api/billingapi`, billing spec §5.5): the offer, a checkout's
// transaction, the customer portal, the monthly ↔ yearly switch, and a subscription's cancel at its period's end and
// its resume (billing UI polish). Never throws: every failure is a `BillingResult`
// with the server's code (`{"error": code}`) or `network`. Same origin, cookies only; the session POSTs carry the
// page's Origin, which the server checks.

/** What a checkout buys (the server's `product`): Lifetime or the one-time year pass (pay once, ADR 0088). */
export type Product = "lifetime" | "year-pass";

export const PRODUCTS: readonly Product[] = ["lifetime", "year-pass"];

/** A Pro subscription's plan: no longer sold, only switched between while one still renews. */
export type SubscriptionPlan = "pro-yearly" | "pro-monthly";

/** The server's 409 / 400 / 403 / 429 codes, `unavailable` (404: billing off), `server` (5xx) and `network`. */
export type BillingError =
  | "has_lifetime"
  | "has_subscription"
  | "lifetime_closed"
  | "no_customer"
  | "no_subscription"
  | "same_plan"
  | "contact_support"
  | "payment_failed"
  | "not_scheduled"
  | "plan_retired"
  | "pass_ahead"
  | "has_pass"
  | "bad_product"
  | "forbidden_origin"
  | "rate_limited"
  | "unauthenticated"
  | "unavailable"
  | "server"
  | "network";

export type BillingResult<T> = { ok: true; value: T } | { ok: false; error: BillingError };

/** `GET /api/billing/offer`: the Founding Lifetime ladder as the server counts it, the year pass's price and Pro's (the
 * subscriptions still renewing), USD. */
export interface Offer {
  lifetime: { open: boolean; price: number; next: number | null; left: number; founders: number };
  pass: { usd: number };
  pro: { monthly: number; yearly: number };
  currency: string;
}

/** `POST /api/billing/checkout`: what Paddle.js needs to open the transaction's checkout. */
export interface CheckoutSession {
  transactionId: string;
  clientToken: string;
  environment: "sandbox" | "production";
  /** The account's address: Paddle.js prefills it (the transaction carries none). */
  email: string;
}

export interface BillingApi {
  offer(): Promise<BillingResult<Offer>>;
  checkout(product: Product): Promise<BillingResult<CheckoutSession>>;
  /** The Paddle customer portal's URL (cancel, payment method, invoices). */
  portal(): Promise<BillingResult<string>>;
  switchPlan(product: SubscriptionPlan): Promise<BillingResult<void>>;
  /** Schedules the running subscription's cancel at its period's end; its webhook brings `renews` false. */
  cancel(): Promise<BillingResult<void>>;
  /** Removes the scheduled cancel; its webhook brings `renews` true. */
  resume(): Promise<BillingResult<void>>;
}

const CODES: ReadonlySet<string> = new Set([
  "has_lifetime",
  "has_subscription",
  "lifetime_closed",
  "no_customer",
  "no_subscription",
  "same_plan",
  "contact_support",
  "payment_failed",
  "not_scheduled",
  "plan_retired",
  "pass_ahead",
  "has_pass",
  "bad_product",
  "forbidden_origin",
  "rate_limited",
]);

const fail = <T>(error: BillingError): BillingResult<T> => ({ ok: false, error });

async function failure<T>(res: Response): Promise<BillingResult<T>> {
  if (res.status === 401) return fail("unauthenticated");
  if (res.status === 404) return fail("unavailable");
  if (res.status >= 500) return fail("server");
  try {
    const code = ((await res.json()) as { error?: unknown }).error;
    if (typeof code === "string" && CODES.has(code)) return fail(code as BillingError);
  } catch {
    // not the server's error shape: the status decides
  }
  return fail(res.status === 429 ? "rate_limited" : "server");
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function parseOffer(v: unknown): Offer | undefined {
  const o = v as Partial<Offer> | null;
  const l = o?.lifetime;
  const p = o?.pro;
  const y = o?.pass;
  if (!l || !p || !y || !isNum(y.usd) || typeof l.open !== "boolean" || !isNum(l.price) || !isNum(l.left) || !isNum(l.founders)) return undefined;
  if (l.next !== null && !isNum(l.next)) return undefined;
  if (!isNum(p.monthly) || !isNum(p.yearly) || typeof o.currency !== "string") return undefined;
  return { lifetime: { open: l.open, price: l.price, next: l.next, left: l.left, founders: l.founders }, pass: { usd: y.usd }, pro: { monthly: p.monthly, yearly: p.yearly }, currency: o.currency };
}

export function createBillingApi(o: { baseUrl?: string; fetch?: typeof fetch } = {}): BillingApi {
  const base = (o.baseUrl ?? "").replace(/\/+$/, "");
  const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));

  async function call<T>(method: "GET" | "POST", path: string, body: unknown, parse: (v: unknown) => T | undefined): Promise<BillingResult<T>> {
    let res: Response;
    try {
      res = await doFetch(`${base}/api/billing/${path}`, {
        method,
        credentials: "same-origin",
        headers: body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      return fail("network");
    }
    if (!res.ok) return failure(res);
    if (res.status === 204) return { ok: true, value: parse(undefined) as T };
    try {
      const value = parse(await res.json());
      return value === undefined ? fail("server") : { ok: true, value };
    } catch {
      return fail("server");
    }
  }

  return {
    offer: () => call("GET", "offer", undefined, parseOffer),
    checkout: (product) =>
      call("POST", "checkout", { product }, (v) => {
        const r = v as { transaction_id?: unknown; client_token?: unknown; environment?: unknown; email?: unknown } | null;
        if (typeof r?.transaction_id !== "string" || typeof r.client_token !== "string") return undefined;
        return {
          transactionId: r.transaction_id,
          clientToken: r.client_token,
          environment: r.environment === "production" ? "production" : "sandbox",
          email: typeof r.email === "string" ? r.email : "",
        };
      }),
    portal: () =>
      call("POST", "portal", {}, (v) => {
        const url = (v as { url?: unknown } | null)?.url;
        return typeof url === "string" && url.startsWith("https://") ? url : undefined;
      }),
    switchPlan: (product) => call<void>("POST", "switch", { product }, () => undefined as void),
    cancel: () => call<void>("POST", "cancel", {}, () => undefined as void),
    resume: () => call<void>("POST", "resume", {}, () => undefined as void),
  };
}
