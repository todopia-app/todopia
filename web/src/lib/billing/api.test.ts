import { describe, expect, it, vi } from "vitest";
import { createBillingApi } from "./api";

// The billing client (billing spec §5.5): the server's shapes in, its error codes out; never throws.

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function api(res: Response | Error) {
  const doFetch = vi.fn(async () => (res instanceof Error ? Promise.reject(res) : res));
  return { client: createBillingApi({ fetch: doFetch as unknown as typeof fetch }), doFetch };
}

const OFFER = { lifetime: { open: true, price: 59, next: 69, left: 470, founders: 30 }, pass: { usd: 29 }, pro: { monthly: 5.99, yearly: 48 }, currency: "USD" };

describe("createBillingApi", () => {
  it("offer() reads the ladder and Pro's prices", async () => {
    const { client, doFetch } = api(json(200, OFFER));
    expect(await client.offer()).toEqual({ ok: true, value: OFFER });
    expect(doFetch.mock.calls[0]).toEqual(["/api/billing/offer", expect.objectContaining({ method: "GET" })]);
  });

  it("offer() of a closed ladder: next null", async () => {
    const closed = { ...OFFER, lifetime: { open: false, price: 149, next: null, left: 0, founders: 500 } };
    expect(await api(json(200, closed)).client.offer()).toEqual({ ok: true, value: closed });
  });

  it("a malformed offer is a server failure", async () => {
    expect(await api(json(200, { lifetime: {} })).client.offer()).toEqual({ ok: false, error: "server" });
    // The year pass's price is part of the offer (ADR 0088): one without it is malformed.
    const { pass: _pass, ...noPass } = OFFER;
    expect(await api(json(200, noPass)).client.offer()).toEqual({ ok: false, error: "server" });
  });

  it("checkout(product) POSTs the product and returns the transaction, the token, the environment and the e-mail", async () => {
    const { client, doFetch } = api(json(200, { transaction_id: "txn_1", client_token: "test_tok", environment: "sandbox", email: "a@b.test" }));
    expect(await client.checkout("lifetime")).toEqual({ ok: true, value: { transactionId: "txn_1", clientToken: "test_tok", environment: "sandbox", email: "a@b.test" } });
    const [url, init] = doFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/billing/checkout");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ product: "lifetime" });
  });

  it("checkout of the year pass sends its product id", async () => {
    const { client, doFetch } = api(json(200, { transaction_id: "txn_2", client_token: "test_tok", environment: "sandbox", email: "a@b.test" }));
    await client.checkout("year-pass");
    expect(JSON.parse((doFetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ product: "year-pass" });
  });

  it("maps the server's codes", async () => {
    for (const code of ["has_lifetime", "has_subscription", "lifetime_closed", "no_customer", "no_subscription", "same_plan", "contact_support", "payment_failed", "not_scheduled", "plan_retired", "pass_ahead", "has_pass", "bad_product", "forbidden_origin", "rate_limited"]) {
      const status = code === "bad_product" ? 400 : code === "forbidden_origin" ? 403 : code === "rate_limited" ? 429 : 409;
      expect(await api(json(status, { error: code })).client.checkout("year-pass")).toEqual({ ok: false, error: code });
    }
    expect(await api(json(404, { error: "not_found" })).client.offer()).toEqual({ ok: false, error: "unavailable" });
    expect(await api(json(401, { error: "unauthenticated" })).client.portal()).toEqual({ ok: false, error: "unauthenticated" });
    expect(await api(json(500, { error: "checkout_failed" })).client.checkout("lifetime")).toEqual({ ok: false, error: "server" });
    expect(await api(new TypeError("Failed to fetch")).client.offer()).toEqual({ ok: false, error: "network" });
  });

  it("portal() returns an https URL only", async () => {
    expect(await api(json(200, { url: "https://customer-portal.paddle.com/x" })).client.portal()).toEqual({ ok: true, value: "https://customer-portal.paddle.com/x" });
    expect(await api(json(200, { url: "javascript:alert(1)" })).client.portal()).toEqual({ ok: false, error: "server" });
  });

  it("switchPlan(product) answers 204", async () => {
    const { client, doFetch } = api(new Response(null, { status: 204 }));
    expect(await client.switchPlan("pro-yearly")).toEqual({ ok: true, value: undefined });
    expect(JSON.parse((doFetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ product: "pro-yearly" });
  });

  it("cancel() and resume() POST to their routes and answer 204; a resume of a renewing subscription is not_scheduled", async () => {
    for (const [name, path] of [["cancel", "/api/billing/cancel"], ["resume", "/api/billing/resume"]] as const) {
      const { client, doFetch } = api(new Response(null, { status: 204 }));
      expect(await client[name]()).toEqual({ ok: true, value: undefined });
      const [url, init] = doFetch.mock.calls[0] as unknown as [string, RequestInit];
      expect([url, init.method]).toEqual([path, "POST"]);
    }
    expect(await api(json(409, { error: "not_scheduled" })).client.resume()).toEqual({ ok: false, error: "not_scheduled" });
    expect(await api(json(409, { error: "no_subscription" })).client.cancel()).toEqual({ ok: false, error: "no_subscription" });
  });
});
