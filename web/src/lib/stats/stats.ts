// The first-party tracker (funnel analytics spec §5.1–§5.3): the touch a visit arrived with, links that carry it into
// the app, and the one pageview or event a page sends to the server's `/api/e`, which forwards it to the self-hosted
// Umami. No cookies, no storage: the touch lives in URLs and in this module's memory.

/**
 * The attribution a visit arrived with; the keys are the wire's (`identity/attribution.Touch` on the server). A type,
 * not an interface, so it passes where `auth` takes a plain record (`auth` may not import this layer).
 */
export type Touch = {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  /** An external referrer's host, only when the visit had no UTM tag. */
  ref?: string;
};

const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"] as const;

/** The server keeps at most 128 bytes of a field; the client trims to the same so a URL stays short. */
const MAX_FIELD = 128;

/** The browser events the server accepts (`funnel.ClientEvents`). */
export type EventName = "demo";

/** The app paths a pageview may name: anything else under `/app` is `/app/`, so no id ever leaves the page. */
export type AppPath = "/app/" | "/app/signup" | "/app/signin" | "/app/demo";

const bare = (host: string) => host.toLowerCase().replace(/^www\./, "");

function referrerHost(referrer: string, ownHost: string): string | undefined {
  let host: string;
  try {
    host = new URL(referrer).hostname;
  } catch {
    return undefined; // no referrer, or not a URL
  }
  return host && bare(host) !== bare(ownHost) ? bare(host) : undefined;
}

/**
 * The touch of a page: its `utm_*` tags; with none, its `ref` (a landing link's) or else the referrer's host when that
 * is not `ownHost`.
 */
export function captureTouch(search: string, referrer: string, ownHost: string): Touch {
  const q = new URLSearchParams(search);
  const t: Touch = {};
  for (const k of UTM_KEYS) {
    const v = q.get(k)?.trim();
    if (v) t[k] = v.slice(0, MAX_FIELD);
  }
  if (Object.keys(t).length > 0) return t;
  const ref = q.get("ref")?.trim().slice(0, MAX_FIELD) || referrerHost(referrer, ownHost);
  if (ref) t.ref = ref;
  return t;
}

/** The touch as a query string without `?` (`""` when empty). */
export function touchQuery(t: Touch): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(t)) if (v) q.set(k, v);
  return q.toString();
}

/** `url` (a path, with or without a query and hash) with the touch's fields added to its query; its own win. */
export function withTouch(url: string, t: Touch): string {
  const u = new URL(url, "http://x");
  for (const [k, v] of Object.entries(t)) if (v && !u.searchParams.has(k)) u.searchParams.set(k, v);
  return u.pathname + u.search + u.hash;
}

/**
 * Appends the touch to every link into the app (`/app/…`) and to the OAuth start links under `root` (`withTouch`).
 * The demo's links are left alone: the landing's theme swatches change the demo frame's hash, and a new query would
 * reload the frame.
 */
export function decorateLinks(root: ParentNode, t: Touch): void {
  if (!touchQuery(t)) return;
  for (const a of root.querySelectorAll<HTMLAnchorElement>('a[href^="/app/"], a[href^="/api/auth/oauth/"]')) {
    const href = a.getAttribute("href") ?? "";
    if (!href.startsWith("/app/demo")) a.setAttribute("href", withTouch(href, t));
  }
}

/** The pageview path of an app path (§5.3). */
export function appPath(pathname: string): AppPath {
  const p = pathname.replace(/\/+$/, "");
  return p === "/app/signup" || p === "/app/signin" || p === "/app/demo" ? p : "/app/";
}

let captured: Touch | undefined;

/** This page's touch, captured once from the URL and the referrer the page loaded with. */
export function pageTouch(): Touch {
  captured ??= captureTouch(location.search, document.referrer, location.hostname);
  return captured;
}

function send(body: Record<string, string>): void {
  // Real people only: a browser under automation (Playwright, Selenium, Puppeteer) says so in navigator.webdriver
  // and sends nothing. Umami's bot check drops the rest of the bots by their User-Agent (funnel analytics spec §5.2).
  if (navigator.webdriver) return;
  // Analytics is the one place where a lost event is fine: a failed send is dropped on purpose and never retried
  // (AGENTS.md's "never swallowed" rule is about the user's data, which this never carries).
  fetch("/api/e", {
    method: "POST",
    keepalive: true,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => {});
}

/** One pageview of `path` with the touch's tags in its query (so Umami's UTM report reads them). */
export function sendPageview(path: string, t: Touch): void {
  const q = touchQuery(t);
  send({
    url: q ? `${path}?${q}` : path,
    referrer: document.referrer,
    screen: `${screen.width}x${screen.height}`,
    language: navigator.language,
  });
}

/** One named event of the current page. */
export function track(name: EventName): void {
  send({ url: appPath(location.pathname), name });
}
