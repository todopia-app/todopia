import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { FAKE_MICROSOFT_ORIGIN, FAKE_MICROSOFT_PORT } from "./stack";

// The fake Microsoft of the auth suite (Microsoft To Do import spec §9): the sign-in the browser is sent to
// (`TP_MICROSOFT_AUTH_BASE` = FAKE_MICROSOFT_ORIGIN + "/auth"), a page with "Accept" and "Cancel", and the Graph the Go
// server reads (`TP_MICROSOFT_GRAPH_BASE` = … + "/graph"): two lists and a shared one, pages of two tasks. It keeps
// nothing of one test that another could meet. No test reaches login.microsoftonline.com or graph.microsoft.com.

export const FAKE_MICROSOFT_ID = "e2e-app";
export const FAKE_MICROSOFT_SECRET = "e2e-secret";

const DAY = 86_400_000;
const utc = (t: number) => ({ dateTime: new Date(t).toISOString().replace("Z", "0000"), timeZone: "UTC" });

/** The account: Microsoft's shapes, its dates around `now` (a due date is the midnight of its day). */
function account(now: number) {
  const today = Math.floor(now / DAY) * DAY;
  const made = new Date(today - 10 * DAY).toISOString();
  const task = (id: string, title: string, more: object = {}) => ({
    id, title, status: "notStarted", importance: "normal", isReminderOn: false, createdDateTime: made, lastModifiedDateTime: made, body: { content: "", contentType: "text" }, ...more,
  });
  return {
    lists: [
      { id: "inbox", displayName: "Tasks", isOwner: true, isShared: false, wellknownListName: "defaultList" },
      { id: "home", displayName: "Home repairs", isOwner: true, isShared: true, wellknownListName: "none" },
      { id: "flagged", displayName: "Flagged email", isOwner: true, isShared: false, wellknownListName: "flaggedEmails" },
    ],
    tasks: {
      inbox: [
        task("t1", "Renew the passport", { importance: "high", dueDateTime: utc(today), categories: ["Papers"], checklistItems: [{ id: "c1", displayName: "Take photos", isChecked: true }, { id: "c2", displayName: "Book a visit", isChecked: false }] }),
        task("t2", "Water the plants", { dueDateTime: utc(today), recurrence: { pattern: { type: "daily", interval: 2 }, range: { type: "noEnd" } } }),
        task("t3", "Pay the rent", { status: "completed", completedDateTime: utc(today - DAY), lastModifiedDateTime: new Date(today - DAY / 2).toISOString() }),
      ],
      home: [task("t4", "Fix the door", { hasAttachments: true })],
    } as Record<string, object[]>,
  };
}

export async function startFakeMicrosoft(): Promise<{ stop(): Promise<void> }> {
  const challenges = new Map<string, string>(); // code → PKCE challenge
  let n = 0;
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", FAKE_MICROSOFT_ORIGIN);
    const json = (status: number, body: unknown) => void res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    if (url.pathname === "/auth/authorize") {
      const q = url.searchParams;
      const code = `code-${++n}`;
      challenges.set(code, q.get("code_challenge") ?? "");
      const back = (more: Record<string, string>) => `${q.get("redirect_uri")}?${new URLSearchParams({ state: q.get("state") ?? "", ...more })}`.replaceAll("&", "&amp;");
      res.writeHead(200, { "Content-Type": "text/html" });
      return void res.end(`<h1>Let this app access your info?</h1><p>${q.get("scope")}</p><a href="${back({ code })}">Accept</a> <a href="${back({ error: "access_denied" })}">Cancel</a>`);
    }
    if (url.pathname === "/auth/token") {
      let body = "";
      req.on("data", (d: Buffer) => (body += d.toString()));
      req.on("end", () => {
        const f = new URLSearchParams(body);
        const known = challenges.get(f.get("code") ?? "");
        challenges.delete(f.get("code") ?? "");
        const proof = createHash("sha256").update(f.get("code_verifier") ?? "").digest("base64url");
        if (f.get("client_id") !== FAKE_MICROSOFT_ID || f.get("client_secret") !== FAKE_MICROSOFT_SECRET) return json(401, { error: "invalid_client" });
        if (known !== proof) return json(400, { error: "invalid_grant" });
        json(200, { token_type: "Bearer", scope: "Tasks.Read", expires_in: 3600, access_token: "fake-token" });
      });
      return;
    }
    if (req.headers.authorization !== "Bearer fake-token") return json(401, { error: { code: "InvalidAuthenticationToken" } });
    const { lists, tasks } = account(Date.now());
    const list = /^\/graph\/me\/todo\/lists\/([^/]+)\/tasks$/.exec(url.pathname)?.[1];
    const items = /^\/graph\/me\/todo\/lists(\/delta)?$/.test(url.pathname) ? lists : tasks[list ?? ""];
    if (!items) return json(404, { error: { code: "ErrorItemNotFound" } });
    const from = Number(url.searchParams.get("$skip") ?? 0);
    const next = new URL(url);
    next.searchParams.set("$skip", String(from + 2));
    json(200, { value: items.slice(from, from + 2), ...(from + 2 < items.length ? { "@odata.nextLink": next.href } : {}) });
  });
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(FAKE_MICROSOFT_PORT, "127.0.0.1", ok);
  });
  return { stop: () => new Promise<void>((done) => server.close(() => done())) };
}
