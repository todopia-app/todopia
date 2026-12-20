import { describe, expect, it, vi } from "vitest";
import { createImportClient, errorText, type ImportErrorCode, type Run, type Summary } from "./client";

// The import API's HTTP client (TickTick import spec §5.3, §9, §10): result codes, never a throw.

const WS = "ws 1";

const COUNTS = { open: 1, done: 2, wont_do: 0, notes: 0, subtasks: 0, checklist_items: 0 };
const SUMMARY: Summary = {
  rows: 3,
  already_imported: 0,
  watermark: "2026-11-01T00:00:00Z",
  lists: [{ name: "Work", parent: "", merged: false }],
  tags: [],
  tasks: COUNTS,
  skips: [],
  changes: [],
  dropped: {},
  unknown_columns: [],
};
const RUN: Run = { id: "r1", source: "ticktick_file", started_at: "2026-11-22T10:00:00Z", finished_at: "2026-11-22T10:00:05Z", undone_at: null, summary: SUMMARY };

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

function client(res: Response | (() => never), origin?: string) {
  const f = vi.fn<typeof fetch>(async () => (typeof res === "function" ? res() : res));
  return { c: createImportClient({ fetch: f, ...(origin === undefined ? {} : { origin }) }), f };
}

const FILE = new File(["a,b\n"], "backup.csv", { type: "text/csv" });

describe("preview and run", () => {
  it("preview: a same-origin multipart POST with the field `file`, and the summary as the value", async () => {
    const { c, f } = client(json(200, SUMMARY));
    expect(await c.preview(WS, "ticktick", FILE)).toEqual({ ok: true, value: SUMMARY });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("/api/import/ticktick/preview?ws=ws%201");
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin" });
    const body = init!.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    const sent = body.get("file") as File;
    expect(sent.name).toBe("backup.csv");
    expect(await sent.text()).toBe("a,b\n");
    // The browser sets the multipart boundary: no Content-Type of ours.
    expect(init!.headers).toBeUndefined();
  });

  it("run: the import route, the report as the value; a Blob without a name gets one", async () => {
    const { c, f } = client(json(200, RUN), "https://app.example");
    expect(await c.run(WS, "ticktick", new Blob(["x"]))).toEqual({ ok: true, value: RUN });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("https://app.example/api/import/ticktick?ws=ws%201");
    expect(((init!.body as FormData).get("file") as File).name).toBe("backup.csv");
  });

  it("Todoist: its own routes, every file after the time it was last written", async () => {
    const files = [new File(["w"], "Work.csv", { lastModified: 1_797_768_000_000 }), new File(["h"], "Home.csv", { lastModified: 5 })];
    const { c, f } = client(json(200, SUMMARY));
    expect(await c.preview(WS, "todoist", files)).toEqual({ ok: true, value: SUMMARY });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("/api/import/todoist/preview?ws=ws%201");
    const sent = [...(init!.body as FormData)].map(([name, v]) => [name, typeof v === "string" ? v : v.name]);
    expect(sent).toEqual([
      ["modified", "1797768000000"],
      ["file", "Work.csv"],
      ["modified", "5"],
      ["file", "Home.csv"],
    ]);
    const second = client(json(200, RUN));
    await second.c.run(WS, "todoist", files);
    expect(second.f.mock.calls[0]![0]).toBe("/api/import/todoist?ws=ws%201");
  });

  it("Microsoft To Do: nothing to upload, the account is on the server", async () => {
    const { c, f } = client(json(200, SUMMARY));
    expect(await c.preview(WS, "microsoft-todo")).toEqual({ ok: true, value: SUMMARY });
    expect(f.mock.calls[0]).toEqual(["/api/import/microsoft-todo/preview?ws=ws%201", { method: "POST", credentials: "same-origin" }]);
    const late = client(json(409, { error: "not_connected" }));
    expect(await late.c.run(WS, "microsoft-todo")).toEqual({ ok: false, code: "not_connected" });
    expect(late.f.mock.calls[0]![0]).toBe("/api/import/microsoft-todo?ws=ws%201");
  });

  it("status is where the read stands; forget is a DELETE that never throws", async () => {
    const { c, f } = client(json(200, { state: "reading", tasks: 5 }));
    expect(await c.status(WS)).toEqual({ ok: true, value: { state: "reading", tasks: 5 } });
    expect(f.mock.calls[0]).toEqual(["/api/import/microsoft-todo/status?ws=ws%201", { method: "GET", credentials: "same-origin" }]);
    expect(await client(json(200, {})).c.status(WS)).toEqual({ ok: false, code: "import_failed" });
    expect(await client(json(500, {})).c.status(WS)).toEqual({ ok: false, code: "import_failed" });
    const gone = client(new Response(null, { status: 204 }));
    expect(await gone.c.forget(WS)).toBeUndefined();
    expect(gone.f.mock.calls[0]).toEqual(["/api/import/microsoft-todo?ws=ws%201", { method: "DELETE", credentials: "same-origin" }]);
    const offline = client(() => {
      throw new TypeError("Failed to fetch");
    });
    expect(await offline.c.forget(WS)).toBeUndefined();
  });

  it("an unreadable 200 is the call's own failure code", async () => {
    const bad = () => new Response("<html>", { status: 200 });
    expect(await client(bad()).c.preview(WS, "ticktick", FILE)).toEqual({ ok: false, code: "import_failed" });
    expect(await client(bad()).c.run(WS, "ticktick", FILE)).toEqual({ ok: false, code: "import_failed" });
  });
});

