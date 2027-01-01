# weather/

**What it is:** The browser side of the weather feature (spec `docs/specs/2026-11-30-weather-design.md` §5.3, §8, §9): `createWeatherClient` (the server's forecast, place search and nearest place; never throws, a `WeatherResult` like `sync/photos.ts`), `units.ts` (`resolveUnit`, `formatTemp`: the wire is °C), `conditions.ts` (a bucket and the day flag to Feather-style icon markup for `<Icon paths>`, and a label) and `createWeatherStore` (the device-cached forecast of one place: `use`, `day`, `hours`, `dispose`).
**Layer:** weather/ — rank 2 in `scripts/layers.mjs` (`LAYERS`), beside `sync`, `auth`, `ui`, `push`, `blob`, `imports`, `calendars` and `mascot`.
**May import:** core.
**Must not import:** sync, auth, ui, push, blob, imports, calendars, mascot, model, commands, widgets, features, app, `src/sw/` (rank-2 layers never import each other).
**Invariants:**
- Lazy: the shell imports none of it; the weather chunk (calendar chip, hourly marks, settings) loads it only when the setting is on and a place is set. The life pages' Today does the same with `features/life/today/Weather.svelte`, a store of its own over the same cache entry.
- The UI never awaits the network: `use` paints the cache synchronously, a refresh runs in the background and a failure keeps what is shown.
- One localStorage entry, `tp.weather.v1`, for the last forecast of the current key `lat.toFixed(2),lon.toFixed(2),zone`. Shown while the data is < 12 h old (age = now − min(fetch time, the forecast's `updated`)): a timer at the limit, the hourly tick, a page becoming visible and a failed refresh all drop an expired forecast, so it disappears even while refreshes keep failing and a later success shows it again; `day` / `hours` show nothing for a date before today in the store's zone. `WEATHER_CACHE_KEY` lives in `cache-key.ts`, a module with no imports, and `model/account.svelte.ts` imports it by that path (never the barrel: the barrel would pull the store, client and icons into the shell); the account wipe removes it on sign-out. Refreshed when >= 1 h old (on `use`, on `visibilitychange` to visible, hourly). Backoff 1 min, doubling, capped at 1 h; `Retry-After` honoured. A re-key shows nothing until the new key's cache or fetch arrives; a late answer for an old key is dropped.
- Storage failures (quota, private mode, a corrupt entry) are reported with one `console.warn` per store and never thrown; a corrupt entry is absent.
- The zone is the caller's (the device zone, `core/time.ts` `deviceZone()`), never `user_settings.timezone`; `hours(date)` places each instant in that zone with `wallClock`.
**Non-obvious:**
- `at` in the cache is when this device fetched the forecast, not the server's `updated`.
- An unknown sky bucket from the server is cloudy, in the client and in `skyIcon` / `skyLabel`.
- The icons are only `path|line|polyline|circle|rect|polygon` (the rule of `ui/icons.test.ts`); only clear and partly cloudy differ by night.
