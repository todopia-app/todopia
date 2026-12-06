/**
 * Resolves once every stylesheet of `links` has loaded (or failed: a broken sheet must not keep the app unmounted).
 * `index.html` lists the module script before the stylesheets (Vite's order), and WebKit can run that script before
 * they load (a reload on a loaded machine, 2026-12-01): the app would mount and measure an unstyled layout — the
 * ribbon's canvas has no width then, its first scroll position is clamped to 0 and the calendar opens on the wrong
 * week. Where the sheets are in (every other case) it resolves in a microtask.
 */
export const stylesReady = (links: Iterable<HTMLLinkElement>): Promise<unknown> =>
  Promise.all([...links].map((l) => l.sheet || new Promise((r) => (l.addEventListener("load", r), l.addEventListener("error", r)))));
