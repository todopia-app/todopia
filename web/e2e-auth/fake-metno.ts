import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FAKE_METNO_ORIGIN, FAKE_METNO_PORT } from "./stack";

// The fake MET Norway of the auth suite (weather spec §9): the Locationforecast API the Go server calls
// (`TP_METNO_BASE_URL` = FAKE_METNO_ORIGIN + "/weatherapi"). `e2e/fixtures/weather/compact.json` is the response's envelope; its
// time steps are made at request time from "now" (hourly for 60 hours, then 6-hourly to ten days), so the forecast
// covers today whatever the date of the run. A fixed `Expires` an hour ahead. No test reaches api.met.no.
//
// Endpoints: GET /weatherapi/locationforecast/2.0/compact (`lat`, `lon`), GET /__fake/log (every request so far, as
// JSON). The log is shared by every worker of the run: a test reads it by its own point.

const template = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../e2e/fixtures/weather/compact.json"), "utf8");

export interface FakeMetnoRequest {
  path: string;
  query: Record<string, string>;
  userAgent: string;
}

const HOUR = 3_600_000;
const SYMBOLS = ["clearsky_day", "partlycloudy_day", "cloudy", "lightrain", "rain", "lightsnow"];

/** The response body for `now`: the fixture's envelope with generated steps. */
export function forecastAt(now: number): string {
  const start = Math.floor(now / HOUR) * HOUR;
  const timeseries: unknown[] = [];
  for (let i = 0; i < 60 + 30; i++) {
    const t = i < 60 ? start + i * HOUR : start + 60 * HOUR + (i - 60) * 6 * HOUR;
    const next = i < 60 ? "next_1_hours" : "next_6_hours";
    timeseries.push({
      time: new Date(t).toISOString().replace(".000Z", "Z"),
      data: {
        instant: { details: { air_temperature: 4 + (i % 12) - (i % 5) } },
        [next]: { summary: { symbol_code: SYMBOLS[i % SYMBOLS.length] }, details: { precipitation_amount: (i % 4) * 0.5 } },
      },
    });
  }
  const body = JSON.parse(template) as { properties: { meta: { updated_at: string }; timeseries: unknown } };
  body.properties.meta.updated_at = new Date(start).toISOString().replace(".000Z", "Z");
  body.properties.timeseries = timeseries;
  return JSON.stringify(body);
}

export interface FakeMetno {
  stop(): Promise<void>;
}

export async function startFakeMetno(): Promise<FakeMetno> {
  const log: FakeMetnoRequest[] = [];
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", FAKE_METNO_ORIGIN);
    if (url.pathname === "/__fake/log") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return void res.end(JSON.stringify(log));
    }
    log.push({ path: url.pathname, query: Object.fromEntries(url.searchParams), userAgent: String(req.headers["user-agent"] ?? "") });
    if (url.pathname !== "/weatherapi/locationforecast/2.0/compact") {
      res.writeHead(404, { "Content-Type": "application/json" });
      return void res.end("{}");
    }
    const now = Date.now();
    res.writeHead(200, {
      "Content-Type": "application/json",
      Expires: new Date(now + HOUR).toUTCString(),
      "Last-Modified": new Date(now).toUTCString(),
    });
    res.end(forecastAt(now));
  });
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(FAKE_METNO_PORT, "127.0.0.1", ok);
  });
  return { stop: () => new Promise<void>((done) => server.close(() => done())) };
}

/** Every request the fake has seen so far (all workers of the run). */
export async function metnoLog(): Promise<FakeMetnoRequest[]> {
  return (await (await fetch(`${FAKE_METNO_ORIGIN}/__fake/log`)).json()) as FakeMetnoRequest[];
}
