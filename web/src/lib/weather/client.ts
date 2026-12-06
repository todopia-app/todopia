// The client of the server's weather endpoints (`api/weatherapi`, weather spec §7, §8): the forecast
// for a place, the place search and the nearest place. Not user data: a failure is shown by the
// caller or retried by the store; the UI never waits on a call. Same pattern as `sync/photos.ts`:
// never throws, every failure is a `WeatherResult`; same origin, cookies only. Temperatures are °C
// and precipitation mm on the wire and here; units are `units.ts`'s.

export type WeatherError = "unavailable" | "rate_limited" | "upstream" | "unauthenticated" | "network" | "bad_request";

export type WeatherResult<T> = { ok: true; value: T } | { ok: false; error: WeatherError; retryAfter?: number };

/** The server's condition buckets (`platform/metno`). */
export type Sky = "clear" | "partly_cloudy" | "cloudy" | "fog" | "drizzle" | "rain" | "snow" | "thunder";

/** One local day (`date` "YYYY-MM-DD" in the requested zone). */
export interface DayWeather {
  date: string;
  sky: Sky;
  max: number;
  min: number;
  /** mm */
  precip: number;
}

/** One step: `t` unix seconds, `day` the provider's day / night flag. */
export interface HourWeather {
  t: number;
  sky: Sky;
  temp: number;
  day: boolean;
}

export interface Forecast {
  days: DayWeather[];
  hours: HourWeather[];
  /** Unix seconds. */
  updated: number;
}

export interface PlaceHit {
  name: string;
  region: string;
  country: string;
  lat: number;
  lon: number;
}

export interface WeatherClientOptions {
  /** Origin (and optional path prefix) of the server; empty = the page's origin. Same origin only. */
  baseUrl?: string;
  fetch?: typeof fetch;
}

export interface WeatherClient {
  /** `signal` aborts the request (the result is then `network`). */
  forecast(lat: number, lon: number, tz: string, signal?: AbortSignal): Promise<WeatherResult<Forecast>>;
  places(q: string, signal?: AbortSignal): Promise<WeatherResult<PlaceHit[]>>;
  near(lat: number, lon: number): Promise<WeatherResult<PlaceHit | null>>;
}

const SKIES: readonly string[] = ["clear", "partly_cloudy", "cloudy", "fog", "drizzle", "rain", "snow", "thunder"];

function fail<T>(error: WeatherError, retryAfter?: number): WeatherResult<T> {
  return retryAfter === undefined ? { ok: false, error } : { ok: false, error, retryAfter };
}

/** Whole seconds from `Retry-After` (429, 503). */
function retryAfterSeconds(res: Response): number | undefined {
  const h = res.headers.get("Retry-After");
  return h !== null && /^\d+$/.test(h.trim()) ? Number(h) : undefined;
}

function failure<T>(res: Response): WeatherResult<T> {
  switch (res.status) {
    case 400:
      return fail("bad_request");
    case 401:
      return fail("unauthenticated");
    case 429:
      return fail("rate_limited", retryAfterSeconds(res));
    case 502:
      return fail("upstream");
    default:
      return fail("unavailable", res.status === 503 ? retryAfterSeconds(res) : undefined);
  }
}

const num = (v: unknown): number => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error("bad number");
  return v;
};
// An unknown bucket is cloudy (spec §5.3).
const sky = (v: unknown): Sky => (typeof v === "string" && SKIES.includes(v) ? (v as Sky) : "cloudy");
const str = (v: unknown): string => {
  if (typeof v !== "string") throw new Error("bad string");
  return v;
};

const asPlace = (p: Record<string, unknown>): PlaceHit => ({
  name: str(p.name),
  region: typeof p.region === "string" ? p.region : "",
  country: typeof p.country === "string" ? p.country : "",
  lat: num(p.lat),
  lon: num(p.lon),
});

function asForecast(body: Record<string, unknown>): Forecast {
  const days = Array.isArray(body.days) ? (body.days as Record<string, unknown>[]) : [];
  const hours = Array.isArray(body.hours) ? (body.hours as Record<string, unknown>[]) : [];
  return {
    days: days.map((d) => ({
      date: str(d.date),
      sky: sky(d.sky),
      max: num(d.max),
      min: num(d.min),
      precip: typeof d.precip === "number" ? d.precip : 0,
    })),
    hours: hours.map((h) => ({ t: num(h.t), sky: sky(h.sky), temp: num(h.temp), day: h.day === true })),
    updated: num(body.updated),
  };
}

/** A typed `fetch` client for the weather endpoints. Never throws: every failure is a `WeatherResult`. */
export function createWeatherClient(o: WeatherClientOptions = {}): WeatherClient {
  const base = (o.baseUrl ?? "").replace(/\/+$/, "") + "/api/weather";
  const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));

  async function get<T>(path: string, parse: (body: Record<string, unknown>) => T, signal?: AbortSignal): Promise<WeatherResult<T>> {
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, { credentials: "same-origin", ...(signal ? { signal } : {}) });
    } catch {
      return fail("network");
    }
    if (!res.ok) return failure(res);
    try {
      return { ok: true, value: parse((await res.json()) as Record<string, unknown>) };
    } catch {
      return fail("upstream");
    }
  }

  const q = encodeURIComponent;
  return {
    forecast: (lat, lon, tz, signal) =>
      get(`/forecast?lat=${lat.toFixed(2)}&lon=${lon.toFixed(2)}&tz=${q(tz)}`, asForecast, signal),
    places: (text, signal) =>
      get(
        `/places?q=${q(text)}`,
        (b) => {
          if (!Array.isArray(b.places)) throw new Error("bad body");
          return (b.places as Record<string, unknown>[]).map(asPlace);
        },
        signal,
      ),
    near: (lat, lon) =>
      get(`/places/near?lat=${lat.toFixed(2)}&lon=${lon.toFixed(2)}`, (b) =>
        b.place === null || b.place === undefined ? null : asPlace(b.place as Record<string, unknown>),
      ),
  };
}
