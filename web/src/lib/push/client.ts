// The HTTP client of the push subscription API (M5c §5.8, A16, R15): a subscription is device state,
// registered over HTTP, never a mutation. Never throws: every failure is a `PushResult`.

export type PushError = "push_disabled" | "bad_subscription" | "rate_limited" | "unauthenticated" | "network" | "unavailable";
export type PushResult<T> = { ok: true; value: T } | { ok: false; error: PushError };

/** A browser's push subscription as the server stores it (keys base64url). */
export interface SubscriptionKeys {
  endpoint: string;
  p256dh: string;
  auth: string;
}

const defaultFetch: typeof fetch = (...a) => globalThis.fetch(...a);

/** The error a non-2xx status means (R15). */
function errorOf(status: number): PushError {
  if (status === 404) return "push_disabled"; // the server's `push_disabled`, or a server without the route
  if (status === 400) return "bad_subscription";
  if (status === 401) return "unauthenticated";
  if (status === 429) return "rate_limited";
  return "unavailable";
}

async function call(f: typeof fetch, method: string, path: string, body?: unknown): Promise<PushResult<Response>> {
  const init: RequestInit = { method, credentials: "same-origin" };
  if (body !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(body);
  }
  let res: Response;
  try {
    res = await f(`/api/push${path}`, init);
  } catch {
    return { ok: false, error: "network" };
  }
  return res.ok ? { ok: true, value: res } : { ok: false, error: errorOf(res.status) };
}

/** The server's VAPID public key (base64url); `push_disabled` when the server has none. */
export async function getKey(f: typeof fetch = defaultFetch): Promise<PushResult<string>> {
  const r = await call(f, "GET", "/key");
  if (!r.ok) return r;
  try {
    const key = ((await r.value.json()) as { publicKey?: unknown } | null)?.publicKey;
    if (typeof key === "string" && key !== "") return { ok: true, value: key };
  } catch {
    // not JSON: unavailable below
  }
  return { ok: false, error: "unavailable" };
}

/** Registers (or refreshes) this browser's subscription for the signed-in session. */
export async function register(s: SubscriptionKeys, userAgent: string, f: typeof fetch = defaultFetch): Promise<PushResult<void>> {
  const r = await call(f, "PUT", "/subscription", { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth }, userAgent });
  return r.ok ? { ok: true, value: undefined } : r;
}

/** Deletes the signed-in user's subscription with that endpoint. */
export async function revoke(endpoint: string, f: typeof fetch = defaultFetch): Promise<PushResult<void>> {
  const r = await call(f, "DELETE", "/subscription", { endpoint });
  return r.ok ? { ok: true, value: undefined } : r;
}
