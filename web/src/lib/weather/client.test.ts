import { describe, expect, it, vi } from "vitest";
import { createWeatherClient } from "./client";

const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { status: 200, ...init });

describe("weather client", () => {
  it("parses a forecast and sends rounded coordinates with the zone", async () => {
    const fetch = vi.fn().mockResolvedValue(
      json({
        days: [{ date: "2026-12-01", sky: "rain", max: 8, min: 3, precip: 6 }],
        hours: [{ t: 1764547200, sky: "hail", temp: 5, day: false }],
        updated: 1764540000,
      }),
    );
    const c = createWeatherClient({ fetch });
    const r = await c.forecast(59.9139, 10.7522, "Europe/Oslo");
    expect(fetch.mock.calls[0]![0]).toBe("/api/weather/forecast?lat=59.91&lon=10.75&tz=Europe%2FOslo");
    expect(r).toEqual({
      ok: true,
      value: {
        days: [{ date: "2026-12-01", sky: "rain", max: 8, min: 3, precip: 6 }],
        hours: [{ t: 1764547200, sky: "cloudy", temp: 5, day: false }],
        updated: 1764540000,
      },
    });
  });

  it("maps 503 with Retry-After, 429, 400, 401 and 502", async () => {
    const answer = (status: number, headers: Record<string, string> = {}) =>
      createWeatherClient({ fetch: async () => json({ error: "x" }, { status, headers }) }).forecast(1, 2, "UTC");
    expect(await answer(503, { "Retry-After": "120" })).toEqual({ ok: false, error: "unavailable", retryAfter: 120 });
    expect(await answer(429, { "Retry-After": "30" })).toEqual({ ok: false, error: "rate_limited", retryAfter: 30 });
    expect(await answer(400)).toEqual({ ok: false, error: "bad_request" });
    expect(await answer(401)).toEqual({ ok: false, error: "unauthenticated" });
    expect(await answer(502)).toEqual({ ok: false, error: "upstream" });
  });

  it("never throws: a network failure and a bad body are results", async () => {
    const down = createWeatherClient({
      fetch: async () => {
        throw new TypeError("offline");
      },
    });
    expect(await down.forecast(1, 2, "UTC")).toEqual({ ok: false, error: "network" });
    expect(await down.places("oslo")).toEqual({ ok: false, error: "network" });
    expect(await down.near(1, 2)).toEqual({ ok: false, error: "network" });
    const junk = createWeatherClient({ fetch: async () => new Response("<html>", { status: 200 }) });
    expect(await junk.forecast(1, 2, "UTC")).toEqual({ ok: false, error: "upstream" });
  });

  it("parses places and the nearest place, null included", async () => {
    const hit = { name: "Oslo", region: "Oslo", country: "NO", lat: 59.91, lon: 10.75 };
    const c = createWeatherClient({
      fetch: async (url) => (String(url).includes("/near") ? json({ place: null }) : json({ places: [hit] })),
    });
    expect(await c.places("oslo")).toEqual({ ok: true, value: [hit] });
    expect(await c.near(59.91, 10.75)).toEqual({ ok: true, value: null });
  });
});
