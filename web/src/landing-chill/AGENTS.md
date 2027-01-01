# landing-chill/

**What it is:** the page of chillplanner.com, the second site of the one product (todopia.app's page is `../landing/`): for people who gave
up on planners, most of them on a phone, many inside another app's browser. Moved here from the first Chill Planner; its order, words and calm paper look are
the owner's choice and stay. Seen at `/chill/` and `/chill/<language>/` on a dev server.
**Layer:** a root beside `src/app/` and `src/landing/` (rule `landing-chill-is-a-root` in `scripts/layers.mjs`). **May import:** any layer of `src/lib`.
**Must not import:** `src/app`, `src/landing`, `src/sw`. Nothing imports it.
**Files:**
- `words/`: every word, one typed file for each language (`en.ts` is the source, `shape.ts` its shape: a missing text does not compile; `scripts/chill/words.mjs` lists them): the app's 29. A place is a whole phrase in each language,
  never a name set into a sentence. What is the app's (the names of themes and pages) is said as its catalogues say it. Two characters are written out where a
  line may or may not break: `\u00a0`, and `\u200b` in Japanese, whose lines Safari would break inside of a word.
- `fonts/` and `landing.css`: Fraunces and Figtree have latin letters only, so Cyrillic is Literata and Onest, Greek Literata and Commissioner, Devanagari Tiro and
  Baloo 2; Japanese and Korean have a headline font cut to our headlines (`scripts/chill/letters.mjs`, run it after changing one; a test says so) and the
  phone's own for the rest. Each is fetched by its own letters only (`unicode-range`), and asked for at once where the first screen has them (`render.mjs`).
- Visits: `page.ts` sends one pageview through `lib/stats` (our own Umami, no cookies) and gives every link into the app, and the way on after a purchase, the visit's `utm_*`.
  A post's short link is `/ig`, `/dm`, `/plan`, `/tt`, `/yt`, with a theme after it `/ig/halloween` (`deploy/Caddyfile`): `utm_content` names the theme.
- `web/public/chill/first-visit.js`: sends a first visit to `/` on to the visitor's language: the choice kept as `tp.lang` (the app's own key; the switch writes it), else
  the browser's. An address that names a language is never left, and robots stay. A file, not an inline script: the policy.
- `scripts/chill/render.mjs` → `web/chill/**/index.html` and `drawn.css`: **never edit those by hand**, run `node scripts/chill/generate.mjs`. No `style` and
  no inline script in the HTML: the site's policy forbids them, so what is drawn by numbers is a rule in `drawn.css`.
- `links.ts`: where the buttons lead (`BUY`), the sign-in, the legal pages. One place for each.
- `places.ts`, `theme-address.ts`, `places-show.ts`: the themes as sixteen places. A radio button each (keyboard and screen readers for nothing) in a
  round window; the place opens from the window over the whole picture (`clip-path`, one animation), or from where the picture itself was pressed,
  which goes to the next one. The page takes the colour of the picture's edge (`media/grounds.json`), so the planner has no frame. `/?theme=ann` opens
  the page there, its first screen too. Once, untouched, the block shows by itself what a tap does. Pictures are fetched for the windows
  in sight, one after another, only near the block.
- `still-app.ts`: **the pictures of the places have no words**, so that one set serves 29 languages (with words they would be 90 MB in a public repository). What opens from a
  window is the picture, at once; then the app itself stands over it, in a frame that plays nothing (`src/app/demo/day/still.ts`), and its words come up. Only the
  first place, the one before any script, has a picture with words in each language (`media/first/`).
- `first-screen.ts`: the device of the first screen: a picture first, then the app itself over it in a frame, playing a day on the stage of todopia's demo
  (`src/app/demo/day`, its `AGENTS.md`). It comes after the page has loaded, goes out of view, and never plays for reduced motion, saved data, a slow line or
  a small memory (in another place than the first it stands still there). A press takes it, while it loads, too. The picture is recorded as the frame's window is large (`media.mjs`), so the two lie on each other to the pixel.
- The week (`.lp-week`): the calendar's picture, and over it two cuts of a task of one's own (`media/own-*.webp`, places in `own.json`): it goes from over its
  day into a free hour, once, when it is seen.
- `buy/`: the purchase in one window over the page, fetched with the first press: the offer, then the seller's form (`lib/billing/buy-first.ts`; who sells is `SELLER` in `links.ts`, and the legal pages say it, too). A phone's Back
  closes it. Without a script, or if it cannot be fetched, the button leads to the price (`BUY`). `/?buy` opens it at once.
- `web/chill/{privacy,terms,refund}/`: this site's legal pages, written by hand, in English (`legal.css`); the seller's details are filled at a release
  (`deploy/fill-legal.sh`). What the two sites promise differs: 7 days to get the money back for Chill, 30 for the full version and an upgrade.
- `live/`: pieces of the app itself, mounted as they come near (`data-live`), over one planner in memory (`world.svelte.ts`, Aria's sample) and in the theme
  chosen above. **No copies:** a piece imports the app's component; only what is a dialog or a whole page there has a frame of its own here.
- `media/`: recorded from the app by `scripts/chill/media.mjs` (the real shell without an account, `scripts/chill/stage.ts`). Run it again when Today, a theme, the calendar
  or the money page change their looks.
**Build:** `vite.chill.config.ts`, apart from the app's: in one build the page would load the app's shared chunks. It writes into `dist/chill/`; the host of this site
answers `/` with `chill/index.html`, `/de` with `chill/de/index.html`.
**Invariants:**
- Nothing that only the full version has (other calendars, AI assistants, imports) stands beside the $9.99, but in the table of levels (`chill.test.ts`).
- No invented number, review, former price, countdown or scarcity.
- Every class of the page begins with `lp-`: the app's own names (`bar`, `name`, `card`) live on it, too.
- The first screen of a phone loads under 200 KB, the fonts of other letters than latin aside (Greek 30 KB, Devanagari 200), and the headline never waits for a script.
- Everything of the page stays under 15 MB (`chill.test.ts`): a picture with words in each language is the exception.
**Tests:** `scripts/chill/chill.test.ts` (words, letters, prices, generated files, size), `first-visit.test.ts`, `woff2.test.ts`, `theme-address.test.ts`, `e2e/chill.spec.ts`.
