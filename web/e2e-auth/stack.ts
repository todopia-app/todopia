/** The origin of the auth suite's preview server; the Go server's `TP_PUBLIC_ORIGIN` must equal it. */
// `TP_E2E_AUTH_PORT` moves it (default 4174), so two worktrees can run the suites at once.
export const AUTH_PORT = Number(process.env.TP_E2E_AUTH_PORT ?? 4174);
export const AUTH_ORIGIN = `http://127.0.0.1:${AUTH_PORT}`;
/** Environment variable through which `global-setup.ts` hands the captured-mail path to the specs. */
export const MAIL_FILE_ENV = "TP_AUTH_E2E_MAIL_FILE";
/** Likewise for the built worker binary (`dev-session` creates password-less users) and the database it needs. */
export const WORKER_BIN_ENV = "TP_AUTH_E2E_WORKER_BIN";
export const DATABASE_URL_ENV = "TP_AUTH_E2E_DATABASE_URL";
/** Likewise for the file the server appends every reminder push to (`TP_PUSH_CAPTURE_FILE`). */
export const PUSH_FILE_ENV = "TP_AUTH_E2E_PUSH_FILE";
/** The fake Unsplash API of the auth suite (`fake-unsplash.ts`, started by `global-setup.ts`): the Go server's `TP_UNSPLASH_API_BASE`. */
export const FAKE_UNSPLASH_PORT = Number(process.env.TP_E2E_UNSPLASH_PORT ?? AUTH_PORT + 1);
export const FAKE_UNSPLASH_ORIGIN = `http://127.0.0.1:${FAKE_UNSPLASH_PORT}`;
/** The access key the Go server gets (a test value) and the fake checks. */
export const FAKE_UNSPLASH_KEY = "test-key";
/** The fake host of published calendars (`fake-calendars.ts`): the Go server's `TP_CALENDAR_LINK_BASE` (ADR 0084). */
export const FAKE_CALENDARS_PORT = Number(process.env.TP_E2E_CALENDARS_PORT ?? AUTH_PORT + 9);
export const FAKE_CALENDARS_ORIGIN = `http://127.0.0.1:${FAKE_CALENDARS_PORT}`;
/** The fake MET Norway API of the auth suite (`fake-metno.ts`, started by `global-setup.ts`): the Go server's `TP_METNO_BASE_URL`. */
export const FAKE_METNO_PORT = Number(process.env.TP_E2E_METNO_PORT ?? AUTH_PORT + 2);
export const FAKE_METNO_ORIGIN = `http://127.0.0.1:${FAKE_METNO_PORT}`;
/** The fake Umami of the auth suite (`fake-umami.ts`, started by `global-setup.ts`): the Go server's `TP_UMAMI_URL`. */
export const FAKE_UMAMI_PORT = Number(process.env.TP_E2E_UMAMI_PORT ?? AUTH_PORT + 3);
export const FAKE_UMAMI_ORIGIN = `http://127.0.0.1:${FAKE_UMAMI_PORT}`;
/** Likewise for the built server binary: the billing spec's own stack (`billing-stack.ts`) reuses it. */
export const SERVER_BIN_ENV = "TP_AUTH_E2E_SERVER_BIN";
/**
 * The billing spec's own preview server (`billing-stack.ts`): a second Go server with billing on (a fake Paddle behind
 * it) and a Vite preview of the same `dist/` in front, so every other spec keeps billing off. `TP_E2E_AUTH_PORT` moves it.
 */
export const BILLING_PORT = Number(process.env.TP_E2E_BILLING_PORT ?? AUTH_PORT + 4);
export const BILLING_ORIGIN = `http://127.0.0.1:${BILLING_PORT}`;
/** The fake Microsoft of the auth suite (`fake-microsoft.ts`, started by `global-setup.ts`): its sign-in page and its Graph. */
export const FAKE_MICROSOFT_PORT = Number(process.env.TP_E2E_MICROSOFT_PORT ?? AUTH_PORT + 5);
export const FAKE_MICROSOFT_ORIGIN = `http://127.0.0.1:${FAKE_MICROSOFT_PORT}`;
/** Likewise for the S3 stand-in of attachments (a JSON `S3Info`: endpoint, bucket, dev identity), read by `s3.ts`. */
export const S3_INFO_ENV = "TP_AUTH_E2E_S3";
