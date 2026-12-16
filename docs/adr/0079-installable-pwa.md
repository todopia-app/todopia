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
   through the page's `<meta name="theme-color">` (item 5).
3. **The live demo opens the app.** `/app/demo` (ADR 0042) is the same HTML, so it links the same manifest; its `id`
   and `start_url` are `/app/`, so an install from the demo is the app and opens `/app/`, never the demo (checked 2026-12-16 in Chromium 158: CDP
   `PWA.install` from `/app/demo`, then `PWA.launch`, opens `/app/`).
4. **Icons: the Standard brand mark on a white plate** (owner 2026-12-16, after seeing the green tile in ⌘Tab next to
   Chrome: "ограничемся белой обложкой", "we'll keep to the white cover"), 192 and 512 px, made by
   `scripts/app-icons/generate.py pwa` (also part of a full run) and committed. `any` is the whole object on a
   transparent square (the favicon's framing: Windows, Linux). `maskable` is the mark on an opaque white square
   (`white_plate`: #ffffff to #f0f0f0 top to bottom, a soft shadow under the mark), the mark's farthest pixel at 47 % of
   the side from the centre, ~76 % of the plate high like Chrome's own mark (the owner, 2026-12-16: at 40 %, the maskable
   safe zone, it looked small in the Dock; an Android circle may now clip the tips of the rings).
   Chrome on macOS installs the `maskable` icon into the app shim's `app.icns` as it is, and macOS itself clips an opaque
   square to its squircle with the rim and shadow, as for Chrome's own icon (checked 2026-12-16 on the owner's install
   and on real installs in Chromium 158). A plate drawn in the file (824 of 1024 with a transparent margin) looks the
   same on macOS but breaks Android, where a maskable icon must be opaque to its edge.
   **The installed icon follows the app icon** (owner 2026-12-16, after trying a local prototype: "мне понравилось ...
   давай попробуем затепловать эту версию в прод со сменной иконкой"; this reverses the same day's "one white plate").
   A browser fixes an installed app's icon at install time and refreshes it only from a manifest a page links, so every
   app icon (`appIconName`, the touch icon's: the Single theme or Match system's light pick, in the synced style) has
   its own manifest, `/app/manifest-<name>.webmanifest`: the base manifest's fields (the same `id`, so the same app)
   with that icon's files, `<name>-pwa-{192,512}.png` (`any`) and `<name>-pwa-maskable-{192,512}.png` (the white
   plate), written by `generate.py pwa-themes`. The base `/app/manifest.webmanifest` (Standard) stays for a first
   visit. The page links the icon's manifest:
   - the boot script links the remembered one (`tp.appIcon`, a device key) before the first paint, so Chrome reads it
     on every launch; the demo keeps the base one;
   - the lazy app-icon chunk (`ui/theme-icon.ts` `linkAppManifest`) links a changed icon only once it has stayed the same
     for 4 s (`ICON_SETTLE_MS`): trying themes one after another offers one update, and a first start links the
     account's icon once its settings arrive, not the defaults' on the way. The demo, with no device store, links at once.
   What Chrome (144+, checked in Chromium 158 on macOS) does with a changed manifest, with no throttle and no flag: an
   icon that differs by 10 % or more turns the app window's ⋮ into "App update available"; its menu's Review app update
   opens "Review logo update" (Ignore / Uninstall / Update), always with the latest linked icon (a second change before
   the user answers replaces the first). A smaller difference (Mint after Default) is applied silently, at most once a
   day (`--bypass-small-icon-diff-throttle` lifts that for testing). Update rewrites the shim's `app.icns` at once; the
   Dock and ⌘Tab show it after the app is reopened. So in an installed window of desktop Chromium the chunk shows a
   12 s toast when it links a new icon: "New app icon: if Chrome shows “App update available” at the top right, click
   it, then Update. Your Dock shows it after you reopen todopia."; Settings → Appearance's App icon row says the
   installed app follows it and that Chrome asks.
   Icon URLs carry a version from their bytes (`?v=<sha256 prefix>`): Chrome treats an unchanged icon URL as immutable
   and never fetches it again, so a redrawn icon reaches installed apps only under a new URL. The 29 icons' PWA files
   add ~15 MB to the build (served by Caddy's file server as the other `public/` files, no Cache-Control of their own);
   a browser fetches only the four files of the manifest it installs or updates to.
5. **The title bar is the app's top bar** (owner 2026-12-16, after the installed window showed Chrome's white title
   bar over the dark app: "я бы хотел поставить наш header на этот верхний белый header чтобы было стильно";
   approved from screenshots). `display_override: ["window-controls-overlay"]`: when the overlay is on (Chrome opens a
   new install with it off; the user turns it on once with the title bar's chevron and Chrome keeps it), the shell's
   top bar takes the title bar's place. Under `@media (display-mode: window-controls-overlay)` only, so a tab and a
   standalone window are unchanged: the bar pads its content by `env(titlebar-area-x / -width)` (the traffic lights,
   Chrome's buttons on the right), is at least `env(titlebar-area-height)` high, its empty space drags the window
   (`app-region: drag`) and its controls do not (`no-drag`). `app-region` is inherited and Chrome ignores
   `pointer-events` for it, so the mascot's slot and every floating layer in the bar are `no-drag` too: the mascot's fixed
   scrim over the window once made the whole window a drag handle and froze every click (2026-12-16;
   `e2e/pwa.spec.ts` checks that nothing drawn outside the bar drags). Measured in Chromium 158 on macOS: the area starts at 86 px
   and is 38 px high; the bar stays 44 px. The demo has the same bar.
   **The title bar's colour follows the theme.** `<meta name="theme-color">` (empty in `app/index.html`, so the
   manifest's colour until set) is the colour of the title bar with the overlay off, of Chrome's buttons' area with it
   on, and of a phone's tab strip: the boot script sets the mirrored theme's page background before the first frame, and
   `app/theme-color.ts` the shell's computed background (the top bar's colour, from the theme's tokens) each time a theme
   lands. The boot script's sha256 in both Caddyfiles changed with it.
6. **iOS.** Safari's Add to Home Screen reads the manifest's `display`, plus `apple-mobile-web-app-capable` and
   `apple-mobile-web-app-title` (and `mobile-web-app-capable`, which Chrome asks for next to the Apple one); its icon is
   the existing `apple-touch-icon`, the theme's, as the app icons spec decided.
7. **No fetch handler, no caching.** Chromium no longer needs a service worker for installability (the manifest's
   fields above, HTTPS and the engagement heuristic are enough): measured in Chromium 158 with CDP
   `Page.getInstallabilityErrors` on `/app/`, which answers no error with no service worker registered on the page
   (`/app/sw.js` is registered only when reminders ask for push). The service worker stays as A22 built it; offline
   work is a decision of its own.
8. **Serving.** Production's and the self-host's Caddyfiles serve the manifests (`/app/manifest.webmanifest`,
   `/app/manifest-*.webmanifest`) in their own handler, a 404 for a name that does not exist (never the SPA), and set
   `Content-Type: application/manifest+json` on the path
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
