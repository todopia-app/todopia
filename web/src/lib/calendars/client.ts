// The external calendars' HTTP client (spec 2026-11-27 §6.6, ADR 0045): an account's Refresh and Disconnect. The
// switches are not calls (they are mutations through the sync engine), and connect is a full-page navigation
// (`calendars.connect`). Every call answers an outcome and never throws.

/** How a call ended: `rate_limited` (a Refresh within the minute), `not_found` (gone already), `failed` (offline too). */
export type CalendarsOutcome = "ok" | "rate_limited" | "not_found" | "failed";

export interface CalendarsClient {
  refresh(workspaceId: string, accountId: string): Promise<CalendarsOutcome>;
  disconnect(workspaceId: string, accountId: string): Promise<CalendarsOutcome>;
}

const defaultFetch: typeof fetch = (...a) => globalThis.fetch(...a);

export function createCalendarsClient(o: { fetch?: typeof fetch; origin?: string } = {}): CalendarsClient {
  const f = o.fetch ?? defaultFetch;
  const account = (id: string) => `${o.origin ?? ""}/api/calendars/accounts/${encodeURIComponent(id)}`;
  const q = (ws: string) => `?ws=${encodeURIComponent(ws)}`;
  async function call(url: string, method: "POST" | "DELETE"): Promise<CalendarsOutcome> {
    try {
      const { status } = await f(url, { method, credentials: "same-origin" });
      if (status >= 200 && status < 300) return "ok";
      if (status === 429) return "rate_limited";
      if (status === 404) return "not_found";
      return "failed";
    } catch {
      return "failed";
    }
  }
  return {
    refresh: (ws, id) => call(`${account(id)}/refresh${q(ws)}`, "POST"),
    disconnect: (ws, id) => call(`${account(id)}${q(ws)}`, "DELETE"),
  };
}
