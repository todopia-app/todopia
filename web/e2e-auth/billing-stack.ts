import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { sleep, startServerHarness, type ServerHarness } from "../test/server-harness";
import { FAKE_PADDLE, routePaddleJs, startFakePaddle, type FakePaddle } from "./fake-paddle";
import { uniqueEmail } from "./session";
import { BILLING_ORIGIN, BILLING_PORT, SERVER_BIN_ENV, WORKER_BIN_ENV } from "./stack";

// The billing spec's own stack: a second Go server with billing on (its own database; the fake Paddle behind it) and a
// Vite preview of the same `dist/` in front, on `BILLING_ORIGIN`. Every other spec keeps the shared stack, where billing
// is off, so none of them sees a trial chip. Started by the spec's serial block (one worker), from the binaries the
// global setup built.

const webDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const vite = resolve(webDir, "node_modules/vite/bin/vite.js");

export interface BillingAccount {
  email: string;
  userId: string;
  workspaceId: string;
  session: string;
}

export interface BillingStack {
  server: ServerHarness;
  paddle: FakePaddle;
  /** A password-less account (its TRIAL entitlement from sign-up) with a session. */
  account(): BillingAccount;
  /** The account's access until `until` (a TRIAL ending then; past = expired) or "none" (a LIFETIME). */
  setAccess(email: string, until: Date | "none"): void;
  /**
   * A new context on the stack's origin, signed in as `a`, Paddle.js stubbed, on `/app/` with the Inbox loaded;
   * `prepare` runs on the context before the page loads (routes).
   */
  open(browser: Browser, a: BillingAccount, prepare?: (context: BrowserContext) => Promise<unknown>): Promise<Page>;
  /** The "123 456" code of the newest mail to `email` with that subject. */
  code(email: string, subject: string): Promise<string>;
  stop(): Promise<void>;
}

/** `port` and `env`: another stack beside billing's own, its server with more settings (sites.spec.ts). */
export async function startBillingStack(o: { port?: number; env?: Record<string, string> } = {}): Promise<BillingStack> {
  const port = o.port ?? BILLING_PORT;
  const origin = o.port === undefined ? BILLING_ORIGIN : `http://127.0.0.1:${port}`;
  const server = process.env[SERVER_BIN_ENV];
  const worker = process.env[WORKER_BIN_ENV];
  if (!server || !worker) throw new Error("global-setup did not run");
  const cleanups: Array<() => void | Promise<void>> = [];
  const stop = async () => {
    for (const c of cleanups.reverse()) {
      try {
        await c();
      } catch (e) {
        console.error("billing-e2e teardown:", e);
      }
    }
    cleanups.length = 0;
  };
  try {
    const paddle = await startFakePaddle();
    cleanups.push(paddle.stop);
    const harness = await startServerHarness({
      name: "billing-e2e",
      publicOrigin: origin,
      bins: { server, worker },
      env: {
        TP_PADDLE_ENV: "sandbox",
        TP_PADDLE_API_KEY: FAKE_PADDLE.apiKey,
        TP_PADDLE_WEBHOOK_SECRET: FAKE_PADDLE.webhookSecret,
        TP_PADDLE_CLIENT_TOKEN: FAKE_PADDLE.clientToken,
        TP_PADDLE_PRICE_MONTHLY: FAKE_PADDLE.priceMonthly,
        TP_PADDLE_PRICE_YEARLY: FAKE_PADDLE.priceYearly,
        TP_PADDLE_PRICE_YEAR_PASS: FAKE_PADDLE.priceYearPass,
        TP_PADDLE_LIFETIME_PRODUCT: FAKE_PADDLE.lifetimeProduct,
        TP_PADDLE_API_BASE: paddle.origin,
        ...o.env,
      },
    });
    cleanups.push(harness.stop);

    const preview: ChildProcess = spawn(process.execPath, [vite, "preview", "--port", String(port), "--strictPort", "--host", "127.0.0.1"], {
      cwd: webDir,
      env: { ...process.env, TP_API_TARGET: harness.baseUrl },
      stdio: ["ignore", "ignore", "inherit"],
    });
    let exited: string | null = null;
    preview.once("exit", (code, sig) => (exited = `exit ${code ?? sig}`));
    cleanups.push(async () => {
      if (exited) return;
      preview.kill("SIGTERM");
      for (let i = 0; i < 50 && !exited; i++) await sleep(100);
      if (!exited) preview.kill("SIGKILL");
    });
    let up = false;
    for (let i = 0; i < 100 && !up && !exited; i++) {
      try {
        up = (await fetch(`${origin}/app/`)).ok;
      } catch {
        // not listening yet
      }
      if (!up) await sleep(100);
    }
    if (!up) throw new Error(`billing preview server did not start (${exited ?? "timeout"})`);

    const env = { PATH: process.env.PATH ?? "", TP_ENV: "dev", DATABASE_URL: harness.databaseUrl };
    return {
      server: harness,
      paddle,
      account() {
        const email = uniqueEmail("billing");
        const out = execFileSync(harness.workerBin, ["dev-session", "--email", email, "--show-completed"], { env, stdio: "pipe", encoding: "utf8" });
        const r = JSON.parse(out.trim().split("\n").at(-1)!) as { session: string; workspace_id: string; user_id: string };
        return { email, userId: r.user_id, workspaceId: r.workspace_id, session: r.session };
      },
      setAccess(email, until) {
        const at = until === "none" ? "none" : until.toISOString();
        execFileSync(harness.workerBin, ["dev-billing-set", "--email", email, "--access-until", at], { env, stdio: "pipe" });
      },
      async open(browser, a, prepare) {
        const context = await browser.newContext({ baseURL: origin, acceptDownloads: true });
        await routePaddleJs(context);
        await prepare?.(context);
        await context.addCookies([{ name: "tp_session", value: a.session, url: origin, httpOnly: true, sameSite: "Lax" }]);
        const page = await context.newPage();
        await page.goto("/app/");
        await expect(page.locator("[data-testid=shell]")).toBeVisible();
        await expect(page.getByRole("complementary", { name: "Lists" }).getByRole("status")).toHaveCount(0);
        return page;
      },
      async code(email, subject) {
        let found: string | undefined;
        await expect
          .poll(
            () => {
              let raw = "";
              try {
                raw = readFileSync(harness.mailFile, "utf8");
              } catch {
                return undefined; // nothing sent yet
              }
              const mails = raw.split("\n").filter(Boolean).map((l) => JSON.parse(l) as { to: string; subject: string; text: string });
              const text = mails.filter((m) => m.to === email && m.subject.startsWith(subject)).at(-1)?.text ?? "";
              return (found = /\b(\d{3} \d{3})\b/.exec(text)?.[1]);
            },
            { timeout: 10_000 },
          )
          .toBeDefined();
        return found!;
      },
      stop,
    };
  } catch (e) {
    await stop();
    throw e;
  }
}
