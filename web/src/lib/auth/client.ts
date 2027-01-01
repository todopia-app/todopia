export type ProviderName = "google" | "github" | "linkedin";

export interface Me {
  user: { id: string; email: string; hasPassword: boolean; providers: ProviderName[] };
  workspaceId: string;
  /** The server stores attachments (an object store is configured; M5d A35). JSON `attachments`. */
  attachments: boolean;
  /** The user's storage quota in bytes (M5d A6). JSON `storage_quota`. */
  storageQuota: number;
  /** The calendar services this server can connect (ADR 0084). JSON `calendars`; an older server's answer: Google. */
  calendars: string[];
}

/** What the signed-out screens can offer. JSON `providers` and `trial`. */
export interface SignInWays {
  /** The configured providers. */
  names: ProviderName[];
  /** A new account starts with the cloud's free trial; false on a self-hosted (or an older) server. */
  trial: boolean;
}

/** Every error code of spec §5.2 (plus the router's two), and `network` for a failed `fetch`. */
const SERVER_ERROR_CODES = [
  "invalid_request",
  "invalid_email",
  "weak_password",
  "invalid_code",
  "code_expired",
  "invalid_credentials",
  "unauthenticated",
  "forbidden_origin",
  "account_exists",
  "no_password",
  "last_method",
  "rate_limited",
  "mail_failed",
  "unavailable",
  "not_found",
  "method_not_allowed",
] as const;

export type AuthErrorCode = (typeof SERVER_ERROR_CODES)[number] | "network";

export interface AuthError {
  code: AuthErrorCode;
  /** Whole seconds from the `Retry-After` header (429). */
  retryAfter?: number;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: AuthError };

export type OAuthIntent = "signin" | "link";

/**
 * The visit's attribution for a sign-up (funnel analytics spec §5.1): `utm_*` and `ref`, as `stats` captures it. The
 * server cleans it and stores it only when the call creates the account.
 */
export type Attribution = Readonly<Record<string, string | undefined>>;

export interface AuthClientOptions {
  /** Origin (and optional path prefix) of the server; empty = the page's origin. Same origin only. */
  baseUrl?: string;
  fetch?: typeof fetch;
}

export interface AuthClient {
  /** `signal` aborts the request (the result is then `{ code: "network" }`). */
  me(signal?: AbortSignal): Promise<Result<Me>>;
  providers(): Promise<Result<SignInWays>>;
  /** Sends a verification code to the email. */
  signUp(email: string, password: string): Promise<Result<void>>;
  /**
   * `attribution` is stored with the account this creates (`{}` or none: `direct`).
   */
  verifySignUp(email: string, code: string, extra?: { attribution?: Attribution }): Promise<Result<Me>>;
  signIn(email: string, password: string): Promise<Result<Me>>;
  /** Sends a sign-in code to the email, whether or not it has an account (ADR 0111). */
  requestCode(email: string): Promise<Result<void>>;
  /** Signs in with that code; an address without an account gets one, `attribution` stored with it. */
  verifyCode(email: string, code: string, extra?: { attribution?: Attribution }): Promise<Result<Me>>;
  /** Sends a reset code to the email (always succeeds for a well-formed email). */
  requestReset(email: string): Promise<Result<void>>;
  confirmReset(email: string, code: string, password: string): Promise<Result<Me>>;
  /** `signal` aborts the request (the result is then `{ code: "network" }`). */
  signOut(signal?: AbortSignal): Promise<Result<void>>;
  signOutAll(signal?: AbortSignal): Promise<Result<void>>;
  changePassword(current: string, password: string): Promise<Result<void>>;
  unlink(provider: ProviderName): Promise<Result<void>>;
  /** Sends a confirmation code to the account's email. */
  requestDelete(): Promise<Result<void>>;
  /** `signal` aborts the request (the result is then `{ code: "network" }`). */
  confirmDelete(code: string, signal?: AbortSignal): Promise<Result<void>>;
  /**
   * URL to navigate the whole page to; the server answers with a redirect to the provider. `extra.plan` is
   * the landing's `?plan=` (billing spec §5.5), which the server hands back as `/app?plan=` after a sign-in so the checkout opens. A sign-up's attribution
   * goes in its query (`stats.withTouch`): the server keeps it for the account this sign-in may create.
   */
  oauthStartUrl(provider: ProviderName, intent: OAuthIntent, extra?: { plan?: string }): string;
}

const ERROR_CODES: ReadonlySet<string> = new Set(SERVER_ERROR_CODES);

