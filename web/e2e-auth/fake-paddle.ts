import { createHmac, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { BrowserContext } from "@playwright/test";
import { freePort } from "../test/server-harness";

// The fake Paddle of the billing spec (billing plan Task 11, ruling R3), three parts and no network:
// - the API the Go server calls (`TP_PADDLE_API_BASE`): customers by e-mail (GET /customers?email=, POST /customers,
//   PATCH /customers/{id}); POST /transactions records the checkout's body (its custom_data names the user and the
//   product, its price the Lifetime ladder's) and answers a transaction id; POST /customers/{id}/portal-sessions answers
//   a portal URL; anything else is 404;
// - Paddle.js, routed in the browser context at the URL the app loads (`PADDLE_JS`): a stub that records
//   `Checkout.open`, draws its inline frame in the app's frame target and fires the checkout's events on demand
//   (`window.__paddle`);
// - webhooks: `paddleWebhook` POSTs an event to the server, signed as Paddle signs (`Paddle-Signature: ts=…;h1=…`, the
//   HMAC-SHA256 of `ts:body` with the notification secret).
// Every key and token here is an obviously fake test value.

export const FAKE_PADDLE = {
  apiKey: "fake-paddle-api-key",
  webhookSecret: "fake-paddle-webhook-secret",
  clientToken: "test_fake_paddle_client_token",
  priceMonthly: "pri_fake_monthly",
  priceYearly: "pri_fake_yearly",
  priceYearPass: "pri_fake_year_pass",
  lifetimeProduct: "pro_fake_lifetime",
  priceChill: "pri_fake_chill",
} as const;

/** The URL the production build loads Paddle.js from (`lib/billing/paddle.ts`). */
export const PADDLE_JS = "https://cdn.paddle.com/paddle/v2/paddle.js";

/** One recorded POST /transactions. */
export interface FakeTransaction {
  id: string;
  body: {
    items: { quantity: number; price_id?: string; price?: { product_id: string; unit_price: { amount: string; currency_code: string } } }[];
    customer_id?: string;
    custom_data?: Record<string, string>;
  };
}

export interface FakePaddle {
  origin: string;
  transactions: FakeTransaction[];
  stop(): Promise<void>;
}

const read = (req: IncomingMessage) =>
  new Promise<string>((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (c: string) => (body += c));
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });

const send = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};

