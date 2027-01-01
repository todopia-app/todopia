// Buying before there is an account (ADR 0111, spec 2027-01-01-two-levels-two-sites §3), for the landing of a site that
// sells so and its sign-in screen: what became of a purchase (the checkout itself is `buy-first.ts`). The server ties the purchase to this browser by a cookie no script sees; here are only
// the two calls about it. Nothing of it signs anybody in: the address is proved by a code.
/** How far this browser's purchase is; `email` is masked, "" when unknown. */
export interface FirstPurchase {
  /** `open`: not paid, or the payment is not known yet; `waiting`: paid, no account has it; `taken`: an account has it. */
  state: "none" | "open" | "waiting" | "taken";
  email: string;
}

const STATES = new Set(["none", "open", "waiting", "taken"]);

/** The purchase of this browser; undefined when the server could not be asked. */
export async function firstPurchase(doFetch: typeof fetch = (...a) => globalThis.fetch(...a)): Promise<FirstPurchase | undefined> {
  try {
    const res = await doFetch("/api/billing/purchase", { credentials: "same-origin", headers: { Accept: "application/json" } });
    if (!res.ok) return undefined;
    const v = (await res.json()) as Partial<FirstPurchase>;
    return typeof v.state === "string" && STATES.has(v.state) ? { state: v.state, email: typeof v.email === "string" ? v.email : "" } : undefined;
  } catch {
    return undefined;
  }
}

/** Gives the signed-in account what this browser paid for, under whatever address; false when the server could not be asked: it waits, and may be claimed again. */
export async function claimPurchase(doFetch: typeof fetch = (...a) => globalThis.fetch(...a)): Promise<boolean> {
  try {
    return (await doFetch("/api/billing/purchase/claim", { method: "POST", credentials: "same-origin" })).ok;
  } catch {
    return false;
  }
}
