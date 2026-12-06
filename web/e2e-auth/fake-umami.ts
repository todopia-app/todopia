import { createServer, type Server } from "node:http";
import { FAKE_UMAMI_ORIGIN, FAKE_UMAMI_PORT } from "./stack";

// The fake Umami of the auth suite (funnel analytics spec §5.2): the `/api/send` the Go server forwards the funnel's
// pageviews and goals to (`TP_UMAMI_URL` = FAKE_UMAMI_ORIGIN). It answers 200 and records every event. No test reaches
// a real Umami.
//
// Endpoints: POST /api/send, GET /__fake/log (every event so far, as JSON). The log is shared by every worker of the
// run: a test finds its own events by its own UTM tag.

/** The website id the Go server is configured with (a test value). */
export const FAKE_UMAMI_WEBSITE = "00000000-0000-4000-8000-00000000e2e0";

export interface FakeUmamiEvent {
  userAgent: string;
  clientIp: string;
  payload: { website: string; hostname?: string; url?: string; referrer?: string; name?: string; data?: Record<string, unknown> };
}

export interface FakeUmami {
  stop(): Promise<void>;
}

export async function startFakeUmami(): Promise<FakeUmami> {
  const log: FakeUmamiEvent[] = [];
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", FAKE_UMAMI_ORIGIN);
    if (url.pathname === "/__fake/log") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return void res.end(JSON.stringify(log));
    }
    if (req.method !== "POST" || url.pathname !== "/api/send") {
      res.writeHead(404);
      return void res.end();
    }
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString("utf8")));
    req.on("end", () => {
      const parsed = JSON.parse(body) as { type: string; payload: FakeUmamiEvent["payload"] };
      log.push({ userAgent: String(req.headers["user-agent"] ?? ""), clientIp: String(req.headers["x-tp-client-ip"] ?? ""), payload: parsed.payload });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("{}");
    });
  });
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(FAKE_UMAMI_PORT, "127.0.0.1", ok);
  });
  return { stop: () => new Promise<void>((done) => server.close(() => done())) };
}

/** Every event the fake has received so far (all workers of the run). */
export async function umamiLog(): Promise<FakeUmamiEvent[]> {
  return (await (await fetch(`${FAKE_UMAMI_ORIGIN}/__fake/log`)).json()) as FakeUmamiEvent[];
}