export async function startFakePaddle(): Promise<FakePaddle> {
  const port = await freePort();
  const transactions: FakeTransaction[] = [];
  const customers = new Map<string, string>(); // e-mail → id
  const server: Server = createServer((req, res) => {
    void (async () => {
      if (req.headers.authorization !== `Bearer ${FAKE_PADDLE.apiKey}`) return send(res, 403, { error: { code: "forbidden" } });
      const url = new URL(req.url ?? "/", "http://fake.test");
      const path = url.pathname;
      if (req.method === "GET" && path === "/customers") {
        const email = url.searchParams.get("email") ?? "";
        const id = customers.get(email.toLowerCase());
        return send(res, 200, { data: id ? [{ id, email, status: "active" }] : [] });
      }
      if (req.method === "POST" && path === "/customers") {
        const { email } = JSON.parse(await read(req)) as { email: string };
        const id = `ctm_fake_${customers.size + 1}`;
        customers.set(email.toLowerCase(), id);
        return send(res, 201, { data: { id, email, status: "active" } });
      }
      if (req.method === "PATCH" && /^\/customers\/[^/]+$/.test(path)) {
        await read(req);
        return send(res, 200, { data: { id: path.split("/")[2], status: "active" } });
      }
      if (req.method === "POST" && path === "/transactions") {
        const id = `txn_fake_${transactions.length + 1}`;
        transactions.push({ id, body: JSON.parse(await read(req)) as FakeTransaction["body"] });
        return send(res, 201, { data: { id, status: "ready" } });
      }
      if (req.method === "POST" && /^\/customers\/[^/]+\/portal-sessions$/.test(path)) {
        await read(req);
        return send(res, 201, { data: { urls: { general: { overview: "https://customer-portal.example.test/overview" } } } });
      }
      send(res, 404, { error: { code: "not_found" } });
    })().catch((e: unknown) => send(res, 500, { error: { code: String(e) } }));
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  return {
    origin: `http://127.0.0.1:${port}`,
    transactions,
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/**
 * The stub Paddle.js: `window.__paddle` holds what the app called; `__paddle.emit(name, data?)` fires a checkout event.
 * Its inline mode (billing UI polish) appends a frame shaped as Paddle.js's (`iframe.paddle-frame.paddle-frame-inline`
 * with Paddle's `height` attribute) to the element with the `frameTarget` class (`__paddle.inlineTarget` says whether it
 * was in the page) and reports `checkout.loaded` with an order summary; `close()` removes the frame.
 */
const STUB = `
window.__paddle = { env: null, token: null, opened: [], cb: null, inlineTarget: null,
  emit(name, data) { this.cb && this.cb({ name, data: data || {} }); } };
window.Paddle = {
  Environment: { set(env) { window.__paddle.env = env; } },
  Initialize(o) { window.__paddle.token = o.token; window.__paddle.cb = o.eventCallback || null; },
  Checkout: {
    open(o) {
      window.__paddle.opened.push(o);
      const s = o.settings || {};
      if (s.displayMode === "inline") {
        const target = document.getElementsByClassName(s.frameTarget)[0];
        window.__paddle.inlineTarget = !!target;
        const frame = document.createElement("iframe");
        frame.className = "paddle-frame paddle-frame-inline";
        frame.setAttribute("height", String(s.frameInitialHeight || 450) + "px");
        (target || document.body).appendChild(frame);
      }
      window.__paddle.emit("checkout.loaded", { currency_code: "USD", totals: { subtotal: 49, discount: 0, tax: 0, total: 49 },
        items: [{ product: { name: "todopia Founding Lifetime" }, billing_cycle: null }] });
    },
    close() {
      document.querySelectorAll(".paddle-frame").forEach((f) => f.remove());
      window.__paddle.emit("checkout.closed");
    },
  },
};`;

/** Serves the stub at Paddle's CDN URL for every page of `context`. */
export async function routePaddleJs(context: BrowserContext): Promise<void> {
  await context.route(PADDLE_JS, (route) => route.fulfill({ status: 200, contentType: "text/javascript", body: STUB }));
}

/** A `transaction.completed` event for a recorded checkout, as Paddle sends it once the buyer has paid. */
export function transactionCompleted(t: FakeTransaction, catalogAmount = "0"): string {
  const item = t.body.items[0];
  const amount = item?.price?.unit_price.amount ?? catalogAmount;
  const now = new Date().toISOString();
  return JSON.stringify({
    event_id: `evt_fake_${randomUUID()}`,
    event_type: "transaction.completed",
    occurred_at: now,
    data: {
      id: t.id,
      status: "completed",
      customer_id: t.body.customer_id ?? "ctm_fake_0",
      custom_data: t.body.custom_data ?? {},
      currency_code: "USD",
      origin: "web",
      subscription_id: null,
      items: [{ price: { id: item?.price_id ?? "pri_fake_custom", product_id: item?.price?.product_id ?? "" }, quantity: 1 }],
      details: { totals: { total: amount, currency_code: "USD" } },
      created_at: now,
      billed_at: now,
    },
  });
}

/** POSTs `body` to the server's webhook with a valid Paddle signature; the status it answered. */
export async function paddleWebhook(serverUrl: string, body: string): Promise<number> {
  const ts = Math.floor(Date.now() / 1000);
  const h1 = createHmac("sha256", FAKE_PADDLE.webhookSecret).update(`${ts}:${body}`).digest("hex");
  const res = await fetch(`${serverUrl}/api/billing/paddle/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Paddle-Signature": `ts=${ts};h1=${h1}` },
    body,
  });
  return res.status;
}
