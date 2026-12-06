// The weather store (weather spec §8, §9): the forecast of the one place the calendar shows, cached
// on the device and refreshed in the background. The UI reads `day` / `hours` synchronously and never
// waits on the network. One localStorage entry (`tp.weather.v1`) holds the last forecast with the
// (lat, lon, zone) it is for; the cache is read in `use`, so a reload paints on the first frame. It
// is shown while younger than 12 h and refreshed when older than 1 h: on `use`, when the page becomes
// visible and hourly. A failed refresh keeps what is shown and retries with a backoff (1 min, doubling,
// capped at 1 h; the server's `Retry-After` honoured). A re-key shows nothing until the new key's
// cache or fetch arrives, and a late answer for an old key is dropped.
import { epochDayOfIso, wallClock } from "../core/time";
import { WEATHER_CACHE_KEY } from "./cache-key";
import type { DayWeather, Forecast, HourWeather, WeatherClient } from "./client";

const HOUR = 3_600_000;
const SHOW_MAX_AGE = 12 * HOUR;
const REFRESH_AFTER = HOUR;
// The refresh check runs often and refreshes only a stale forecast, so a response's latency never
// skips an hour.
const TICK = 5 * 60_000;
const BACKOFF_FIRST = 60_000;
const BACKOFF_CAP = HOUR;

interface Entry {
  key: string;
  /** When this device fetched the forecast (ms). */
  at: number;
  forecast: Forecast;
}

export interface WeatherStoreOptions {
  client: WeatherClient;
  storage: Storage;
  now?: () => number;
}

export interface WeatherStore {
  /** Re-keys the store; `null` shows nothing. The cache paints synchronously, a stale one refreshes. */
  use(place: { lat: number; lon: number } | null, zone: string): void;
  /** Reactive: the day's forecast (`date` "YYYY-MM-DD"), undefined when there is none. */
  day(date: string): DayWeather | undefined;
  /** Reactive: the steps whose instant falls on `date` in the store's zone, in time order. */
  hours(date: string): HourWeather[];
  /** Clears every timer and listener, and aborts the request in flight. */
  dispose(): void;
}

const isEntry = (v: unknown): v is Entry => {
  const e = v as Entry | null;
  return (
    typeof e === "object" &&
    e !== null &&
    typeof e.key === "string" &&
    typeof e.at === "number" &&
    typeof e.forecast === "object" &&
    e.forecast !== null &&
    Array.isArray(e.forecast.days) &&
    Array.isArray(e.forecast.hours)
  );
};

