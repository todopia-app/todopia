# ADR 0057 — The app shell budget is 193 KB gz (weather)

- **Status:** Accepted (controller ruling; the owner can revert; the limit in `web/.size-limit.json` is 193 KB). Written as 0055 against ADR 0054's 186 KB; renumbered 0057 and re-measured after merging `main` (hide the
  night, [ADR 0055](0055-shell-budget-hide-night.md), 191 KB). Amends
  [ADR 0055](0055-shell-budget-hide-night.md) (191 KB) and §12.1 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** the [weather spec](../specs/2026-11-30-weather-design.md), `feature/weather`.

## Context

Weather adds three synced settings (`user_settings.weather / weather_place / temperature_unit`, proto 34–38), their
commands (`settings.weather`, `settings.temperatureUnit`, `weather.setPlace`, `settings.weatherPlace`) and model
(`preferences`), which the shell must have: a preference is read at the first frame and a command is registered at
start. Measured with `size-limit` after `pnpm build`:

| Step | App shell |
|---|---|
| `main` (hide the night, ADR 0055) | 190.63 KB |
| `main` merged into `feature/weather` | **192.25 KB** (1.25 KB over 191 KB) |

(Before the merge the weather's own cost was 1.71 KB: 185.0 → 186.71 KB. The forecast's cache key lives in its own
import-free module `weather/cache-key.ts`, so the account wipe does not pull the weather barrel into the shell; with
the barrel import the shell was 1.9 KB larger.)

What is in the shell: the generated proto of the settings and the settings commands and model (task 6), plus about
95 B of chunk seams in `Calendar` / `DayColumn` (the dynamic import of the weather chunk and its slots).

What is not: the weather UI (the chip, the hourly marks, the forecast store) is a lazy chunk (`weather`, budget
4 KB, 3.34 KB measured) loaded only while the weather is on with a place; Settings → Weather is a lazy section; the
forecast client is its own chunk (`forecast-client`, budget 1 KB, 940 B) shared by the two. With the weather off the
shell loads none of it.

## Decision

1. **The app shell budget is 193 KB gz** (`web/.size-limit.json` "app shell"), enforced by `make check` as before.
2. **The lazy-chunk discipline stays** (ADRs 0019 to 0055, unchanged).
3. The weather client has a fixed chunk name, `forecast-client`, so that it stays out of the `client-*.js` glob of the
   "attachments effects" budget (the blob client).

## Consequences

- About 0.75 KB of shell headroom.
