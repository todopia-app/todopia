// The external calendars' HTTP client (spec 2026-11-27 §6.6, 2026-12-20 §4.6; ADR 0045, ADR 0084): an account's Refresh
// and Disconnect, a calendar link's connect and replacement. The switches are not calls (they are mutations through the
// sync engine), and Google's connect is a full-page navigation (`calendars.connect`). Every call answers an outcome and
// never throws.

/** How a call ended: `rate_limited` (a Refresh within the minute), `not_found` (gone already), `failed` (offline too). */
export type CalendarsOutcome = "ok" | "rate_limited" | "not_found" | "failed";

/** Why a link or an iCloud account was not connected: the server's `422` codes (`connect.Result`). */
const REFUSALS = ["not_link", "not_https", "web_page", "not_calendar", "too_large", "refused", "unreachable", "limit", "duplicate", "not_app_password", "bad_password"] as const;
/** `payment_required`: the account has no access now (billing), so nothing can be connected; `full_version`: it has Chill (ADR 0110). */
export type LinkOutcome = CalendarsOutcome | "payment_required" | "full_version" | (typeof REFUSALS)[number];

export interface CalendarsClient {
  refresh(workspaceId: string, accountId: string): Promise<CalendarsOutcome>;
  disconnect(workspaceId: string, accountId: string): Promise<CalendarsOutcome>;
  /** Connects the calendar at `url`, or gives an account that has a link this one instead. */
  link(workspaceId: string, url: string, accountId?: string): Promise<LinkOutcome>;
  /** Connects an Apple Account with an app-specific password, or renews the password of the one connected. */
  icloud(workspaceId: string, email: string, password: string): Promise<LinkOutcome>;
}

const defaultFetch: typeof fetch = (...a) => globalThis.fetch(...a);

export function createCalendarsClient(o: { fetch?: typeof fetch; origin?: string } = {}): CalendarsClient {
  const f = o.fetch ?? defaultFetch;
  const account = (id: string) => `${o.origin ?? ""}/api/calendars/accounts/${encodeURIComponent(id)}`;
  const q = (ws: string) => `?ws=${encodeURIComponent(ws)}`;
  const outcome = (status: number): CalendarsOutcome => (status >= 200 && status < 300 ? "ok" : status === 429 ? "rate_limited" : status === 404 ? "not_found" : "failed");
  async function call(url: string, method: "POST" | "DELETE"): Promise<CalendarsOutcome> {
    try {
      return outcome((await f(url, { method, credentials: "same-origin" })).status);
    } catch {
      return "failed";
    }
  }
  const connect = (what: string, ws: string, body: object) => send(`${o.origin ?? ""}/api/calendars/${what}`, "POST", ws, body);
  async function send(route: string, method: "POST" | "PUT", ws: string, body: object): Promise<LinkOutcome> {
    try {
      const res = await f(route + q(ws), { method, credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (res.status !== 422 && res.status !== 402) return outcome(res.status);
      let code: unknown;
      try {
        code = ((await res.json()) as { error?: unknown }).error;
      } catch {
        code = undefined; // no body of ours: the status says enough
      }
      if (res.status === 402) return code === "full_version" ? "full_version" : "payment_required";
      return REFUSALS.find((c) => c === code) ?? "failed";
    } catch {
      return "failed";
    }
  }
  return {
    refresh: (ws, id) => call(`${account(id)}/refresh${q(ws)}`, "POST"),
    disconnect: (ws, id) => call(`${account(id)}${q(ws)}`, "DELETE"),
    link: (ws, url, id) => (id === undefined ? connect("link", ws, { url }) : send(`${account(id)}/link`, "PUT", ws, { url })),
    icloud: (ws, email, password) => connect("icloud", ws, { email, password }),
  };
}
