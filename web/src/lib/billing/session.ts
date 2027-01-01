/** What a checkout needs to open, from `POST /api/billing/checkout` and `/buy`: the site decides the till (ADR 0113). */
export type CheckoutSession = PaddleSession | DodoSession;

/** What Paddle.js needs to open the transaction's checkout. */
export interface PaddleSession {
  till: "paddle";
  transactionId: string;
  clientToken: string;
  environment: "sandbox" | "production";
  /** The account's address: Paddle.js prefills it (the transaction carries none). */
  email: string;
}

/** The address of Dodo's checkout session, which its script shows in our page; the address of the buyer is in the session. */
export interface DodoSession {
  till: "dodo";
  url: string;
  mode: "test" | "live";
}

/** Only Dodo's own pages are ever shown or gone to. */
export const isDodo = (url: unknown): url is string => typeof url === "string" && /^https:\/\/([a-z0-9-]+\.)*dodopayments\.com\//.test(url);

export function parseSession(v: unknown): CheckoutSession | undefined {
  const r = v as { provider?: unknown; checkout_url?: unknown; transaction_id?: unknown; client_token?: unknown; environment?: unknown; email?: unknown } | null;
  if (r?.provider === "dodo") return isDodo(r.checkout_url) ? { till: "dodo", url: r.checkout_url, mode: r.environment === "live" ? "live" : "test" } : undefined;
  if (typeof r?.transaction_id !== "string" || typeof r.client_token !== "string") return undefined;
  return {
    till: "paddle",
    transactionId: r.transaction_id,
    clientToken: r.client_token,
    environment: r.environment === "production" ? "production" : "sandbox",
    email: typeof r.email === "string" ? r.email : "",
  };
}
