import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Forecast, WeatherClient, WeatherResult } from "./client";
import { createWeatherStore } from "./store.svelte";

const KEY = "tp.weather.v1";
const HOUR = 3600_000;
const OSLO = { lat: 59.9139, lon: 10.7522 };

const T0 = 1_000_000_000_000;
function forecast(max = 8, hours: Forecast["hours"] = [], updated = T0 / 1000): Forecast {
  return { days: [{ date: "2026-12-01", sky: "rain", max, min: 3, precip: 0 }], hours, updated };
}

function fakeClient(...answers: WeatherResult<Forecast>[]) {
  const forecastFn = vi.fn(async () => answers.shift() ?? ({ ok: false, error: "network" } as WeatherResult<Forecast>));
  const client = { forecast: forecastFn, places: vi.fn(), near: vi.fn() } as unknown as WeatherClient;
  return { client, forecastFn };
}

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, v),
  };
}

const flush = () => vi.advanceTimersByTimeAsync(0);
const cached = (storage: Storage, at: number, f = forecast(), key = "59.91,10.75,Europe/Oslo") =>
  storage.setItem(KEY, JSON.stringify({ key, at, forecast: f }));

describe("weather store", () => {
  let clock = T0;
  const now = () => clock;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
    clock = T0;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("paints from the cache synchronously on use", () => {
    const storage = memoryStorage();
    cached(storage, clock - 30 * 60_000, forecast(12));
    const { client } = fakeClient();
    const store = createWeatherStore({ client, storage, now });
    store.use(OSLO, "Europe/Oslo");
    expect(store.day("2026-12-01")?.max).toBe(12);
    store.dispose();
  });

  it("fetches when there is no cache, stores the result and does not refetch while it is fresh", async () => {
    const storage = memoryStorage();
    const { client, forecastFn } = fakeClient({ ok: true, value: forecast(9) });
    const store = createWeatherStore({ client, storage, now });
    store.use(OSLO, "Europe/Oslo");
    expect(store.day("2026-12-01")).toBeUndefined();
    await flush();
    expect(forecastFn).toHaveBeenCalledWith(OSLO.lat, OSLO.lon, "Europe/Oslo", expect.anything());
    expect(store.day("2026-12-01")?.max).toBe(9);
    expect(JSON.parse(storage.getItem(KEY)!).key).toBe("59.91,10.75,Europe/Oslo");

    const second = createWeatherStore({ client, storage, now });
    second.use(OSLO, "Europe/Oslo");
    await flush();
    expect(forecastFn).toHaveBeenCalledTimes(1);
    store.dispose();
    second.dispose();
  });

  it("refreshes a cache older than 1 h in the background and keeps showing it meanwhile", async () => {
    const storage = memoryStorage();
    cached(storage, clock - 2 * HOUR, forecast(1));
    const { client, forecastFn } = fakeClient({ ok: true, value: forecast(2) });
    const store = createWeatherStore({ client, storage, now });
    store.use(OSLO, "Europe/Oslo");
    expect(store.day("2026-12-01")?.max).toBe(1);
    await flush();
    expect(forecastFn).toHaveBeenCalledTimes(1);
    expect(store.day("2026-12-01")?.max).toBe(2);
    store.dispose();
  });

  it("a cache older than 12 h is not shown", async () => {
    const storage = memoryStorage();
    cached(storage, clock - 13 * HOUR, forecast(1));
    const { client } = fakeClient();
    const store = createWeatherStore({ client, storage, now });
    store.use(OSLO, "Europe/Oslo");
    expect(store.day("2026-12-01")).toBeUndefined();
    await flush();
    store.dispose();
  });

  it("while refreshes keep failing the forecast disappears at 12 h of data age, and a later success shows it again", async () => {
    const storage = memoryStorage();
    cached(storage, clock - 2 * HOUR, forecast(1));
    let ok = false;
    const forecastFn = vi.fn(async () => (ok ? ({ ok: true, value: forecast(5, [], clock / 1000) } as WeatherResult<Forecast>) : ({ ok: false, error: "network" } as WeatherResult<Forecast>)));
    const client = { forecast: forecastFn, places: vi.fn(), near: vi.fn() } as unknown as WeatherClient;
    const store = createWeatherStore({ client, storage, now });
    store.use(OSLO, "Europe/Oslo");
    const advance = async (ms: number) => {
      clock += ms;
      await vi.advanceTimersByTimeAsync(ms);
    };
    await advance(10 * HOUR - 1);
    expect(store.day("2026-12-01")?.max).toBe(1);
    await advance(1);
    expect(store.day("2026-12-01")).toBeUndefined();
    expect(store.hours("2026-12-01")).toEqual([]);
    ok = true;
    await advance(HOUR);
    expect(store.day("2026-12-01")?.max).toBe(5);
    store.dispose();
  });

  it("a visible page drops an expired forecast at once, though the timers slept", async () => {
    const storage = memoryStorage();
    cached(storage, clock - 2 * HOUR, forecast(1));
    const { client } = fakeClient();
    const store = createWeatherStore({ client, storage, now });
    store.use(OSLO, "Europe/Oslo");
    await flush();
    clock += 11 * HOUR; // the clock moved with no timer firing (a sleeping laptop)
    document.dispatchEvent(new Event("visibilitychange"));
    expect(store.day("2026-12-01")).toBeUndefined();
    store.dispose();
  });

  it("shows nothing for a day before today in the store's zone, though the forecast still holds it", () => {
    const storage = memoryStorage();
    const f: Forecast = {
      days: [
        { date: "2001-09-08", sky: "rain", max: 1, min: 0, precip: 0 },
        { date: "2001-09-09", sky: "rain", max: 2, min: 0, precip: 0 },
      ],
      hours: [{ t: Date.UTC(2001, 8, 8, 12) / 1000, sky: "clear", temp: 1, day: true }],
      updated: T0 / 1000,
    };
    cached(storage, clock, f);
    const { client } = fakeClient();
    const store = createWeatherStore({ client, storage, now });
    store.use(OSLO, "Europe/Oslo");
    expect(store.day("2001-09-08")).toBeUndefined();
    expect(store.hours("2001-09-08")).toEqual([]);
    expect(store.day("2001-09-09")?.max).toBe(2);
    store.dispose();
  });

  it("a failed refresh keeps the cached forecast", async () => {
    const storage = memoryStorage();
    cached(storage, clock - 2 * HOUR, forecast(1));
    const { client } = fakeClient({ ok: false, error: "network" });
    const store = createWeatherStore({ client, storage, now });
    store.use(OSLO, "Europe/Oslo");
    await flush();
    expect(store.day("2026-12-01")?.max).toBe(1);
    store.dispose();
  });

  it("refresh backs off (1 min, doubling, capped at 1 h) and honours Retry-After", async () => {
    const storage = memoryStorage();
    const fail = { ok: false, error: "network" } as const;
    const { client, forecastFn } = fakeClient(fail, fail, { ok: false, error: "rate_limited", retryAfter: 600 }, { ok: true, value: forecast() });
    const store = createWeatherStore({ client, storage, now });
    store.use(OSLO, "Europe/Oslo");
    await flush();
    expect(forecastFn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(forecastFn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000); // 1 min
    expect(forecastFn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(119_000);
    expect(forecastFn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1_000); // then 2 min
    expect(forecastFn).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(599_000); // Retry-After 600 s beats the 4 min backoff
    expect(forecastFn).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(forecastFn).toHaveBeenCalledTimes(4);
    expect(store.day("2026-12-01")).toBeDefined();
    store.dispose();
  });

  it("a zone change hides the old forecast and refetches", async () => {
    const storage = memoryStorage();
    const { client, forecastFn } = fakeClient({ ok: true, value: forecast(8) }, { ok: true, value: forecast(5) });
    const store = createWeatherStore({ client, storage, now });
    store.use(OSLO, "Europe/Oslo");
    await flush();
    expect(store.day("2026-12-01")?.max).toBe(8);
    store.use(OSLO, "Europe/London");
    expect(store.day("2026-12-01")).toBeUndefined();
    await flush();
    expect(forecastFn).toHaveBeenCalledTimes(2);
    expect(store.day("2026-12-01")?.max).toBe(5);
    store.dispose();
  });

  it("a place change drops the old forecast immediately, a late answer for the old place is ignored", async () => {
    const storage = memoryStorage();
    let release!: (r: WeatherResult<Forecast>) => void;
    const forecastFn = vi.fn(() => new Promise<WeatherResult<Forecast>>((res) => (release = res)));
    const client = { forecast: forecastFn, places: vi.fn(), near: vi.fn() } as unknown as WeatherClient;
    const store = createWeatherStore({ client, storage, now });
    store.use(OSLO, "Europe/Oslo");
    const lateOslo = release;
    store.use({ lat: 51.5, lon: -0.12 }, "Europe/Oslo");
    expect(store.day("2026-12-01")).toBeUndefined();
    lateOslo({ ok: true, value: forecast(99) });
    await flush();
    expect(store.day("2026-12-01")).toBeUndefined();
    release({ ok: true, value: forecast(4) });
    await flush();
    expect(store.day("2026-12-01")?.max).toBe(4);
    store.dispose();
  });

  it("use(null) shows nothing and fetches nothing", async () => {
    const storage = memoryStorage();
    cached(storage, clock);
    const { client, forecastFn } = fakeClient();
    const store = createWeatherStore({ client, storage, now });
    store.use(OSLO, "Europe/Oslo");
    store.use(null, "Europe/Oslo");
    expect(store.day("2026-12-01")).toBeUndefined();
    await vi.advanceTimersByTimeAsync(3 * HOUR);
    expect(forecastFn).not.toHaveBeenCalled();
    store.dispose();
  });

  it("hours(date) splits by the zone", () => {
    const storage = memoryStorage();
    // 2026-12-01 23:30 UTC = 2026-12-02 00:30 in Oslo (UTC+1)
    const t = Date.UTC(2026, 11, 1, 23, 30) / 1000;
    const hours = [
      { t: t - 3600, sky: "clear" as const, temp: 1, day: false },
      { t, sky: "clear" as const, temp: 2, day: false },
    ];
    cached(storage, clock, forecast(8, hours), "59.91,10.75,Europe/Oslo");
    cached(storage, clock, forecast(8, hours), "59.91,10.75,UTC");
    const { client } = fakeClient();
    const store = createWeatherStore({ client, storage, now });
    store.use(OSLO, "UTC");
    expect(store.hours("2026-12-01").map((h) => h.temp)).toEqual([1, 2]);
    expect(store.hours("2026-12-02")).toEqual([]);
    store.dispose();

    cached(storage, clock, forecast(8, hours), "59.91,10.75,Europe/Oslo");
    const oslo = createWeatherStore({ client, storage, now });
    oslo.use(OSLO, "Europe/Oslo");
    expect(oslo.hours("2026-12-01").map((h) => h.temp)).toEqual([1]);
    expect(oslo.hours("2026-12-02").map((h) => h.temp)).toEqual([2]);
    oslo.dispose();
  });

  it("the 12 h limit measures the data's age: a fresh entry of an old forecast is not shown", async () => {
    const storage = memoryStorage();
    cached(storage, clock, forecast(1, [], (clock - 13 * HOUR) / 1000));
    const { client } = fakeClient();
    const store = createWeatherStore({ client, storage, now });
    store.use(OSLO, "Europe/Oslo");
    expect(store.day("2026-12-01")).toBeUndefined();
    await flush();
    store.dispose();
  });

  it("a cache from the future (the clock moved back) is not shown and is refreshed", async () => {
    const storage = memoryStorage();
    cached(storage, clock + 5 * HOUR, forecast(1));
    const { client, forecastFn } = fakeClient({ ok: true, value: forecast(2) });
    const store = createWeatherStore({ client, storage, now });
    store.use(OSLO, "Europe/Oslo");
    expect(store.day("2026-12-01")).toBeUndefined();
    await flush();
    expect(forecastFn).toHaveBeenCalledTimes(1);
    expect(store.day("2026-12-01")?.max).toBe(2);
    store.dispose();
  });

  it("a huge Retry-After is clamped to 1 h", async () => {
    const storage = memoryStorage();
    const { client, forecastFn } = fakeClient({ ok: false, error: "rate_limited", retryAfter: 86_400 }, { ok: true, value: forecast() });
    const store = createWeatherStore({ client, storage, now });
    store.use(OSLO, "Europe/Oslo");
    await flush();
    await vi.advanceTimersByTimeAsync(HOUR - 1000);
    expect(forecastFn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(forecastFn).toHaveBeenCalledTimes(2);
    store.dispose();
  });

  it("refreshes hourly even when a response takes time (no skipped hour)", async () => {
    const storage = memoryStorage();
    const forecastFn = vi.fn(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
      clock += 20_000;
      return { ok: true, value: forecast() } as WeatherResult<Forecast>;
    });
    const client = { forecast: forecastFn, places: vi.fn(), near: vi.fn() } as unknown as WeatherClient;
    const store = createWeatherStore({ client, storage, now });
    store.use(OSLO, "Europe/Oslo");
    await flush();
    expect(forecastFn).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 13; i++) {
      clock += 5 * 60_000;
      await vi.advanceTimersByTimeAsync(5 * 60_000);
    }
    expect(forecastFn).toHaveBeenCalledTimes(2); // 65 min after the first fetch, not 2 h
    store.dispose();
  });

  it("refreshes hourly and when the page becomes visible again, and dispose stops both", async () => {
    const storage = memoryStorage();
    const ok = (): WeatherResult<Forecast> => ({ ok: true, value: forecast() });
    const { client, forecastFn } = fakeClient(ok(), ok(), ok(), ok());
    const store = createWeatherStore({ client, storage, now });
    store.use(OSLO, "Europe/Oslo");
    await flush();
    expect(forecastFn).toHaveBeenCalledTimes(1);
    clock += HOUR;
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(forecastFn).toHaveBeenCalledTimes(2);
    clock += 2 * HOUR;
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();
    expect(forecastFn).toHaveBeenCalledTimes(3);
    store.dispose();
    clock += 5 * HOUR;
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(5 * HOUR);
    expect(forecastFn).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("storage failures and a corrupt entry never throw: warned once, the entry is absent", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const storage = memoryStorage();
    storage.setItem(KEY, "{not json");
    storage.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
    const { client } = fakeClient({ ok: true, value: forecast(7) }, { ok: true, value: forecast(6) });
    const store = createWeatherStore({ client, storage, now });
    store.use(OSLO, "Europe/Oslo");
    expect(store.day("2026-12-01")).toBeUndefined();
    await flush();
    expect(store.day("2026-12-01")?.max).toBe(7);
    store.use(OSLO, "Europe/London");
    await flush();
    expect(warn).toHaveBeenCalledTimes(1); // the read and every write: reported once
    store.dispose();
    warn.mockRestore();
  });
});
