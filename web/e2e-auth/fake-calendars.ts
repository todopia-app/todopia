import { createServer, type Server } from "node:http";
import { FAKE_CALENDARS_ORIGIN, FAKE_CALENDARS_PORT } from "./stack";

// The fake host of published calendars (spec 2026-12-20 §7, ADR 0084): the Go server reads every calendar link from here
// (`TP_CALENDAR_LINK_BASE`), whatever its host, by its path. A test publishes a file under a path of its own with
// `publishCalendar` and changes it the same way. No test reaches a real calendar.

export interface FakeCalendars {
  stop(): Promise<void>;
}

export async function startFakeCalendars(): Promise<FakeCalendars> {
  const files = new Map<string, string>();
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", FAKE_CALENDARS_ORIGIN).pathname;
    if (req.method === "PUT") {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        files.set(path, body);
        res.writeHead(204).end();
      });
      return;
    }
    const file = files.get(path);
    if (file === undefined) return void res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": file.startsWith("BEGIN:") ? "text/calendar" : "text/html" }).end(file);
  });
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(FAKE_CALENDARS_PORT, "127.0.0.1", ok);
  });
  return { stop: () => new Promise<void>((done) => server.close(() => done())) };
}

/** Puts `body` behind `path` of every calendar link. */
export async function serveLink(path: string, body: string): Promise<void> {
  const res = await fetch(FAKE_CALENDARS_ORIGIN + path, { method: "PUT", body });
  if (!res.ok) throw new Error(`fake calendars: ${res.status}`);
}

export interface FakeEvent {
  uid: string;
  title: string;
  /** Local ISO minutes in `zone` ("2026-12-21T10:00"), half an hour long. */
  start: string;
}

/** A calendar as Outlook publishes it: Windows' name of its zone, CRLF lines. */
export function publishCalendar(path: string, name: string, events: readonly FakeEvent[]): Promise<void> {
  const stamp = (iso: string, plus = 0) => {
    const t = new Date(`${iso}:00Z`);
    t.setUTCMinutes(t.getUTCMinutes() + plus);
    return t.toISOString().replace(/[-:]/g, "").slice(0, 15);
  };
  const zone = ";TZID=GMT Standard Time:";
  const lines = [
    "BEGIN:VCALENDAR",
    "PRODID:-//Microsoft Corporation//Outlook 16.0 MIMEDIR//EN",
    "VERSION:2.0",
    `X-WR-CALNAME:${name}`,
    ...events.flatMap((e) => ["BEGIN:VEVENT", `UID:${e.uid}`, `SUMMARY:${e.title}`, `DTSTART${zone}${stamp(e.start)}`, `DTEND${zone}${stamp(e.start, 30)}`, "X-MICROSOFT-CDO-BUSYSTATUS:BUSY", "END:VEVENT"]),
    "END:VCALENDAR",
    "",
  ];
  return serveLink(path, lines.join("\r\n"));
}