function fail<T>(code: AuthErrorCode, retryAfter?: number): Result<T> {
  const error: AuthError = retryAfter === undefined ? { code } : { code, retryAfter };
  return { ok: false, error };
}

function retryAfterSeconds(res: Response): number | undefined {
  const h = res.headers.get("Retry-After");
  if (h === null || !/^\d+$/.test(h.trim())) return undefined;
  return Number(h);
}

/** A typed `fetch` client for the auth API (spec §5). Never throws: every failure is a `Result`. */
export function createAuthClient(o: AuthClientOptions = {}): AuthClient {
  const base = (o.baseUrl ?? "").replace(/\/+$/, "");
  const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));

  // `parse` runs on a 2xx response; undefined means the call returns no body (202 {} / 204).
  async function call<T>(
    method: string,
    path: string,
    body: unknown,
    parse: ((json: unknown) => T) | undefined,
    signal?: AbortSignal,
  ): Promise<Result<T>> {
    const init: RequestInit = { method, credentials: "same-origin" };
    if (signal) init.signal = signal;
    if (body !== undefined) {
      init.headers = { "Content-Type": "application/json" };
      init.body = JSON.stringify(body);
    }
    let res: Response;
    try {
      res = await doFetch(`${base}/api/auth${path}`, init);
    } catch {
      return fail("network");
    }
    if (!res.ok) {
      let code: unknown;
      try {
        code = ((await res.json()) as { error?: unknown } | null)?.error;
      } catch {
        // not JSON (a proxy's error page): treated as unavailable below
      }
      if (typeof code !== "string" || !ERROR_CODES.has(code)) return fail("unavailable");
      return fail(code as AuthErrorCode, retryAfterSeconds(res));
    }
    if (parse === undefined) return { ok: true, value: undefined as T };
    try {
      return { ok: true, value: parse(await res.json()) };
    } catch {
      return fail("unavailable"); // a 2xx the client cannot read is not a success
    }
  }

  const asMe = (json: unknown): Me => {
    const j = json as Omit<Me, "attachments" | "storageQuota" | "calendars"> & { attachments?: unknown; storage_quota?: unknown; calendars?: unknown };
    if (typeof j.user.id !== "string" || typeof j.workspaceId !== "string") throw new Error("bad Me");
    const quota = typeof j.storage_quota === "number" ? j.storage_quota : 0;
    return { user: j.user, workspaceId: j.workspaceId, attachments: j.attachments === true, storageQuota: quota, calendars: Array.isArray(j.calendars) ? j.calendars.filter((c) => typeof c === "string") : ["google"] };
  };
  const asWays = (json: unknown): SignInWays => {
    const { providers, trial } = json as { providers: ProviderName[]; trial?: unknown };
    if (!Array.isArray(providers)) throw new Error("bad providers");
    return { names: providers, trial: trial === true };
  };

  return {
    me: (signal) => call("GET", "/me", undefined, asMe, signal),
    providers: () => call("GET", "/providers", undefined, asWays),
    signUp: (email, password) => call("POST", "/signup", { email, password }, undefined),
    // JSON drops an undefined `attribution`.
    verifySignUp: (email, code, extra) => call("POST", "/signup/verify", { email, code, attribution: extra?.attribution }, asMe),
    signIn: (email, password) => call("POST", "/signin", { email, password }, asMe),
    requestCode: (email) => call("POST", "/code", { email }, undefined),
    verifyCode: (email, code, extra) => call("POST", "/code/verify", { email, code, attribution: extra?.attribution }, asMe),
    requestReset: (email) => call("POST", "/reset", { email }, undefined),
    confirmReset: (email, code, password) =>
      call("POST", "/reset/confirm", { email, code, password }, asMe),
    signOut: (signal) => call("POST", "/signout", undefined, undefined, signal),
    signOutAll: (signal) => call("POST", "/signout-all", undefined, undefined, signal),
    changePassword: (current, password) => call("POST", "/password", { current, password }, undefined),
    unlink: (provider) => call("DELETE", `/identities/${encodeURIComponent(provider)}`, undefined, undefined),
    requestDelete: () => call("POST", "/delete", undefined, undefined),
    confirmDelete: (code, signal) => call("POST", "/delete/confirm", { code }, undefined, signal),
    oauthStartUrl: (provider, intent, extra) => {
      const plan = extra?.plan;
      return (
        `${base}/api/auth/oauth/${encodeURIComponent(provider)}/start?intent=${intent}` +
        (plan ? `&plan=${encodeURIComponent(plan)}` : "")
      );
    },
  };
}
