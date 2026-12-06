# Weather on the calendar — design

Status: draft for the owner's approval · 2026-11-30 · branch `feature/weather` (worktree `../todopia-weather`)

## 1. Intent

The owner (2026-11-30): show the weather for a day on the calendar. Off by default, turned on in the
settings. A planner shows the week ahead, and the weather decides some of it (a run, a trip, a day
outdoors). The weather is a quiet hint beside the tasks, never the subject of the screen.

The owner picked two looks from four mockups and wants both, chosen in the settings:

- **A · By day** — a chip in the day's date cell: a weather icon and the day's high, `☀ 12°`.
- **C · By day and hour** — chip A, and at every hour line of the time grid a small icon and the
  temperature at the column's right edge, under the cards.

## 2. Goals, non-goals, anti-goals

Goals
- One synced preference `weather`: Off (default) / By day / By day and hour; a place; a unit.
- The forecast comes through our server (owner's pick, approach 1 below), cached, never blocking the UI.
- Web first. The setting and the endpoint are what Android and iOS will use later.
- **A Pro feature** (owner 2026-11-30). No billing code exists yet: the setting, the commands and the
  endpoints are built so that one check can gate them later (§6, §7); until billing lands everyone has
  it. The landing's Pro list gains "Weather on your calendar".

Non-goals (this branch)
- Android and iOS (a later step; they read the same setting and endpoint).
- Past weather (days before today show nothing), weather alerts, radar, wind / humidity details,
  several places, the weather of the place of a task or an event.
- Weather in the sidebar, the task editor, widgets or reminders.
- The landing's demo (it stays without weather; see §9).

Anti-goals — it fails even if it works when:
- the calendar waits for the forecast, shifts its layout when it arrives, or drops a frame;
- weather is shown that is wrong for the day shown (a day boundary in the wrong zone, stale data shown
  as current without limit);
- it shouts: coloured icons, a second line in the header, numbers over the cards;
- it costs the shell budget (186 KB gz) anything noticeable when weather is Off;
- the user's location leaves our server for a third party from the browser.

## 3. Constraints

- Invariant 1: the UI never awaits the network. The forecast is not user data; it is a device cache
  shown when present and refreshed in the background.
- Invariant 2: every setting is a command (`⌘K`), invariant 3: the setting is a mutation of
  `user_settings` (a preference, `undo: false`, ADR 0011).
- Invariant 9: `proto/` additive only.
- The shell budget: weather code sits in a lazy chunk loaded only when `weather` is not Off.
- The CSP stays as it is (`connect-src 'self' …`): the browser talks only to our server.
- Theme rounds restyle everything: the chip and the hourly marks use theme tokens only
  (`--text-secondary`-class colours, the theme's font and figures), so every theme gets them for free.
- **Providers (owner 2026-11-30, §10):** the forecast from **MET Norway** (`api.met.no`
  Locationforecast 2.0: free also for commercial use, data under CC BY 4.0, no key, no monthly quota);
  places from **GeoNames** data served by our own server (CC BY 4.0). Both the same in development and
  production; tests use a fake. Their terms bind us:
  - MET: a User-Agent naming the app and a contact (`todopia/<version> https://todopia.app`); a
    generic one is blocked. Honour `Expires` / `Last-Modified` (`If-Modified-Since`), and the minimum
    cache times of the 2026-11-05 terms: 30 minutes for the Nordic region, 3 hours for the rest of the
    world. Coordinates at most 4 decimals (we send 2). Be reasonable with the request rate (their
    limit is per application; our shared cache keeps us far below it).
  - Attribution (CC BY 4.0, both): "Weather data: MET Norway · Places: GeoNames", linked, in
    Settings → Weather.
  - The owner reads and accepts MET's Terms of Service before launch.

## 4. Approaches (decided)

1. **Through our server, cached (picked by the owner).** `api/weatherapi` like `api/coverapi`: the
   client asks our server, the server asks the provider and caches by rounded coordinates. No CSP
   change, no location sent from the browser to a third party, one upstream call per area for all its
   users, the provider swappable without a client release, the natives reuse it.
2. Client calls the provider directly — less code, but a CSP hole, the user's location sent from the
   browser to a third party, a quota per device. Rejected.
3. Server writes weather into sync as a synced kind (like external calendars) — weather is not user
   data: nothing to merge, undo or keep. Rejected as overengineering.

## 5. The look

### 5.1 Chip (By day, and By day and hour)

- In the date cell (`Calendar.svelte` `dateCell`), on the day number's row, at the cell's right edge
  (the top right corner belongs to the day progress ring), in the weekday label's size so the hint
  stays quieter than the date (owner's look check 2026-11-30). One line; the date cell's height does
  not change.
- Content: the condition icon (16 px, stroke icons in the app's Feather style) and the day's maximum,
  `12°` (no unit letter). Colour: the date row's secondary text colour; today's cell no different.
- Hover / keyboard focus: the app's tooltip (`data-tip`, spec 2026-11-30-tooltips) with the condition
  and `max° / min°` and the day's precipitation when ≥ 1 mm: `Rain · 8° / 3° · 6 mm` (MET's compact
  forecast has amounts, not a probability everywhere).
- Not shown: for days with no forecast (before today, beyond the provider's horizon), with no place set,
  or before the first forecast arrives. Its absence leaves no gap or placeholder.
- Narrow columns (Week on a small window): the number hides first, the icon stays (container query
  on the date cell, as the cards do).

### 5.2 Hourly marks (By day and hour only)

- In each day column, at every hour line, right-aligned inside the column: an icon (14 px) and the
  temperature, `☁ 5°`, in the hour labels' size and colour.
- Under the cards (z-order below tasks and events, above the grid lines): a card covering the hour
  hides its mark. Not interactive: no pointer events, so gestures on the grid are unchanged.
- Night hours use the provider's day / night flag (a moon for a clear night).
- Shown at the hours that have an entry: MET gives hourly steps for about the first 60 hours, then
  6-hourly ones (00, 06, 12, 18 local-ish) to about 10 days, so further days show four marks. Days
  beyond the horizon show nothing.
- When the zoom shrinks an hour below the mark's height, the marks thin out to every 2nd / 3rd hour
  (pure function of `--px-per-min`'s value, no layout per frame).

### 5.3 Condition mapping

MET's `symbol_code` values (`clearsky_day`, `lightrainshowers_night`, `fog`, …; the `_day` /
`_night` / `_polartwilight` suffix is the day flag) are bucketed on the server (`platform/metno`, a
pure, tested table; an unknown code → cloudy) into: clear, partly
cloudy, cloudy, fog, drizzle, rain, snow, thunderstorm. The web client maps a bucket and the day flag
to an icon (a pure, tested table; an unknown bucket → cloudy).

## 6. Settings and commands

`user_settings` gains (proto `UserSettings`, numbers 34–38, as 31–33 and migration 00037 are claimed by the unmerged `feature/hide-night`; migration 00038):

| Field | Type | Meaning |
|---|---|---|
| `weather = 34` | enum `WeatherMode`: `UNSPECIFIED` (reads as OFF), `OFF`, `DAY`, `DAY_AND_HOUR` | the look |
| `weather_place = 35` | string, ≤ 100 runes | the place's display name, `Moscow, Russia` |
| `weather_lat = 36`, `weather_lon = 37` | double, rounded to 2 decimals (~1 km) on write | where |
| `temperature_unit = 38` | enum: `UNSPECIFIED` (reads as AUTO, refused in an update), `AUTO` (from the locale: °F for `en-US` and the few °F regions), `CELSIUS`, `FAHRENHEIT` | |

The server validates ranges (lat −90…90, lon −180…180, the place's length, the enums like
`mascot_lighting`'s: `UNSPECIFIED` refused in an update) in `planner`, as the other settings.
Place, lat and lon change together in one mutation.

Settings screen: a **Weather** section (lazy, in the settings chunk):
- `Segmented` Off / By day / By day and hour;
- Place: a search field (type a city → up to 5 suggestions from the geocoding endpoint, §7) and a
  "Use my location" button (the browser's geolocation once; the place is named by the nearest
  GeoNames city on our own server, `GET /api/weather/places/near`, so the coordinates reach no third
  party); the chosen place shown with a Change link;
- Attribution line (§3).
- Unit: Auto / °C / °F.
Choosing By day / By day and hour with no place focuses the place field.

`⌘K` commands: `Weather: Off`, `Weather: By day`, `Weather: By day and hour` (one command with
variants, ADR 0013), `Weather: Set place…` (opens Settings → Weather), `Temperature: °C / °F / Auto`.
No default shortcut. Turning weather on via `⌘K` with no place opens Settings → Weather with the place
field focused.

## 7. Server

- `platform/metno` (layer 1): the MET Norway client. `Forecast(ctx, lat, lon) (Series, error)` fetches
  `locationforecast/2.0/compact` and returns the time steps (instant, air temperature, `symbol_code`
  and precipitation of the next 1 h / 6 h). It keeps the last response per point with its
  `Last-Modified` and `Expires`, asks again only after `Expires` and never before the terms' minimum
  (30 min Nordic, 3 h elsewhere), with `If-Modified-Since` (a `304` refreshes the entry). The symbol →
  bucket table lives here. Config: `TP_METNO_BASE_URL` (default `https://api.met.no/weatherapi`), the
  User-Agent from the build version and the public origin; a 5 s timeout; `429` / `203` (deprecated)
  logged at Warn. Logs carry no coordinates.
- `platform/places` (layer 1): the city index from GeoNames' `cities1000` (cities of 1 000 people
  and more, ~150 000 rows), `admin1CodesASCII` and `countryInfo`. A script
  (`scripts/geonames/build.go` or similar) turns them into one compact file embedded in the binary
  (`go:embed`, a few MB): name, ASCII name, the alternate names (so `Москва` finds Moscow), region,
  country, lat, lon, population. In memory at start (lazily on the first query is fine); prefix search
  over normalized names ranked by population; nearest city by a coarse grid. Refreshed by rerunning the
  script, not at runtime. The display name is GeoNames' `name` + region / country in English (the UI
  language).
- `api/weatherapi` (layer 6), behind `session.Require` (and later the Pro check: one middleware on
  the group), GET only:
  - `GET /api/weather/forecast?lat=&lon=&tz=` → `{days: [{date, sky, max, min, precip}], hours:
    [{t (unix s), sky, temp, day}], updated}` in °C and mm (the client converts). `sky` is the
    provider-neutral bucket of §5.3 (`clear`, `partly_cloudy`, `cloudy`, `fog`, `drizzle`, `rain`,
    `snow`, `thunder`), so the wire contract the natives will use does not depend on the provider.
    `hours` are MET's steps (hourly, then 6-hourly). `days` are **computed by the server** from the
    steps in the zone `tz` (MET has no daily summary): max / min of the temperatures in the local day,
    `precip` the sum of the day's amounts, `sky` the bucket of the most significant daytime step
    (thunder > snow > rain > drizzle > fog > cloudy > partly cloudy > clear, daytime 08–20 local, any
    step if none); a day with fewer than 4 steps (the horizon's edge, today excepted) is
    left out. Today's summary uses **all of today's steps, the hours already gone included** (owner
    2026-11-30: the evening's high is the day's high, as Google shows): `platform/metno` carries the steps of earlier
    responses forward, up to 24 h before a new response's first step. `lat` / `lon` rounded to 2 decimals server-side too. `tz` an IANA zone the server can load
    (`400 bad_zone`): the **device zone the calendar lays out its days in** (`core/time.ts`
    `deviceZone()`), never `user_settings.timezone` (the reminders' zone, shared by all devices,
    possibly empty or stale) *(builder check, my call)*.
  - `GET /api/weather/places?q=` → `{places: [{name, region, country, lat, lon}]}`, ≤ 5; `q`
    normalized as coverapi's (≤ 100 runes, ≥ 2 letters).
  - `GET /api/weather/places/near?lat=&lon=` → `{place: {…}}` or `{place: null}` beyond 50 km.
  - Rate limits per user: forecast 30 a minute, places 60 a minute. Errors in coverapi's shape
    (`bad_query`, `bad_zone`, `unavailable`, `upstream`, `rate_limited`, `unauthenticated`);
    `Cache-Control: no-store` on errors, `private, max-age=<until the entry expires>` on a forecast.
- No database table, no job loop: nothing is stored beyond the in-memory cache and the embedded index.

## 8. Web client

- `lib/weather` (a new layer-2 directory, added to the layering table; may import `core` only):
  `client.ts` (the endpoint's client, never throws, `WeatherResult` like `sync/photos.ts`),
  `conditions.ts` (bucket + day flag → icon paths), `units.ts` (°C → °F, the locale default), `store.svelte.ts`
  (the device cache and refresh).
- Device cache: the last forecast per (lat, lon, tz) in `localStorage` (a few KB), read synchronously
  when the chunk loads, so the chip paints on the first frame after a reload. Shown while younger than
  12 h; refreshed in the background when older than 1 h — on start, on `visibilitychange` to visible,
  and hourly while open; a failed refresh keeps the cached one and retries with backoff (the server's
  `Retry-After` honoured). Offline: the cache, else nothing.
- The lazy chunk (`weather-chunk.ts`, the store, the chip and the hourly marks) is imported only when
  `weather !== OFF` and a place is set; preloaded at idle when the setting is on. Off costs the shell
  only the setting's few lines.
- Feather lacks some shapes (moon, fog, partly cloudy): drawn in its style and grid, carried by the
  chunk as `<Icon paths={…}>` (ui/AGENTS.md), not added to the shell's `ICONS`.
- The calendar: `Calendar.svelte`'s `dateCell` renders the chip slot; `DayColumn` (or the body
  overlay) renders the hourly marks; both read the store's `day(epochDay)` / `hours(epochDay)`.

## 9. Edge cases

- The device zone changes (travel; the calendar re-reads it on `visibilitychange`): the cache key changes → a new fetch; the
  old one is not shown for the new zone.
- The place changes: the old forecast is dropped at once (no wrong city's weather shown meanwhile).
- DST days (23 / 25 hours): hours come as instants and are placed by the calendar's own zone math, as
  tasks are.
- The demo (`/app/demo`, no server): weather stays Off and the commands are `server: true` (off), as
  other server-needing commands are.
- Sign-out clears the device cache with the other device data.

## 10. Decided with the owner (2026-11-30)

- Looks A and C, chosen in the settings; off by default.
- Through our server (approach 1).
- Pro (no gate until billing exists).
- MET Norway for the forecast and GeoNames on our server for places, in development and production,
  after comparing the free providers that allow commercial use: Open-Meteo (free only non-commercially),
  Apple WeatherKit (500 000 calls a month with the developer programme, its mark on every screen that
  shows weather), WeatherAPI.com / OpenWeatherMap (unclear free terms, 3–5 days), NWS (USA only).

## 11. Tests (Definition of Done)

- Go unit: rounding, query / zone validation, the cache. Go integration: `weatherapi` over the real
  session middleware with an `httptest` fake provider (as coverapi's), no coordinates in logs; a
  budget test like `TestSearchBudget`. `planner` validation of the new fields; the migration.
- Go unit: MET's symbol → bucket table, the day summary (zones, DST, the horizon's edge), the places index (search ranking, alternate names, nearest), MET's caching rules (Expires, the minimums, 304).
- Web unit: `conditions`, `units`, the store's refresh / staleness / key-change rules (fake clock),
  the settings model's new fields.
- Browser tests: the chip (shown, hidden, tooltip, narrow column), the hourly marks under a card and
  their thinning on zoom out.
- E2E: turn weather on in Settings, pick a place, see the chip and the hourly marks (a mocked
  `/api/weather/*`), `⌘K` switching, a reload painting from the cache with the network blocked.
- Budgets: the shell unchanged within noise with weather Off; the chunk's own budget.

## 12. Left to the builder

The chunk's exact split and budget, the cache sizes, the icon drawings (in Feather's style), the
copy of tooltips and errors, the thinning thresholds, the settings section's layout within the
existing settings design.