describe("errors", () => {
  it.each<[number, string, ImportErrorCode]>([
    [422, "not_ticktick", "not_ticktick"],
    [422, "not_todoist", "not_todoist"],
    [413, "too_large", "too_large"],
    [422, "nothing_new", "nothing_new"],
    [409, "import_running", "import_running"],
    [429, "rate_limited", "rate_limited"],
    [500, "import_failed", "import_failed"],
    [400, "no_file", "no_file"],
    [400, "bad_workspace", "bad_workspace"],
    [403, "forbidden", "forbidden"],
  ])("%i %s is %s", async (status, error, code) => {
    expect(await client(json(status, { error })).c.run(WS, "ticktick", FILE)).toEqual({ ok: false, code });
  });

  it("unsupported_version carries the version found", async () => {
    expect(await client(json(422, { error: "unsupported_version", version: "v9" })).c.preview(WS, "ticktick", FILE)).toEqual({ ok: false, code: "unsupported_version", version: "v9" });
    // A version that is not text is not passed on.
    expect(await client(json(422, { error: "unsupported_version", version: 9 })).c.preview(WS, "ticktick", FILE)).toEqual({ ok: false, code: "unsupported_version" });
  });

  it("nothing_new carries the rows already imported, when the server says how many", async () => {
    expect(await client(json(422, { error: "nothing_new", already_imported: 7 })).c.preview(WS, "ticktick", FILE)).toEqual({ ok: false, code: "nothing_new", alreadyImported: 7 });
    expect(await client(json(422, { error: "nothing_new", already_imported: "7" })).c.preview(WS, "ticktick", FILE)).toEqual({ ok: false, code: "nothing_new" });
  });

  it("a body without a known code falls back by status (413, 429), else to the call's own code", async () => {
    expect(await client(json(413, {})).c.preview(WS, "ticktick", FILE)).toEqual({ ok: false, code: "too_large" });
    expect(await client(new Response("", { status: 429 })).c.preview(WS, "ticktick", FILE)).toEqual({ ok: false, code: "rate_limited" });
    expect(await client(json(502, { error: "weird" })).c.preview(WS, "ticktick", FILE)).toEqual({ ok: false, code: "import_failed" });
    expect(await client(json(500, null)).c.run(WS, "ticktick", FILE)).toEqual({ ok: false, code: "import_failed" });
    expect(await client(new Response("<html>", { status: 502 })).c.runs(WS)).toEqual({ ok: false, code: "runs_failed" });
    expect(await client(json(404, {})).c.undo(WS, "r1")).toEqual({ ok: false, code: "undo_failed" });
  });

  it("a network error is offline, for every call", async () => {
    const boom = () => {
      throw new TypeError("offline");
    };
    const { c } = client(boom);
    expect(await c.preview(WS, "ticktick", FILE)).toEqual({ ok: false, code: "offline" });
    expect(await c.run(WS, "ticktick", FILE)).toEqual({ ok: false, code: "offline" });
    expect(await c.runs(WS)).toEqual({ ok: false, code: "offline" });
    expect(await c.undo(WS, "r1")).toEqual({ ok: false, code: "offline" });
  });
});

