#!/usr/bin/env node
// The scripted walk through the funnel (funnel analytics spec §5.8), against a dev stand with Umami (`make stats-up`,
// `node scripts/umami-dev-setup.mjs`, a server with TP_UMAMI_URL, TP_UMAMI_WEBSITE_ID and TP_MAIL_CAPTURE_FILE, and Vite):
//
//   1. a landing visit with utm_source=funnel-walk;
//   2. the landing's "Start free" link (it carries the tag);
//   3. an email sign-up with the code from the server's captured mail;
//   4. a task placed on the calendar (shift+c, the keyboard draft);
//   5. checkout and paid through the recorder: `worker dev-funnel-event` until billing's dev path is merged.
//
// Then it reads Umami's database and fails unless the visit and every goal arrived with channel=funnel-walk.
//
//   cd web && node scripts/funnel-walk.mjs --origin http://localhost:5290 --mail-file <capture file> \
//     --database-url <the stand's todopia DATABASE_URL> --umami-url http://127.0.0.1:3300 --website <id>
//
// Umami's database is read through `docker compose exec postgres psql -d umami` (the stand's compose project).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";

const { values: o } = parseArgs({
  options: {
    origin: { type: "string", default: "http://localhost:5173" },
    "mail-file": { type: "string" },
    "database-url": { type: "string" },
    "umami-url": { type: "string", default: "http://127.0.0.1:3300" },
    website: { type: "string" },
    headed: { type: "boolean", default: false },
  },
});
for (const k of ["mail-file", "database-url", "website"]) if (!o[k]) throw new Error(`--${k} is required`);

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const CHANNEL = "funnel-walk";
const email = `funnel-walk-${Date.now().toString(36)}@example.com`;
const step = (s) => console.log(`funnel-walk: ${s}`);

async function until(what, fn, ms = 20_000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`funnel-walk: timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 300));
  }
}

function code() {
  let lines;
  try {
    lines = readFileSync(o["mail-file"], "utf8").split("\n").filter(Boolean);
  } catch {
    return undefined; // no mail yet
  }
  const mail = lines.map((l) => JSON.parse(l)).findLast((m) => m.to === email && m.subject.startsWith("Your todopia code"));
  const m = mail && /\b(\d{3}) ?(\d{3})\b/.exec(mail.text); // the code is mailed as "123 456"
  return m ? m[1] + m[2] : undefined;
}

/** One value from Umami's database (the stand's compose project). */
function umamiSql(sql) {
  return execFileSync("docker", ["compose", "exec", "-T", "postgres", "psql", "-U", "todopia", "-d", "umami", "-tAc", sql], {
    cwd: repo,
    encoding: "utf8",
  }).trim();
}

function worker(...args) {
  execFileSync("go", ["run", "./cmd/worker", "dev-funnel-event", "--email", email, ...args], {
    cwd: resolve(repo, "server"),
    stdio: ["ignore", "inherit", "inherit"],
    env: { ...process.env, TP_ENV: "dev", DATABASE_URL: o["database-url"], TP_UMAMI_URL: o["umami-url"], TP_UMAMI_WEBSITE_ID: o.website },
  });
}

const goalCount = (name) =>
  Number(
    umamiSql(
      `SELECT count(*) FROM website_event e JOIN event_data d ON d.website_event_id = e.event_id
       WHERE e.website_id = '${o.website}' AND e.event_name = '${name}' AND d.data_key = 'channel' AND d.string_value = '${CHANNEL}'
       AND e.created_at > now() - interval '1 hour'`,
    ),
  );

const browser = await chromium.launch({ headless: !o.headed });
try {
  // Headless Chromium says "HeadlessChrome", which Umami's bot check drops (rightly, for a real visitor), and
  // navigator.webdriver, which the tracker skips (lib/stats): the walk stands for a person, so it browses with a
  // desktop Chrome's User-Agent and without the automation flag.
  const page = await browser.newPage({
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  });
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false }));

  step("1. the landing, with the tag");
  const landingView = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/e" && r.request().method() === "POST");
  await page.goto(`${o.origin}/?utm_source=${CHANNEL}`);
  if ((await landingView).status() !== 204) throw new Error("funnel-walk: /api/e did not answer 204");

  step("2. the landing's sign-up link");
  const start = page.getByRole("navigation").getByRole("link", { name: "Start free" });
  if ((await start.getAttribute("href")) !== `/app/signup?utm_source=${CHANNEL}`) throw new Error("funnel-walk: the link lacks the tag");
  await start.click();
  await page.waitForURL(`**/app/signup?utm_source=${CHANNEL}`);

  step(`3. sign up as ${email}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("correct horse battery");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Code").fill(await until("the sign-up code", code));
  await page.getByRole("button", { name: "Confirm" }).click();
  await page.locator("[data-testid=shell]").waitFor();
  const tour = page.getByRole("dialog", { name: "Welcome to todopia" });
  await tour.getByRole("button", { name: "Start planning" }).click();
  await tour.waitFor({ state: "hidden" });

  step("4. a task on the calendar");
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
  await page.keyboard.press("Shift+C");
  await page.keyboard.type("Funnel walk");
  await page.keyboard.press("Enter");
  await page.locator(".card", { hasText: "Funnel walk" }).first().waitFor();

  step("5. checkout and paid (worker dev-funnel-event)");
  worker("--goal", "checkout", "--product", "lifetime");
  worker("--goal", "paid", "--product", "lifetime", "--amount", "4900", "--currency", "USD");
} finally {
  await browser.close();
}

step("checking Umami's database");
const visits = Number(
  umamiSql(`SELECT count(*) FROM website_event WHERE website_id = '${o.website}' AND event_type = 1 AND utm_source = '${CHANNEL}'
            AND created_at > now() - interval '1 hour'`),
);
if (visits < 2) throw new Error(`funnel-walk: ${visits} tagged pageviews, want the landing's and the app's`);
for (const goal of ["signup", "activated", "checkout", "paid"]) {
  await until(`the ${goal} goal with channel=${CHANNEL}`, () => goalCount(goal) > 0);
  step(`  ${goal}: found`);
}
const revenue = umamiSql(
  `SELECT revenue || ' ' || currency FROM revenue WHERE website_id = '${o.website}' AND event_name = 'paid' ORDER BY created_at DESC LIMIT 1`,
);
step(`  revenue of the last paid: ${revenue || "none"}`);
if (!revenue.startsWith("49")) throw new Error("funnel-walk: Umami recorded no revenue for paid");
step("OK: the visit and every goal arrived with channel=funnel-walk");
