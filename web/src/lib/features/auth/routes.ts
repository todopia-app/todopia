export type AuthRoute = "signin" | "signup" | "reset";

export const AUTH_PATHS: Record<AuthRoute, string> = {
  signin: "/app/signin",
  signup: "/app/signup",
  reset: "/app/reset",
};

const strip = (pathname: string) => pathname.replace(/\/+$/, "");

/** The auth screen a path shows; anything else (`/app`, `/app/x`) while signed out is sign-in. */
export function routeOf(pathname: string): AuthRoute {
  const p = strip(pathname);
  if (p === AUTH_PATHS.signup) return "signup";
  if (p === AUTH_PATHS.reset) return "reset";
  return "signin";
}

/**
 * Click handler of an auth link (`<a href="/app/signup">`): a plain primary click navigates in
 * place via `go`; a click with a modifier key or another button keeps the browser's behaviour
 * (new tab, new window, download).
 */
export function followLink(e: MouseEvent, go: () => void): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  go();
}

/**
 * The landing's plan (`?plan=`, billing spec §5.5) as a query to keep on another auth path, or "": switching between
 * sign-in and sign-up (and the OAuth start) must not lose it, so the checkout opens after the first load.
 */
export function planSearch(search: string): string {
  const plan = new URLSearchParams(search).get("plan");
  return plan ? `?plan=${encodeURIComponent(plan)}` : "";
}

/** `search` without its `error` (an OAuth failure, shown once): the rest, the landing's `?plan=` included, stays. */
export function withoutError(search: string): string {
  const q = new URLSearchParams(search);
  q.delete("error");
  const rest = q.toString();
  return rest ? `?${rest}` : "";
}

/** The landing's plan of the page's URL, raw (the server checks it), or undefined. */
export const planOf = (search: string): string | undefined => new URLSearchParams(search).get("plan") || undefined;
