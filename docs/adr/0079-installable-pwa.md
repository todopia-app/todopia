# ADR 0079 — The web app is an installable PWA

- **Status:** Accepted (owner 2026-12-16: "Делаем PWA сегодня" — "we do the PWA today"). The 1.0 texts (README, release
  notes, the Show HN, the Reddit and Lemmy posts) say the web app "installs as an app (PWA)", but it had no manifest, so
  Chrome and Edge offered no Install.
- **Context:** [M5c reminders spec](../specs/2026-11-17-m5c-reminders-design.md) O1 ("no PWA / home-screen work") and A22
  (the service worker: no fetch handler, no caching); [app icons spec](../specs/2026-11-29-app-icons-design.md) §1 (the
  web has no manifest). Reverses "no manifest"; keeps A22 as it is.

## Decision

1. **One manifest, `/app/manifest.webmanifest`** — a static file, `web/public/app/manifest.webmanifest`, copied to
   `dist/app/` by the build. Under `/app/` because the manifest is the app's: Caddy's `handle /app/*` serves the file
   that exists before its SPA fallback, `@revalidate` already revalidates every `/app/*` path, and the landing (`/`)
   never links it. `web/app/index.html` links it with `<link rel="manifest">`; every `/app` path is that one file.
2. **Fields.** `id`, `start_url` and `scope` `/app/`; `name` and `short_name` `todopia`; `display` `standalone`;
   `background_color` and `theme_color` `#f3f0eb`, Default Light's `--background` (`oklch(0.957 0.008 85)`, the theme
   `:root` paints first). A manifest carries one colour; a window of another theme gets its own title-bar colour only
   through a runtime `<meta name="theme-color">` (a seam, not built).
3. **The live demo opens the app.** `/app/demo` (ADR 0042) is the same HTML, so it links the same manifest; its `id`
   and `start_url` are `/app/`, so an install from the demo is the app and opens `/app/`, never the demo (checked 2026-12-16 in Chromium 158: CDP
   `PWA.install` from `/app/demo`, then `PWA.launch`, opens `/app/`).
4. **Icons: the Standard brand mark**, 192 and 512 px, made by `scripts/app-icons/generate.py pwa` (also part of a full
   run) and committed: `any` is the whole object on a transparent square (the favicon's framing, for desktop
   installs), `maskable` the whole 108 units on the page's edge colour (Android's launcher framing, the owner's
   2026-11-28 rule), so any mask down to the 80 % circle cuts only background and the rings' tops. The per-theme icon
   of the tab and of Add to Home Screen on iOS (`ui/theme-icon.ts`) stays as it is. **An installed icon is fixed by the
   browser at install time**: the manifest's icons are the brand's, not the theme's, and a later theme change does not
   touch an installed app's icon.
5. **iOS.** Safari's Add to Home Screen reads the manifest's `display`, plus `apple-mobile-web-app-capable` and
   `apple-mobile-web-app-title` (and `mobile-web-app-capable`, which Chrome asks for next to the Apple one); its icon is
   the existing `apple-touch-icon`, the theme's, as the app icons spec decided.
6. **No fetch handler, no caching.** Chromium no longer needs a service worker for installability (the manifest's
   fields above, HTTPS and the engagement heuristic are enough): measured in Chromium 158 with CDP
   `Page.getInstallabilityErrors` on `/app/`, which answers no error with no service worker registered on the page
   (`/app/sw.js` is registered only when reminders ask for push). The service worker stays as A22 built it; offline
   work is a decision of its own.
7. **Serving.** Production's and the self-host's Caddyfiles set `Content-Type: application/manifest+json` on the path
   (whatever MIME table the host's Caddy reads); the CSP's `default-src 'self'` covers `manifest-src`, and no
   `manifest-src` narrows it. `deploy/test-caddy.sh` asserts the type, the revalidation, the link, the CSP and the
   icons; `scripts/oss/test-selfhost.sh` the type on the self-host.

## Consequences

- Chrome and Edge show Install in the address bar on `/app/` (after the engagement heuristic: a click and a few
  seconds), Android's Chrome offers Install app, and the installed app opens `/app/` in its own window.
- `web/e2e/pwa.spec.ts` (Chromium) asserts the manifest Chromium itself finds (`Page.getAppManifest`) and that
  `Page.getInstallabilityErrors` answers none. It runs the new headless Chromium (`channel: "chromium"`) on a
  persistent profile: the headless shell answers no error for any page, and an ordinary context is incognito.
- A new brand mark means running `generate.py pwa` again; a changed icon reaches an installed app only when the browser
  refreshes the manifest (Chrome checks it from time to time and asks the user about a changed icon).
