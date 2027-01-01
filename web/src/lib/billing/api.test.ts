import { describe, expect, it, vi } from "vitest";
import { createBillingApi } from "./api";

// The billing client (billing spec §5.5): the server's shapes in, its error codes out; never throws.

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function api(res: Response | Error) {
  const doFetch = vi.fn(async () => (res instanceof Error ? Promise.reject(res) : res));
  return { client: createBillingApi({ fetch: doFetch as unknown as typeof fetch }), doFetch };
}

const OFFER = { lifetime: { open: true, price: 59, next: 69, left: 470, founders: 30 }, pass: { usd: 29 }, currency: "USD" };

describe("createBillingApi", () => {
  it("offer() reads the ladder and the year pass's price", async () => {
    const { client, doFetch } = api(json(200, OFFER));
    expect(await client.offer()).toEqual({ ok: true, value: OFFER });
    expect(doFetch.mock.calls[0]).toEqual(["/api/billing/offer", expect.objectContaining({ method: "GET" })]);
  });

  it("offer() leaves out what the server says of the old subscriptions", async () => {
    expect(await api(json(200, { ...OFFER, pro: { monthly: 5.99, yearly: 48 } })).client.offer()).toEqual({ ok: true, value: OFFER });
  });

  it("offer() of a closed ladder: next null", async () => {
    const closed = { ...OFFER, lifetime: { open: false, price: 149, next: null, left: 0, founders: 500 } };
    expect(await api(json(200, closed)).client.offer()).toEqual({ ok: true, value: closed });
  });

  it("offer() has Chill's price where it is sold, and upgrade() the difference in dollars (ADR 0110)", async () => {
    expect(await api(json(200, { ...OFFER, chill: { usd: 9.99 } })).client.offer()).toEqual({ ok: true, value: { ...OFFER, chill: { usd: 9.99 } } });
    const up = api(json(200, { open: true, amount_minor: 3901, currency: "USD" }));
    expect(await up.client.upgrade()).toEqual({ ok: true, value: { open: true, amount: 39.01 } });
    expect(up.doFetch.mock.calls[0]).toEqual(["/api/billing/upgrade", expect.objectContaining({ method: "GET" })]);
    expect(await api(json(409, { error: "no_chill" })).client.upgrade()).toEqual({ ok: false, error: "no_chill" });
    expect(await api(json(200, { open: true, amount_minor: 3901, currency: "EUR" })).client.upgrade()).toEqual({ ok: false, error: "server" });
  });

  it("a malformed offer is a server failure", async () => {
    expect(await api(json(200, { lifetime: {} })).client.offer()).toEqual({ ok: false, error: "server" });
    // The year pass's price is part of the offer (ADR 0088): one without it is malformed.
    const { pass: _pass, ...noPass } = OFFER;
    expect(await api(json(200, noPass)).client.offer()).toEqual({ ok: false, error: "server" });
  });

  it("checkout(product) POSTs the product and returns the transaction, the token, the environment and the e-mail", async () => {
    const { client, doFetch } = api(json(200, { transaction_id: "txn_1", client_token: "test_tok", environment: "sandbox", email: "a@b.test" }));
    expect(await client.checkout("lifetime")).toEqual({ ok: true, value: { till: "paddle", transactionId: "txn_1", clientToken: "test_tok", environment: "sandbox", email: "a@b.test" } });
    const [url, init] = doFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/billing/checkout");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ product: "lifetime", language: "en" });
  });

  it("the receipts: who has them, and the account's own page there; nothing but https is opened (ADR 0113)", async () => {
    expect(await api(json(200, { tills: ["dodo", "paddle", "other"] })).client.receipts()).toEqual({ ok: true, value: ["dodo", "paddle"] });
    const { client, doFetch } = api(json(200, { url: "https://customer.example/s" }));
    expect(await client.portal("dodo")).toEqual({ ok: true, value: "https://customer.example/s" });
    expect(JSON.parse((doFetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ till: "dodo" });
    expect(await api(json(200, { url: "javascript:1" })).client.portal("dodo")).toEqual({ ok: false, error: "server" });
    expect(await api(json(409, { error: "no_customer" })).client.portal("paddle")).toEqual({ ok: false, error: "no_customer" });
  });

  it("checkout of the year pass sends its product id", async () => {
    const { client, doFetch } = api(json(200, { transaction_id: "txn_2", client_token: "test_tok", environment: "sandbox", email: "a@b.test" }));
    await client.checkout("year-pass");
    expect(JSON.parse((doFetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ product: "year-pass", language: "en" });
  });

  it("maps the server's codes", async () => {
    for (const code of ["has_lifetime", "has_subscription", "lifetime_closed", "contact_support", "plan_retired", "pass_ahead", "bad_product", "forbidden_origin", "rate_limited"]) {
      const status = code === "bad_product" ? 400 : code === "forbidden_origin" ? 403 : code === "rate_limited" ? 429 : 409;
      expect(await api(json(status, { error: code })).client.checkout("year-pass")).toEqual({ ok: false, error: code });
    }
    expect(await api(json(404, { error: "not_found" })).client.offer()).toEqual({ ok: false, error: "unavailable" });
    expect(await api(json(401, { error: "unauthenticated" })).client.checkout("lifetime")).toEqual({ ok: false, error: "unauthenticated" });
    expect(await api(json(500, { error: "checkout_failed" })).client.checkout("lifetime")).toEqual({ ok: false, error: "server" });
    expect(await api(new TypeError("Failed to fetch")).client.offer()).toEqual({ ok: false, error: "network" });
  });
});