describe("runs and undo", () => {
  it("runs: a same-origin GET, the list as the value", async () => {
    const { c, f } = client(json(200, { runs: [RUN] }));
    expect(await c.runs(WS)).toEqual({ ok: true, value: [RUN] });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("/api/import/runs?ws=ws%201");
    expect(init).toMatchObject({ method: "GET", credentials: "same-origin" });
  });

  it("runs: a failure keeps its code; an answer without the list is runs_failed", async () => {
    expect(await client(json(500, { error: "runs_failed" })).c.runs(WS)).toEqual({ ok: false, code: "runs_failed" });
    expect(await client(json(200, {})).c.runs(WS)).toEqual({ ok: false, code: "runs_failed" });
  });

  it("undo: a same-origin POST to the run's route, the counts as the value; 409s keep their codes", async () => {
    const result = { tasks: 3, lists: 1, tags: 0, kept: 1, purged_from_trash: 2 };
    const { c, f } = client(json(200, result));
    expect(await c.undo(WS, "r/1")).toEqual({ ok: true, value: result });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("/api/import/runs/r%2F1/undo?ws=ws%201");
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin" });
    expect(await client(json(409, { error: "already_undone" })).c.undo(WS, "r1")).toEqual({ ok: false, code: "already_undone" });
    expect(await client(json(409, { error: "import_running" })).c.undo(WS, "r1")).toEqual({ ok: false, code: "import_running" });
  });
});

describe("the default fetch", () => {
  it("is the global one, looked up at call time (a stub installed later still counts)", async () => {
    const f = vi.fn(async () => json(200, { runs: [] }));
    vi.stubGlobal("fetch", f);
    try {
      expect(await createImportClient().runs(WS)).toEqual({ ok: true, value: [] });
      expect(f).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("errorText", () => {
  it("is the spec's copy for every code", () => {
    const notTickTick = "This is not a TickTick backup. In TickTick on the web: Settings → Backup → Generate backup.";
    expect(errorText("not_ticktick")).toBe(notTickTick);
    expect(errorText("unsupported_version", "v9")).toBe(`${notTickTick} (version v9)`);
    expect(errorText("unsupported_version")).toBe(notTickTick);
    expect(errorText("not_todoist")).toBe("This is not a Todoist backup. In Todoist on the web: Settings → Backups, or a project’s ⋯ → Import & export → Export to CSV.");
    expect(errorText("too_large")).toBe("The file is too large to import at once.");
    expect(errorText("nothing_new")).toBe("Nothing new since your last import.");
    expect(errorText("offline")).toBe("Could not reach the server — try again.");
    expect(errorText("import_running")).toBe("An import is already running.");
    expect(errorText("rate_limited")).toBe("Too many imports — try again in an hour.");
    expect(errorText("import_failed")).toBe("The import failed and nothing was changed.");
    expect(errorText("undo_failed")).toBe("Undo failed and nothing was changed — try again.");
    expect(errorText("runs_failed")).toBe("Your imports could not be loaded.");
    expect(errorText("already_undone")).toBe("This import was already undone.");
    expect(errorText("no_file")).toBe("Choose a file to import.");
    expect(errorText("bad_workspace")).toBe("You cannot import into this workspace.");
    expect(errorText("forbidden")).toBe("You cannot import into this workspace.");
    expect(errorText("not_connected")).toBe("That took too long. Sign in with Microsoft again.");
    expect(errorText("microsoft_expired")).toBe(errorText("not_connected"));
    expect(errorText("microsoft_refused")).toContain("ask your administrator");
  });
});
