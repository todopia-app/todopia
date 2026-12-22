import { defineConfig, devices } from "@playwright/test";
import { AUTH_ORIGIN } from "./e2e-auth/stack";

// Three projects. `chromium` (`e2e/`) runs against a preview server with no API (the specs mock it).
// `auth` (`e2e-auth/`) runs the same `dist/` build (made by `webServer`) against the real Go server +
// Postgres on its own preview server; `e2e-auth/global-setup.ts` starts that stack for every run,
// whichever project is selected. `auth` keeps the browser's own user agent (no device descriptor):
// the app picks `mod` (⌘ or Ctrl) from the reported platform, and the browser's native text undo
// follows the host, so both must agree for the undo specs (`e2e-auth/session.ts` `modKey`).
// `auth-webkit` runs the calendar and schedule-panel specs of `e2e-auth/` again in WebKit (spec M3a
// §10.1: the calendar ships to Safari), against the same stack, except the calendar's budget spec
// (frame budgets bind in Chromium only, §9.1) and the calendar's touch spec (CDP touch, Chromium only;
// M3b ruling R9). It also runs `selection.spec.ts` (M4c: Safari focuses nothing on a click, spec F3, so
// the selection there rests on the press alone), `calendar-keys.spec.ts` (matched by `calendar.*`) and
// `backlog.spec.ts` (M5a: the backlog's panel, drag onto the calendar and keys; `trash.spec.ts` is Chromium only) and
// `covers.spec.ts` (task covers: the picker, the card, bar and row, against the fake Unsplash of `e2e-auth/fake-unsplash.ts`),
// `multi-select.spec.ts` (multi-selection: a day by its label, ⌘-clicks and the bar, the rubber band, the group drag, a range of rows) and
// `attachments.spec.ts` (M5d: a pasted screenshot, the viewer, a recorded voice note and a dropped audio file against the real
// server and the S3 stand-in; `attachments-store.spec.ts`: a first paste offline, a reload right after a paste, two tabs and the
// Web Lock, a dropped PDF, resize, quota and the trash, is Chromium only) and
// `import.spec.ts` (the TickTick import: ⌘K, the preview, the import, the report, the same file again, Undo import).
// `themes.spec.ts` (themes spec: the boot's inline script and `matchMedia` ship to Safari too) runs in both.
// The selection's budget and touch specs (`selection-budget`, `selection-touch`) and `backlog-budget` /
// `trash-budget` match none of these patterns:
// Chromium only, like the other budget and CDP-touch specs. So are `reminders.spec.ts` and `reminders-budget.spec.ts` (M5c: CDP
// `ServiceWorker.deliverPushMessage`); `reminders.spec.ts` sets its own `channel: "chromium"` (the new headless: the default headless
// shell's service workers see notifications as denied). (Playwright's WebKit already has Temporal: the
// polyfill path is `e2e/temporal-polyfill.spec.ts`.)
/** The timing specs (`*-budget.spec.ts`): the `auth-budget` project only. */
const BUDGET_SPECS = /budget\.spec\.ts$/;
/** The `chromium` project's preview server; `TP_E2E_PORT` moves it (default 4173), as `TP_E2E_AUTH_PORT` moves the auth stack's. */
const PREVIEW_PORT = Number(process.env.TP_E2E_PORT ?? 4173);
/** `TP_E2E_SHARD=2/3` runs the second third of the tests (hosted CI's e2e shards, ADR 0066); unset, all of them. */
const SHARD = /^(\d+)\/(\d+)$/.exec(process.env.TP_E2E_SHARD ?? "");
if (process.env.TP_E2E_SHARD && !SHARD) throw new Error(`TP_E2E_SHARD=${process.env.TP_E2E_SHARD}: want current/total, e.g. 1/3`);

export default defineConfig({
  fullyParallel: true,
  // `scripts/check.sh`: half the cores of a laptop (ADR 0089); unset, Playwright's own default.
  ...(process.env.TP_TEST_WORKERS ? { workers: Number(process.env.TP_TEST_WORKERS) } : {}),
  shard: SHARD ? { current: Number(SHARD[1]), total: Number(SHARD[2]) } : null,
  // `scripts/check.sh` asks for each run's test times (scripts/test-times.mjs).
  reporter: process.env.TP_TIMES ? [["list"], ["./scripts/test-times.mjs"]] : "list",
  globalSetup: "./e2e-auth/global-setup.ts",
  projects: [
    { name: "chromium", testDir: "e2e", use: { ...devices["Desktop Chrome"], baseURL: `http://127.0.0.1:${PREVIEW_PORT}` } },
    { name: "auth", testDir: "e2e-auth", testIgnore: BUDGET_SPECS, use: { browserName: "chromium", baseURL: AUTH_ORIGIN } },
    {
      name: "auth-webkit",
      testDir: "e2e-auth",
      // Anchored to the file name: Playwright matches the absolute path, and a checkout whose folder says
      // "calendar" (a worktree) would otherwise run every spec in WebKit.
      // `TP_TEST_NO_WEBKIT=1` (hosted CI on Linux, whose WebKit is not Safari; ADR 0066): the project matches no spec.
      testMatch:
        process.env.TP_TEST_NO_WEBKIT === "1"
          ? /(?!)/
          : /(?:^|\/)(?:calendar[^/]*|schedule|selection|backlog|repeat|covers|multi-select|attachments|duplicate|themes|import|mascot)\.spec\.ts$/,
      testIgnore: /(?:^|\/)[^/]*budget\.spec\.ts$|(?:^|\/)calendar-touch\.spec\.ts$/,
      use: { browserName: "webkit", baseURL: AUTH_ORIGIN },
    },
    // The frame and latency budgets of `e2e-auth/` (Chromium, §9.1). `pnpm test:e2e` leaves them out and
    // `pnpm test:e2e:budget` runs them alone, one worker, so parallel tests cannot distort the timings.
    { name: "auth-budget", testDir: "e2e-auth", testMatch: BUDGET_SPECS, use: { browserName: "chromium", baseURL: AUTH_ORIGIN } },
  ],
  ...(process.env.TP_E2E_PREBUILT === "1" && process.env.TP_E2E_AUTH_ONLY === "1"
    ? {}
    : {
        webServer: {
          // `TP_E2E_PREBUILT=1` serves the `dist/` an earlier `pnpm build` of the same tree made (`make check`
          // builds once for `size` and both e2e runs); without it the suite builds first.
          // When `TP_E2E_AUTH_ONLY=1` is also set (`auth-budget`), port 4173 is unused (`global-setup.ts` serves `dist/` on 4174).
          command: `${process.env.TP_E2E_PREBUILT === "1" ? "test -f dist/app/index.html" : "pnpm build"} && pnpm preview --port ${PREVIEW_PORT} --host 127.0.0.1`,
          url: `http://127.0.0.1:${PREVIEW_PORT}`,
          reuseExistingServer: false,
          timeout: 120_000,
        },
      }),
});
