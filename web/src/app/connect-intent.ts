// An assistant's consent request, kept across the sign-in (AI assistants spec §1.2, Review Focus 1): the auth screens
// have no return-to, so `App`, signed out on `/app/connect/<request>`, remembers the request before they show, and the
// next `Shell` of this tab takes it once and opens the consent route. In this tab's sessionStorage (`tp.connect`,
// `{id, at}`): it survives the password sign-in, the sign-up's code step and the OAuth round trip (a navigation away and
// back in the same tab), and no other tab sees it. Dropped after 10 minutes, the pending request's own life.

import { parseRoute } from "./router.svelte";

const KEY = "tp.connect";
const TTL = 10 * 60_000;

/** Remembers request `id` (a parsed consent route's); a tab without storage (blocked, full) remembers nothing. */
export function remember(id: string, now = Date.now()): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ id, at: now }));
  } catch {
    // Nothing to keep it in: the sign-in lands on the planner, and the assistant's own retry starts a new request.
  }
}

/**
 * The remembered request, once (it is removed), unless it is older than 10 minutes, from the future, or not a request's
 * id as the consent route's path reads one (`parseRoute`): only that id is ever navigated to.
 */
export function take(now = Date.now()): string | undefined {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw === null) return undefined;
    sessionStorage.removeItem(KEY);
    const { id, at } = (JSON.parse(raw) ?? {}) as { id?: unknown; at?: unknown };
    if (typeof id !== "string" || typeof at !== "number" || at > now || now - at >= TTL) return undefined;
    const route = parseRoute(`/app/connect/${id}`);
    return route.name === "connect" && route.request === id ? id : undefined;
  } catch {
    // No storage, or not what `remember` wrote (it is gone already): no request.
    return undefined;
  }
}
