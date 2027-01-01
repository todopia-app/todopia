import { createHmac, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { freePort } from "../test/server-harness";

// The fake Dodo Payments of Chill Planner's till (ADR 0113): the API the Go server calls (`TP_DODO_API_BASE`) and its
// signed webhooks (Standard Webhooks: HMAC-SHA256 of `id.timestamp.body`). Every key and id here is an obviously fake test value.

const KEY = "aaaaaaaaa";
export const FAKE_DODO_ENV = {
  TP_DODO_API_KEY: "dodo_test_fake",
  TP_DODO_WEBHOOK_SECRET: `whsec_${Buffer.from(KEY).toString("base64")}`,
  TP_DODO_PRODUCT_CHILL: "pdt_fake_chill",
  TP_DODO_PRODUCT_YEAR: "pdt_fake_year",
  TP_DODO_PRODUCT_FULL: "pdt_fake_full",
} as const;

export interface FakeCheckout {
  product_cart: { product_id: string; quantity: number; amount?: number }[];
  customer?: { email: string };
  metadata: { checkout_id: string };
}

export interface FakeDodo {
  origin: string;
  checkouts: FakeCheckout[];
  stop(): Promise<void>;
}

/** What each product costs: the server compares it with its own prices when it starts. */
const PRICES: Record<string, object> = {
  pdt_fake_chill: { price: 999 },
  pdt_fake_year: { price: 2900 },
  pdt_fake_full: { price: 1000, pay_what_you_want: true },
};

export async function startFakeDodo(): Promise<FakeDodo> {
  const port = await freePort();
  const checkouts: FakeCheckout[] = [];
  const server = createServer((req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => {
      const product = PRICES[(req.url ?? "").replace("/products/", "")];
      if (product) return send(200, { brand_id: "brnd_fake", price: { type: "one_time_price", currency: "USD", tax_inclusive: true, discount: 0, ...product } });
      if (req.method !== "POST" || req.url !== "/checkouts") return send(404, {});
      checkouts.push(JSON.parse(body) as FakeCheckout);
      // Their script takes a session id of 25 characters alone.
      const id = `cks_${String(checkouts.length).padStart(21, "0")}`;
      send(200, { session_id: id, checkout_url: `https://test.checkout.dodopayments.com/session/${id}` });
    });
  });
  await new Promise<void>((ok) => server.listen(port, "127.0.0.1", ok));
  return { origin: `http://127.0.0.1:${port}`, checkouts, stop: () => new Promise((ok) => server.close(() => ok())) };
}

/** Dodo's word that a checkout is paid, in full and by `email`; returns the server's status. */
export async function dodoPaid(origin: string, checkout: FakeCheckout, amount: number, email: string): Promise<number> {
  const id = `evt_${randomUUID()}`;
  const at = Math.floor(Date.now() / 1000);
  const body = JSON.stringify({
    type: "payment.succeeded",
    timestamp: new Date().toISOString(),
    data: { payment_id: `pay_${checkout.metadata.checkout_id}`, status: "succeeded", total_amount: amount, currency: "USD", created_at: new Date().toISOString(), metadata: checkout.metadata, product_cart: checkout.product_cart, customer: { customer_id: "cus_fake", email } },
  });
  const signature = createHmac("sha256", KEY).update(`${id}.${at}.${body}`).digest("base64");
  const res = await fetch(`${origin}/api/billing/dodo/webhook`, { method: "POST", body, headers: { "webhook-id": id, "webhook-timestamp": String(at), "webhook-signature": `v1,${signature}` } });
  return res.status;
}
