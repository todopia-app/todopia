import { t } from "../core/i18n";
// The HTTP client of the import API (TickTick import spec §5.3, §9, §10; Todoist import spec §7; Microsoft To Do import spec §6): a backup is uploaded for a preview or an
// import, the workspace's runs are listed and a run is undone. Server operations like sign-in, not the person's data
// written locally, so the UI awaits them (invariant 1 is not touched); the devices pick the result up through the
// server's reset. Never throws: every failure is an `ImportResult` with a code, and `errorText` words it.

/** The JSON shapes mirror the server's (`imports/plan/summary.go`, `imports/model/model.go`, `imports/run/run.go`). */
export interface Issue {
  /** The file `line` counts in, for a source of several files (Todoist: the project's name). */
  file?: string;
  line: number;
  title: string;
  code: string;
  detail: string;
}

/** A list or a tag of the summary: its name here, its parent list's name ("" at the top), and whether it existed before. */
export interface Named {
  name: string;
  parent: string;
  merged: boolean;
}

export interface Counts {
  open: number;
  done: number;
  wont_do: number;
  notes: number;
  subtasks: number;
  checklist_items: number;
}

/** What will be (the preview) or was (the report) imported. */
export interface Summary {
  rows: number;
  already_imported: number;
  watermark: string;
  lists: Named[];
  tags: Named[];
  tasks: Counts;
  skips: Issue[];
  changes: Issue[];
  dropped: Record<string, number>;
  unknown_columns: string[];
}

export interface Run {
  id: string;
  source: string;
  started_at: string;
  finished_at: string | null;
  undone_at: string | null;
  summary: Summary;
}

export interface UndoResult {
  tasks: number;
  lists: number;
  tags: number;
  kept: number;
  purged_from_trash: number;
}

/** The apps to import from: the API's path segment. The first two are files, Microsoft To Do is an account the server reads. */
export type ImportSource = "ticktick" | "todoist" | "microsoft-todo";

/** Why the read of an account failed (`imports/pull` Reason). */
export type PullReason = "denied" | "refused" | "scope_missing" | "expired" | "no_access" | "too_large" | "unavailable";

/** Where the read of the person's Microsoft To Do stands (`imports/pull` Status); `off`: this server offers none. */
export interface PullStatus {
  state: "off" | "none" | "reading" | "ready" | "failed";
  /** How many tasks came so far. */
  tasks?: number;
  reason?: PullReason;
}

/** What is uploaded: TickTick's one backup file, or Todoist's files (a ZIP, or the projects' CSVs); nothing for an account. */
export type ImportUpload = Blob | readonly File[];

export type ImportErrorCode =
  | "not_ticktick"
  | "not_todoist"
  | "unsupported_version"
  | "too_large"
  | "nothing_new"
  | "import_running"
  | "already_undone"
  | "rate_limited"
  | "import_failed"
  | "offline"
  | "undo_failed"
  | "runs_failed"
  | "no_file"
  | "bad_workspace"
  | "forbidden"
  | "not_connected"
  | "microsoft_off"
  | "payment_required"
  | "full_version"
  | `microsoft_${PullReason}`;

/** `version`: the version found (`unsupported_version`); `alreadyImported`: the rows left out as imported before (`nothing_new`). */
export type ImportResult<T> = { ok: true; value: T } | { ok: false; code: ImportErrorCode; version?: string; alreadyImported?: number };

const NOT_TICKTICK = t("This is not a TickTick backup. In TickTick on the web: Settings → Backup → Generate backup.");
const NOT_TODOIST = t("This is not a Todoist backup. In Todoist on the web: Settings → Backups, or a project’s ⋯ → Import & export → Export to CSV.");
const TOO_LATE = t("That took too long. Sign in with Microsoft again.");
const NO_ACCESS = t("You cannot import into this workspace.");

// A Record: a code added to the union without a sentence is a compile error. Its keys are also the codes the
// server's `error` field may carry that this client knows.
const TEXT: Record<ImportErrorCode, string> = {
  not_ticktick: NOT_TICKTICK,
  unsupported_version: NOT_TICKTICK,
  not_todoist: NOT_TODOIST,
  too_large: t("The file is too large to import at once."),
  nothing_new: t("Nothing new since your last import."),
  offline: t("Could not reach the server — try again."),
  import_running: t("An import is already running."),
  rate_limited: t("Too many imports — try again in an hour."),
  import_failed: t("The import failed and nothing was changed."),
  undo_failed: t("Undo failed and nothing was changed — try again."),
  runs_failed: t("Your imports could not be loaded."),
  already_undone: t("This import was already undone."),
  no_file: t("Choose a file to import."),
  bad_workspace: NO_ACCESS,
  forbidden: NO_ACCESS,
  not_connected: TOO_LATE,
  microsoft_off: t("This server cannot import from Microsoft To Do."),
  payment_required: t("Importing needs an active plan."),
  full_version: t("This is in the full version. See Settings → Plan."),
  microsoft_denied: t("You did not allow todopia to read your tasks, so nothing was read."),
  microsoft_refused: t("Microsoft did not allow this. With a work or school account, ask your administrator to allow todopia, or use a personal account."),
  microsoft_scope_missing: t("todopia needs to read your tasks to import them. Sign in again and allow it."),
  microsoft_expired: TOO_LATE,
  microsoft_no_access: t("Microsoft shows no To Do tasks for this account. Try another account."),
  microsoft_too_large: t("This account has too many tasks to import at once."),
  microsoft_unavailable: t("Microsoft To Do could not be read, and nothing was changed. Try again in a few minutes."),
};