export function createWeatherStore(o: WeatherStoreOptions): WeatherStore {
  const now = o.now ?? Date.now;
  let forecast = $state.raw<Forecast | null>(null);
  let zone = $state("UTC");
  // The maps are built once per forecast inside a derived and never mutated after: plain Maps.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const days = $derived(new Map((forecast?.days ?? []).map((d) => [d.date, d])));
  const hoursByDay = $derived.by(() => {
    const m = new Map<number, HourWeather[]>(); // eslint-disable-line svelte/prefer-svelte-reactivity -- see above
    for (const h of forecast?.hours ?? []) {
      const { day } = wallClock(h.t * 1000, zone);
      const list = m.get(day);
      if (list) list.push(h);
      else m.set(day, [h]);
    }
    return m;
  });

  let key: string | null = null;
  let place: { lat: number; lon: number } | null = null;
  let fetchedAt = 0;
  let abort: AbortController | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let hourly: ReturnType<typeof setInterval> | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let backoff = BACKOFF_FIRST;
  let warned = false;
  let listening = false;

  // Storage is a seam: quota, private mode and a corrupt entry are reported once and never thrown.
  const warnOnce = (what: string, e: unknown) => {
    if (warned) return;
    warned = true;
    console.warn(`weather: ${what}`, e);
  };

  function readCache(k: string): Entry | undefined {
    try {
      const raw = o.storage.getItem(WEATHER_CACHE_KEY);
      if (raw === null) return undefined;
      const e: unknown = JSON.parse(raw);
      if (!isEntry(e)) throw new Error("bad entry");
      return e.key === k ? e : undefined;
    } catch (e) {
      warnOnce("the cached forecast cannot be read", e);
      return undefined;
    }
  }

  function writeCache(entry: Entry) {
    try {
      o.storage.setItem(WEATHER_CACHE_KEY, JSON.stringify(entry));
    } catch (e) {
      warnOnce("the forecast cannot be cached", e);
    }
  }

  function stopRetry() {
    if (retry !== undefined) clearTimeout(retry);
    retry = undefined;
  }

  // The show limit (spec §2, §8) holds while the page stays open: a forecast whose data is 12 h old leaves
  // the screen even when every refresh fails. A timer fires at the limit; a visible page and the tick re-check
  // it, since timers sleep with the machine.
  const dataAge = () => (forecast === null ? 0 : now() - Math.min(fetchedAt, forecast.updated * 1000));
  function dropExpired() {
    if (forecast !== null && dataAge() >= SHOW_MAX_AGE) forecast = null;
  }
  function armExpiry() {
    if (expiry !== undefined) clearTimeout(expiry);
    expiry = undefined;
    if (forecast === null) return;
    expiry = setTimeout(() => {
      expiry = undefined;
      dropExpired();
    }, Math.max(SHOW_MAX_AGE - dataAge(), 0));
  }

  function stopWork() {
    stopRetry();
    abort?.abort();
    abort = undefined;
    backoff = BACKOFF_FIRST;
  }

  async function refresh() {
    if (key === null || place === null || abort !== undefined) return;
    stopRetry();
    const mine = key;
    const ctl = new AbortController();
    abort = ctl;
    const r = await o.client.forecast(place.lat, place.lon, zone, ctl.signal);
    if (abort !== ctl) return; // re-keyed or disposed meanwhile
    abort = undefined;
    if (r.ok) {
      backoff = BACKOFF_FIRST;
      fetchedAt = now();
      forecast = r.value;
      armExpiry();
      writeCache({ key: mine, at: fetchedAt, forecast: r.value });
      return;
    }
    dropExpired();
    const wait = Math.min(Math.max(backoff, (r.retryAfter ?? 0) * 1000), BACKOFF_CAP);
    backoff = Math.min(backoff * 2, BACKOFF_CAP);
    retry = setTimeout(() => void refresh(), wait);
  }

  // A fetch time in the future (the clock moved back) is stale too.
  const stale = () => forecast === null || fetchedAt > now() || now() - fetchedAt >= REFRESH_AFTER;

  // A day before today in the calendar's zone shows nothing, though the cached forecast may still hold it (spec §2).
  const isPast = (epochDay: number) => epochDay < wallClock(now(), zone).day;

  function onVisible() {
    dropExpired();
    if (document.visibilityState === "visible" && key !== null && retry === undefined && stale()) void refresh();
  }

  function stopSchedule() {
    if (hourly !== undefined) clearInterval(hourly);
    hourly = undefined;
    if (listening) document.removeEventListener("visibilitychange", onVisible);
    listening = false;
  }

  return {
    use(p, z) {
      const next = p === null ? null : `${p.lat.toFixed(2)},${p.lon.toFixed(2)},${z}`;
      if (next === key && next !== null) return;
      stopWork();
      key = next;
      place = p;
      zone = z;
      forecast = null;
      fetchedAt = 0;
      armExpiry();
      if (key === null) {
        stopSchedule();
        return;
      }
      const cached = readCache(key);
      // The show limit measures the data's age (a forecast our server fetched long ago is not fresh);
      // the refresh rule uses the device's fetch time. A cache from the future is not shown.
      const t = now();
      if (cached !== undefined && cached.at <= t && t - Math.min(cached.at, cached.forecast.updated * 1000) < SHOW_MAX_AGE) {
        forecast = cached.forecast;
        fetchedAt = cached.at;
        armExpiry();
      }
      if (hourly === undefined) {
        hourly = setInterval(() => {
          dropExpired();
          if (retry === undefined && stale()) void refresh();
        }, TICK);
      }
      if (!listening && typeof document !== "undefined") {
        document.addEventListener("visibilitychange", onVisible);
        listening = true;
      }
      if (stale()) void refresh();
    },
    day(date) {
      const n = epochDayOfIso(date);
      return n === undefined || isPast(n) ? undefined : days.get(date);
    },
    hours(date) {
      const n = epochDayOfIso(date);
      return n === undefined || isPast(n) ? [] : (hoursByDay.get(n) ?? []);
    },
    dispose() {
      if (expiry !== undefined) clearTimeout(expiry);
      expiry = undefined;
      stopWork();
      stopSchedule();
      key = null;
      place = null;
    },
  };
}
