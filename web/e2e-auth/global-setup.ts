import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sleep, startServerHarness } from "../test/server-harness";
import { startFakeCalendars } from "./fake-calendars";
import { startFakeMetno } from "./fake-metno";
import { FAKE_MICROSOFT_ID, FAKE_MICROSOFT_SECRET, startFakeMicrosoft } from "./fake-microsoft";
import { FAKE_UMAMI_WEBSITE, startFakeUmami } from "./fake-umami";
import { startFakeUnsplash } from "./fake-unsplash";
import { AUTH_ORIGIN, AUTH_PORT, DATABASE_URL_ENV, FAKE_CALENDARS_ORIGIN, FAKE_METNO_ORIGIN, FAKE_MICROSOFT_ORIGIN, FAKE_UMAMI_ORIGIN, FAKE_UNSPLASH_KEY, FAKE_UNSPLASH_ORIGIN, MAIL_FILE_ENV, PUSH_FILE_ENV, S3_INFO_ENV, SERVER_BIN_ENV, WORKER_BIN_ENV } from "./stack";

// Global setup of the `auth` Playwright project: the real Go server + Postgres (test/server-harness)
// plus a Vite preview of the normal build that proxies /api and /sync to that server. It serves the
// `dist/` that the config's `webServer` has just built (Playwright starts `webServer` before
// `globalSetup`), so the suite tests exactly the production bundle and builds it once. The specs
// find the captured mail, the worker binary (for `dev-session`) and the database URL through
// process.env (set here, inherited by workers); so does the S3 stand-in of attachments (`s3.ts`). The fake Unsplash (`fake-unsplash.ts`, task cover R9) starts
// first and the server is told its origin and a test key explicitly: the harness never inherits the process
// env, so the owner's real key in `server/.env.local` is never read and no test can reach Unsplash.

const webDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const vite = resolve(webDir, "node_modules/vite/bin/vite.js");

export default async function setup(): Promise<() => Promise<void>> {
  const cleanups: Array<() => void | Promise<void>> = [];
  const teardown = async () => {
    for (const c of cleanups.reverse()) {
      try {
        await c();
      } catch (e) {
        console.error("auth-e2e teardown:", e);
      }
    }
    cleanups.length = 0;
  };

  try {
    if (!existsSync(resolve(webDir, "dist/app/index.html"))) throw new Error("dist/ is missing: the webServer build did not run");
    const fake = await startFakeUnsplash();
    cleanups.push(fake.stop);
    const metno = await startFakeMetno();
    cleanups.push(metno.stop);
    const calendars = await startFakeCalendars();
    cleanups.push(calendars.stop);
    const umami = await startFakeUmami();
    cleanups.push(umami.stop);
    const microsoft = await startFakeMicrosoft();
    cleanups.push(microsoft.stop);
    const server = await startServerHarness({
      name: "auth-e2e",
      publicOrigin: AUTH_ORIGIN,
      env: {
        TP_UNSPLASH_ACCESS_KEY: FAKE_UNSPLASH_KEY,
        TP_UNSPLASH_API_BASE: FAKE_UNSPLASH_ORIGIN,
        TP_METNO_BASE_URL: `${FAKE_METNO_ORIGIN}/weatherapi`,
        // No test asks the real source of exchange rates (ADR 0099).
        TP_RATES_URL: "off",
        // Calendar links (ADR 0084): read from the fake host, checked every second so a change arrives within a test.
        TP_CALENDAR_TOKEN_KEY: `k1:${Buffer.alloc(32, 7).toString("base64")}`,
        TP_CALENDAR_LINK_BASE: FAKE_CALENDARS_ORIGIN,
        TP_CALENDAR_ICLOUD_BASE: FAKE_CALENDARS_ORIGIN,
        TP_CALENDAR_POLL: "1s",
        // The funnel's goals (funnel analytics spec §5.2) go to the fake Umami.
        TP_UMAMI_URL: FAKE_UMAMI_ORIGIN,
        TP_UMAMI_WEBSITE_ID: FAKE_UMAMI_WEBSITE,
        // The import from Microsoft To Do signs in at, and reads, the fake Microsoft.
        TP_MICROSOFT_CLIENT_ID: FAKE_MICROSOFT_ID,
        TP_MICROSOFT_CLIENT_SECRET: FAKE_MICROSOFT_SECRET,
        TP_MICROSOFT_AUTH_BASE: `${FAKE_MICROSOFT_ORIGIN}/auth`,
        TP_MICROSOFT_GRAPH_BASE: `${FAKE_MICROSOFT_ORIGIN}/graph`,
      },
      // Attachments (M5d): the S3 stand-in, its bucket allowing the preview's origin (a browser PUTs to it directly).
      blob: { corsOrigins: [AUTH_ORIGIN, `http://localhost:${AUTH_PORT}`] },
    });
    cleanups.push(server.stop);

    const preview: ChildProcess = spawn(
      process.execPath,
      [vite, "preview", "--port", String(AUTH_PORT), "--strictPort", "--host", "127.0.0.1"],
      { cwd: webDir, env: { ...process.env, TP_API_TARGET: server.baseUrl }, stdio: ["ignore", "ignore", "inherit"] },
    );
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
        up = (await fetch(`${AUTH_ORIGIN}/app/`)).ok;
      } catch {
        // not listening yet
      }
      if (!up) await sleep(100);
    }
    if (!up) throw new Error(`auth preview server did not start (${exited ?? "timeout"})`);

    process.env[MAIL_FILE_ENV] = server.mailFile;
    process.env[PUSH_FILE_ENV] = server.pushFile;
    process.env[WORKER_BIN_ENV] = server.workerBin;
    // The billing spec starts its own billing-on stack from the same binaries (`billing-stack.ts`).
    process.env[SERVER_BIN_ENV] = server.serverBin;
    process.env[DATABASE_URL_ENV] = server.databaseUrl;
    process.env[S3_INFO_ENV] = JSON.stringify(server.s3);
    return teardown;
  } catch (e) {
    await teardown();
    throw e;
  }
}