/** The sentence for a failure (spec §9); `unsupported_version` names the version found. */
export function errorText(code: ImportErrorCode, version?: string): string {
  return code === "unsupported_version" && version !== undefined ? t("{error} (version {version})", { error: TEXT[code], version }) : TEXT[code];
}

export interface ImportClient {
  preview(ws: string, source: ImportSource, file?: ImportUpload): Promise<ImportResult<Summary>>;
  run(ws: string, source: ImportSource, file?: ImportUpload): Promise<ImportResult<Run>>;
  runs(ws: string): Promise<ImportResult<Run[]>>;
  undo(ws: string, runId: string): Promise<ImportResult<UndoResult>>;
  /** Where the read of the person's Microsoft To Do stands. */
  status(ws: string): Promise<ImportResult<PullStatus>>;
  /** Drops what was read, or stops the read. Nothing waits for it: the server forgets by itself too. */
  forget(ws: string): Promise<void>;
}

const isCode = (v: unknown): v is ImportErrorCode => typeof v === "string" && Object.hasOwn(TEXT, v);

/** The code a failed answer means: the server's own when it names one this client knows, else by status, else the call's. */
function failure(status: number, body: unknown, fallback: ImportErrorCode): ImportResult<never> {
  const b = (body ?? {}) as { error?: unknown; version?: unknown; already_imported?: unknown };
  const code = isCode(b.error) ? b.error : status === 413 ? "too_large" : status === 429 ? "rate_limited" : fallback;
  if (code === "unsupported_version" && typeof b.version === "string") return { ok: false, code, version: b.version };
  if (code === "nothing_new" && typeof b.already_imported === "number") return { ok: false, code, alreadyImported: b.already_imported };
  return { ok: false, code };
}

async function call(f: typeof fetch, url: string, init: RequestInit, fallback: ImportErrorCode): Promise<ImportResult<unknown>> {
  let res: Response;
  try {
    res = await f(url, { ...init, credentials: "same-origin" });
  } catch {
    return { ok: false, code: "offline" };
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = undefined;
  }
  if (!res.ok) return failure(res.status, body, fallback);
  return body === undefined ? { ok: false, code: fallback } : { ok: true, value: body };
}

/** `fetch` is looked up at call time, so a stub installed after the client was made still counts (as `lib/push`). */
const defaultFetch: typeof fetch = (...a) => globalThis.fetch(...a);

/**
 * A multipart POST with the backup in the field `file` (the browser sets the boundary: no Content-Type of ours). Of
 * several files each comes after its time in the field `modified`: Todoist writes "Nov 26" and "tomorrow", which mean
 * something only against the day the file was made.
 */
function upload(file?: ImportUpload): RequestInit {
  if (file === undefined) return { method: "POST" };
  const body = new FormData();
  if (file instanceof Blob) body.append("file", file, (file as File).name ?? "backup.csv");
  else
    for (const f of file) {
      body.append("modified", String(f.lastModified));
      body.append("file", f, f.name);
    }
  return { method: "POST", body };
}

export function createImportClient(o: { fetch?: typeof fetch; origin?: string } = {}): ImportClient {
  const f = o.fetch ?? defaultFetch;
  const base = `${o.origin ?? ""}/api/import`;
  const q = (ws: string) => `?ws=${encodeURIComponent(ws)}`;
  return {
    preview: (ws, source, file) => call(f, `${base}/${source}/preview${q(ws)}`, upload(file), "import_failed") as Promise<ImportResult<Summary>>,
    run: (ws, source, file) => call(f, `${base}/${source}${q(ws)}`, upload(file), "import_failed") as Promise<ImportResult<Run>>,
    async runs(ws) {
      const r = await call(f, `${base}/runs${q(ws)}`, { method: "GET" }, "runs_failed");
      if (!r.ok) return r;
      const runs = (r.value as { runs?: Run[] }).runs;
      return Array.isArray(runs) ? { ok: true, value: runs } : { ok: false, code: "runs_failed" };
    },
    undo: (ws, runId) => call(f, `${base}/runs/${encodeURIComponent(runId)}/undo${q(ws)}`, { method: "POST" }, "undo_failed") as Promise<ImportResult<UndoResult>>,
    async status(ws) {
      const r = await call(f, `${base}/microsoft-todo/status${q(ws)}`, { method: "GET" }, "import_failed");
      if (!r.ok) return r;
      const value = r.value as PullStatus;
      return typeof value.state === "string" ? { ok: true, value } : { ok: false, code: "import_failed" };
    },
    forget: async (ws) => void (await call(f, `${base}/microsoft-todo${q(ws)}`, { method: "DELETE" }, "import_failed")),
  };
}
