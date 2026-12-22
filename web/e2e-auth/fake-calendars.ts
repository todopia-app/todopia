import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { FAKE_CALENDARS_ORIGIN, FAKE_CALENDARS_PORT } from "./stack";

// The fake host of published calendars (spec 2026-12-20 §7, ADR 0084): the Go server reads every calendar link from here
// (`TP_CALENDAR_LINK_BASE`), whatever its host, by its path. A test publishes a file under a path of its own with
// `publishCalendar` and changes it the same way. It also answers for iCloud's CalDAV hosts (`TP_CALENDAR_ICLOUD_BASE`): every
// email signs in with `ICLOUD_PASSWORD` to an account of its own with one calendar, "Home", whose one item is the file at
// `icloudPath(email)`. The protocol's details are `calendars/icloud`'s own tests. No test reaches a real calendar.

export interface FakeCalendars {
  stop(): Promise<void>;
}

export async function startFakeCalendars(): Promise<FakeCalendars> {
  const files = new Map<string, string>();
  const reads = new Map<string, number>();
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", FAKE_CALENDARS_ORIGIN).pathname;
    if (String(req.headers["x-forwarded-host"] ?? "").includes("icloud.com")) return icloud(req, res, path, files);
    if (req.method === "PUT") {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        files.set(path, body);
        reads.set(path, 0);
        res.writeHead(204).end();
      });
      return;
    }
    if (req.method === "POST") return void res.end(String(reads.get(path) ?? 0));
    reads.set(path, (reads.get(path) ?? 0) + 1);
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

export const ICLOUD_PASSWORD = "abcd-efgh-ijkl-mnop";
/** Where the one item of an account's "Home" calendar is served from. */
export const icloudPath = (email: string) => `/icloud/${email}.ics`;

/** One account's CalDAV: discovery, the list of calendars, its events. Its sync tokens are never known, so every sync reads all. */
function icloud(req: IncomingMessage, res: ServerResponse, path: string, files: ReadonlyMap<string, string>): void {
  const [email = "", password] = Buffer.from(String(req.headers.authorization ?? "").replace("Basic ", ""), "base64").toString().split(/:(.*)/s);
  req.resume();
  if (password !== ICLOUD_PASSWORD) return void res.writeHead(401).end();
  if (req.method === "REPORT" && req.headers.depth === "0") return void res.writeHead(403).end();
  const home = `/${email}/calendars/`;
  const entry = (href: string, prop: string) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${prop}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  const file = (files.get(icloudPath(email)) ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const answer =
    req.method === "REPORT"
      ? entry(`${home}home/1.ics`, `<c:calendar-data>${file}</c:calendar-data>`)
      : path === "/"
        ? entry("/", `<d:current-user-principal><d:href>/${email}/principal/</d:href></d:current-user-principal>`)
        : path === `/${email}/principal/`
          ? entry(path, `<c:calendar-home-set><d:href>https://p1-caldav.icloud.com${home}</d:href></c:calendar-home-set>`)
          : path === home
            ? entry(`${home}home/`, "<d:displayname>Home</d:displayname><d:resourcetype><d:collection/><c:calendar/></d:resourcetype>")
            : entry(path, "<d:sync-token>none</d:sync-token>");
  res.writeHead(207, { "Content-Type": "application/xml" }).end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${answer}</d:multistatus>`);
}

/** Puts `body` behind `path` of every calendar link. */
export async function serveLink(path: string, body: string): Promise<void> {
  const res = await fetch(FAKE_CALENDARS_ORIGIN + path, { method: "PUT", body });
  if (!res.ok) throw new Error(`fake calendars: ${res.status}`);
}

/** How many times the server has read a calendar link since its file was last put there. */
export async function linkReads(path: string): Promise<number> {
  return Number(await (await fetch(FAKE_CALENDARS_ORIGIN + path, { method: "POST" })).text());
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
