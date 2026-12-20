// The external calendars' HTTP client (spec 2026-11-27 §6.6, 2026-12-20 §4.6; ADR 0045, ADR 0084): an account's Refresh
// and Disconnect, a calendar link's connect and replacement. The switches are not calls (they are mutations through the
// sync engine), and Google's connect is a full-page navigation (`calendars.connect`). Every call answers an outcome and
// never throws.

/** How a call ended: `rate_limited` (a Refresh within the minute), `not_found` (gone already), `failed` (offline too). */
export type CalendarsOutcome = "ok" | "rate_limited" | "not_found" | "failed";

/** Why a link was not connected: the server's `422` codes (`connect.Result`). */
const LINK_REFUSALS = ["not_link", "not_https", "web_page", "not_calendar", "too_large", "refused", "unreachable", "limit", "duplicate"] as const;
export type LinkOutcome = CalendarsOutcome | (typeof LINK_REFUSALS)[number];

export interface CalendarsClient {
  refresh(workspaceId: string, accountId: string): Promise<CalendarsOutcome>;
  disconnect(workspaceId: string, accountId: string): Promise<CalendarsOutcome>;
  /** Connects the calendar at `url`, or gives an account that has a link this one instead. */
  link(workspaceId: string, url: string, accountId?: string): Promise<LinkOutcome>;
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
  return {
    refresh: (ws, id) => call(`${account(id)}/refresh${q(ws)}`, "POST"),
    disconnect: (ws, id) => call(`${account(id)}${q(ws)}`, "DELETE"),
    async link(ws, url, id) {
      const route = id === undefined ? `${o.origin ?? ""}/api/calendars/link` : `${account(id)}/link`;
      try {
        const res = await f(route + q(ws), {
          method: id === undefined ? "POST" : "PUT",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url }),
        });
        if (res.status !== 422) return outcome(res.status);
        const code = ((await res.json()) as { error?: unknown }).error;
        return LINK_REFUSALS.find((c) => c === code) ?? "failed";
      } catch {
        return "failed";
      }
    },
  };
}
