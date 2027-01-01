# api/weatherapi

- **What:** the HTTP surface of the weather feature (spec `docs/specs/2026-11-30-weather-design.md` §7):
  `GET /api/weather/forecast?lat=&lon=&tz=`, `GET /api/weather/places?q=` and `GET /api/weather/places/near?lat=&lon=`.
  `Register(mux, Deps{Metno, Places, Limits, Log, Now})`; `router.New` mounts it when `Deps.Weather` is set
  (`cmd/server` always does). `metno.Days` is the pure summary of MET's steps into local days (`platform/metno/days.go`, which the assistants' `get_weather` reads too).
- **Layer:** 6 (api).
- **May import:** `platform/metno` (`Step`, `Sky`, the errors), `platform/places`, `platform/ratelimit`, `identity/session`.
  Tests also import `platform/db/dbtest` and `platform/db/q`.
- **Must not import:** nothing imports it except `api/router` and `cmd/server`. No SQL.
- **Invariants:**
  - All three routes run behind `gate` (`session.Require`, `401 unauthenticated`): the one seam where the Pro check joins
    when billing lands. `Metno` is an interface (`Forecaster`); the client caches per point, this layer adds no second cache.
  - **Forecast:** `lat` / `lon` finite and in range (`400 bad_coords`), rounded to 2 decimals before MET is asked; `tz` an
    IANA zone the server loads (`400 bad_zone`; empty and `Local` are refused) — the device's zone, never
    `user_settings.timezone`. Validation runs before the limiter (`weather-forecast`, 30 a minute per user → `429 rate_limited`
    with `Retry-After`). Answer `{"days":[{date,sky,max,min,precip}],"hours":[{t,sky,temp,day}],"updated"}` in °C and mm,
    temperatures and precipitation rounded to 0.1, both arrays never null; `hours` are the steps at or after the start of
    today in `tz`; `updated` is unix seconds of the fetch `metno.Forecast.Fetched` (when MET was last asked or confirmed by a 304), so a cached answer keeps its age. A negative zero is written as 0.
    `Cache-Control: private, max-age=<seconds to the entry's expiry>`.
  - **Failures:** a `metno.ErrUnavailable` → `503 unavailable` with `Retry-After` (the `*RetryError`'s wait, else 60 s), any
    other failure → `502 upstream`. Every error carries `Cache-Control: no-store`. Logs carry no coordinates.
  - **Places:** `q` trimmed, collapsed, lowercased; invalid UTF-8, a control character or more than 100 runes → `400 bad_query`;
    empty or under two letters finds nothing (`{"places":[]}`), at most 5. `near` answers `{"place":{…}}` within 50 km, else
    `{"place":null}`. Per-user rule `weather-places` (60 a minute, shared by both). Answers are `Cache-Control: no-store` (`near` carries the user's coordinates). The index loads lazily through
    `Deps.Places` (`cmd/server`: `sync.OnceValues`); a failed load answers `503 unavailable` with `Retry-After` and logs at
    Error once.
  - `Days`: a step belongs to the local day of its `At` (a 6 h amount is counted once, never split across midnight); today
    counts all its steps, the hours already gone included (metno carries them forward), and is kept with one step; days before today are not returned; any other day
    with fewer than 4 steps is dropped; `Sky` is the most significant bucket among the 08:00–20:00 local steps (all of the
    day's steps if none); values are unrounded, the handler rounds for the wire.
