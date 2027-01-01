import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import type { Commands } from "../../commands";
import { errorText, type ImportClient, type ImportErrorCode, type ImportResult, type Issue, type PullStatus, type Run, type Summary } from "../../imports/client";
import { runLine } from "../../imports/summary";
import ImportSection from "./ImportSection.svelte";

// The Import section of the settings (TickTick import spec §5.2, §8, §10): how to get the backup, the picker and
// drop zone, the preview, the import and its report, the runs and their Undo. A fake client and fake commands: the
// section awaits the server and runs `import.undo`, nothing else. Roles, names and copy, never geometry.

const WS = "w1";
const COUNTS = { open: 5, done: 3, wont_do: 1, notes: 2, subtasks: 6, checklist_items: 4 };
const issue = (code: string, line: number, title = "A task"): Issue => ({ line, title, code, detail: "" });

const SUMMARY: Summary = {
  rows: 20,
  already_imported: 4,
  watermark: "2026-11-01T00:00:00Z",
  lists: [
    { name: "Inbox", parent: "", merged: true },
    { name: "Work", parent: "", merged: false },
  ],
  tags: [{ name: "urgent", parent: "", merged: false }],
  tasks: COUNTS,
  skips: [issue("malformed_row", 9, "")],
  changes: [issue("custom_repeat", 12)],
  dropped: { kanban_columns: 7 },
  unknown_columns: ["Foo"],
};

const run = (id: string, over: Partial<Run> = {}): Run => ({ id, source: "ticktick_file", started_at: "2026-11-22T10:00:00Z", finished_at: "2026-11-22T10:00:05Z", undone_at: null, summary: SUMMARY, ...over });
const ok = <T,>(value: T): ImportResult<T> => ({ ok: true, value });

function setup(over: { client?: Partial<ImportClient>; /** The account is at the Chill level: `billing.upgrade` is available. */ chill?: boolean; commandsRun?: (id: string, a?: unknown) => unknown; runs?: Run[] } = {}) {
  const client = {
    preview: vi.fn(async () => ok(SUMMARY)),
    run: vi.fn(async () => ok(run("new"))),
    runs: vi.fn(async () => ok(over.runs ?? [])),
    undo: vi.fn(),
    status: vi.fn(async () => ok<PullStatus>({ state: "off" })),
    forget: vi.fn(async () => {}),
    ...over.client,
  } as unknown as ImportClient & Record<"preview" | "run" | "runs" | "status" | "forget", ReturnType<typeof vi.fn>>;
  const commandsRun = vi.fn(over.commandsRun ?? (() => "ran"));
  const commands = { run: commandsRun, available: () => over.chill ?? false } as unknown as Commands;
  return { client, commandsRun, commands };
}

async function mount(s: ReturnType<typeof setup>) {
  const screen = await render(ImportSection, { props: { commands: s.commands, workspaceId: WS, client: s.client, poll: 1 } });
  const input = screen.container.querySelector<HTMLInputElement>('input[type="file"]')!;
  return { screen, input };
}

const FILE = new File(["Title\n"], "TickTick-backup.csv", { type: "text/csv" });

/** Picks a file as the browser's dialog would: the input's files, then `change`. */
function pick(input: HTMLInputElement, file = FILE) {
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

beforeEach(async () => {
  await page.viewport(900, 900);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the how-to and the file picker", () => {
  it("shows where TickTick's backup is, with a link to it, and a real, hidden CSV input behind a button", async () => {
    const s = setup();
    const { screen, input } = await mount(s);
    const where = screen.getByRole("group", { name: "Where to find it" });
    await expect.element(where.getByRole("link", { name: "Open TickTick" })).toHaveAttribute("href", "https://ticktick.com");
    await expect.poll(() => where.element().textContent).toMatch(/Settings\s*Backup\s*Generate backup/);
    await expect.element(screen.getByText("or drop the .csv here")).toBeVisible();
    expect(input.type).toBe("file");
    expect(input.accept).toBe(".csv,text/csv");
    expect(s.client.preview).not.toHaveBeenCalled();
  });

  it("the drop zone is a button that opens the file dialog, by click and by key", async () => {
    const s = setup();
    const { screen, input } = await mount(s);
    const open = vi.spyOn(input, "click").mockImplementation(() => {});
    const zone = screen.getByRole("button", { name: /Choose file/ });
    await userEvent.click(zone);
    expect(open).toHaveBeenCalledTimes(1);
    (zone.element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("a change without a file (a dialog closed on nothing) previews nothing", async () => {
    const s = setup();
    const { input } = await mount(s);
    input.dispatchEvent(new Event("change", { bubbles: true }));
    expect(s.client.preview).not.toHaveBeenCalled();
  });

  it("a dropped file is previewed; a drop with no file, or a drag that leaves, is not", async () => {
    const s = setup();
    const { screen } = await mount(s);
    const zone = screen.getByRole("button", { name: /Choose file/ }).element() as HTMLElement;
    zone.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true }));
    zone.dispatchEvent(new DragEvent("dragleave", { bubbles: true }));
    zone.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true }));
    expect(s.client.preview).not.toHaveBeenCalled();
    const dt = new DataTransfer();
    dt.items.add(FILE);
    zone.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
    zone.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    await expect.element(screen.getByRole("button", { name: "Import" })).toBeVisible();
    expect(s.client.preview).toHaveBeenCalledWith(WS, "ticktick", FILE);
  });
});

// Todoist (Todoist import spec §8): the same screen with that app's steps, files and words.
describe("Todoist", () => {
  const ACTIVE_ONLY = "Todoist’s files hold your active tasks only: completed ones stay in Todoist.";
  const TODOIST: Summary = {
    ...SUMMARY,
    skips: [],
    changes: [{ file: "Work", line: 12, title: "Pay rent", code: "date_assumed", detail: "Nov 26 → 2026-11-26" }],
    dropped: { empty_projects: 1 },
    unknown_columns: [],
  };
  const files = [new File(["w"], "Work.csv"), new File(["h"], "Home.csv")];

  function pickAll(input: HTMLInputElement) {
    const dt = new DataTransfer();
    for (const f of files) dt.items.add(f);
    input.files = dt.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  it("is the second choice, TickTick the first; choosing it shows its own steps and takes a ZIP or several CSVs", async () => {
    const { screen, input } = await mount(setup());
    const choice = screen.getByRole("radiogroup", { name: "Import from" });
    expect([...choice.element().querySelectorAll("label")].map((e) => e.textContent!.trim())).toEqual(["TickTick", "Todoist"]);
    await expect.element(choice.getByRole("radio", { name: "TickTick" })).toBeChecked();
    expect(input.multiple).toBe(false);
    await userEvent.click(choice.getByRole("radio", { name: "Todoist" }));
    const where = screen.getByRole("group", { name: "Where to find it" });
    await expect.element(where.getByRole("link", { name: "Open Todoist" })).toHaveAttribute("href", "https://app.todoist.com");
    await expect.poll(() => where.element().textContent).toMatch(/Settings\s*Backups\s*Download the latest/);
    await expect.poll(() => where.element().textContent).toMatch(/No backups on your plan\?\s*Each project\s*⋯\s*Import & export\s*Export to CSV/);
    await expect.element(screen.getByText("or drop the .zip or .csv files here")).toBeVisible();
    await expect.element(screen.getByText(ACTIVE_ONLY)).toBeVisible();
    expect(screen.getByRole("link", { name: "Open TickTick" }).elements()).toHaveLength(0);
    expect([input.multiple, input.accept]).toEqual([true, ".zip,.csv,application/zip,text/csv"]);
  });

  it("previews and imports every file chosen, and its report names the file, the line and the detail", async () => {
    const report = run("new", { source: "todoist_file", summary: TODOIST });
    const s = setup({ client: { preview: vi.fn(async () => ok(TODOIST)), run: vi.fn(async () => ok(report)) } });
    const { screen, input } = await mount(s);
    await userEvent.click(screen.getByRole("radio", { name: "Todoist" }));
    pickAll(input);
    await expect.element(screen.getByRole("heading", { name: "Preview" })).toBeVisible();
    expect(s.client.preview).toHaveBeenCalledWith(WS, "todoist", files);
    expect(screen.getByRole("radiogroup").elements()).toHaveLength(0); // the preview is of the app chosen
    await expect.element(screen.getByRole("group", { name: "Preview" }).getByText("2 files")).toBeVisible();
    await expect.element(screen.getByText("4 tasks with the name and place of one imported before (later changes stay in Todoist)")).toBeVisible();
    await expect.element(screen.getByText("1 project without tasks (no list is made)")).toBeVisible();
    await expect.element(screen.getByText(ACTIVE_ONLY)).toBeVisible();
    expect(screen.container.textContent).not.toContain("Done tasks older than 90 days");
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    await expect.element(screen.getByRole("heading", { name: "Imported" })).toBeVisible();
    expect(s.client.run).toHaveBeenCalledWith(WS, "todoist", files);
    await expect.element(screen.getByText("Tasks in the files")).toBeVisible();
    await userEvent.click(screen.getByText("1 date without a year or in words, read from the day of the file"));
    await expect.element(screen.getByText("Work, line 12: Pay rent (Nov 26 → 2026-11-26)")).toBeVisible();
  });

  it("dropped files all go up; a file that is not Todoist's says so, and the other app clears it", async () => {
    const s = setup({ client: { preview: vi.fn(async (): Promise<ImportResult<Summary>> => ({ ok: false, code: "not_todoist" })) } });
    const { screen } = await mount(s);
    await userEvent.click(screen.getByRole("radio", { name: "Todoist" }));
    const dt = new DataTransfer();
    for (const f of files) dt.items.add(f);
    (screen.getByRole("button", { name: /Choose file/ }).element() as HTMLElement).dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    await expect.element(screen.getByRole("alert")).toHaveTextContent(errorText("not_todoist"));
    expect(s.client.preview).toHaveBeenCalledWith(WS, "todoist", files);
    await userEvent.click(screen.getByRole("radio", { name: "TickTick" }));
    expect(screen.container.querySelector('[role="alert"]')).toBeNull();
    await expect.element(screen.getByText("Generate backup")).toBeVisible();
  });
});

// Microsoft To Do (its import spec §6, §8): no file; the browser leaves for Microsoft, the server reads the account.
describe("Microsoft To Do", () => {
  const ACCOUNT: Summary = { ...SUMMARY, already_imported: 0, skips: [], changes: [{ file: "Home", line: 0, title: "Paint", code: "files_left", detail: "" }], dropped: { shared_lists: 1 }, unknown_columns: [] };
  const statuses = (...list: (PullStatus | "offline")[]) => {
    let n = 0;
    return vi.fn(async () => {
      const s = list[Math.min(n++, list.length - 1)]!;
      return s === "offline" ? ({ ok: false, code: "offline" } as ImportResult<PullStatus>) : ok(s);
    });
  };
  const choice = (screen: Awaited<ReturnType<typeof mount>>["screen"]) => screen.getByRole("radio", { name: "Microsoft To Do" });

  it("is offered only when the server can do it", async () => {
    for (const status of [statuses({ state: "off" }), statuses("offline")]) {
      const { screen } = await mount(setup({ client: { status } }));
      await vi.waitFor(() => expect(status).toHaveBeenCalled());
      await expect.element(screen.getByRole("radio", { name: "Todoist" })).toBeVisible();
      expect(choice(screen).elements()).toHaveLength(0);
      await screen.unmount();
    }
  });

  it("says what happens before the person leaves, and leaves through the command", async () => {
    const s = setup({ client: { status: statuses({ state: "none" }) } });
    const { screen } = await mount(s);
    await userEvent.click(choice(screen));
    await expect.element(screen.getByText("With a work or school account, your administrator may have to allow todopia first.")).toBeVisible();
    await expect.element(screen.getByText(/keeps no access/)).toBeVisible();
    expect(screen.getByRole("button", { name: /Choose file/ }).elements()).toHaveLength(0);
    expect(screen.getByRole("group", { name: "Where to find it" }).elements()).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "Sign in with Microsoft" }));
    expect(s.commandsRun).toHaveBeenCalledWith("import.connectMicrosoft", { ws: WS });
    expect(s.client.preview).not.toHaveBeenCalled();
  });

  it("back from Microsoft: how far the read is, through a lost connection, then the preview, the import and its report", async () => {
    const read = deferred<ImportResult<PullStatus>>();
    const later = statuses("offline", { state: "reading" }, { state: "ready", tasks: 11 });
    let asked = 0;
    const status = vi.fn(async () => (++asked === 1 ? ok<PullStatus>({ state: "reading", tasks: 1240 }) : asked === 2 ? read.promise : later()));
    const s = setup({ client: { status, preview: vi.fn(async () => ok(ACCOUNT)), run: vi.fn(async () => ok(run("new", { source: "microsoft_todo", summary: ACCOUNT }))) } });
    const { screen } = await mount(s);
    await expect.element(screen.getByText(`Reading your tasks… ${(1240).toLocaleString()} so far`)).toBeVisible();
    await expect.element(screen.getByRole("status")).toHaveTextContent("Reading your tasks…");
    await expect.element(choice(screen)).toBeDisabled(); // no other app while the account is read
    read.resolve(ok({ state: "reading", tasks: 1300 }));
    await expect.element(screen.getByRole("heading", { name: "Preview" })).toHaveFocus();
    expect(s.client.preview).toHaveBeenCalledWith(WS, "microsoft-todo", undefined);
    await expect.poll(() => screen.getByRole("group", { name: "Preview" }).element().textContent).toMatch(/^\s*Preview\s*15 tasks/); // an account has no file to name
    await expect.element(screen.getByText("6 (of them 4 steps)", { exact: false })).toBeVisible();
    await expect.element(screen.getByText(/Done tasks older than 90 days/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Import", exact: true }));
    await expect.element(screen.getByRole("heading", { name: "Imported" })).toBeVisible();
    expect(s.client.run).toHaveBeenCalledWith(WS, "microsoft-todo", undefined);
    await expect.element(screen.getByText("Tasks in your account")).toBeVisible();
    await expect.element(screen.getByText("1 task with files, which stay in Microsoft To Do")).toBeVisible();
    await expect.element(screen.getByRole("link", { name: "account.live.com" })).toHaveAttribute("href", "https://account.live.com/consent/Manage");
  });

  it("Cancel ends the read, or drops the preview", async () => {
    const s = setup({ client: { status: statuses({ state: "reading" }) } });
    const { screen } = await mount(s);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(s.client.forget).toHaveBeenCalledWith(WS);
    await expect.element(screen.getByRole("button", { name: "Sign in with Microsoft" })).toBeEnabled();
    await screen.unmount();

    const p = setup({ client: { status: statuses({ state: "ready" }) } });
    const second = (await mount(p)).screen;
    await expect.element(second.getByRole("heading", { name: "Preview" })).toBeVisible();
    await userEvent.click(second.getByRole("button", { name: "Cancel" }));
    expect(second.getByRole("heading", { name: "Preview" }).elements()).toHaveLength(0);
    expect(p.client.forget).toHaveBeenCalledWith(WS);
  });

  it("an answer that comes after the person left, or to a screen that is gone, changes nothing", async () => {
    const late = deferred<ImportResult<PullStatus>>();
    const s = setup({ client: { status: vi.fn().mockResolvedValueOnce(ok({ state: "reading" })).mockReturnValueOnce(late.promise) } });
    const { screen } = await mount(s);
    await vi.waitFor(() => expect(s.client.status).toHaveBeenCalledTimes(2));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    late.resolve(ok({ state: "ready" }));
    await late.promise;
    expect(s.client.preview).not.toHaveBeenCalled();

    const slow = deferred<ImportResult<Summary>>();
    const p = setup({ client: { status: statuses({ state: "ready" }), preview: vi.fn(() => slow.promise) } });
    const second = (await mount(p)).screen;
    await userEvent.click(second.getByRole("button", { name: "Cancel" }));
    slow.resolve(ok(ACCOUNT));
    await slow.promise;
    expect(second.getByRole("heading", { name: "Preview" }).elements()).toHaveLength(0);

    const gone = setup({ client: { status: statuses({ state: "reading" }) } });
    const third = (await mount(gone)).screen;
    await third.unmount();
    const calls = gone.client.status.mock.calls.length;
    await new Promise((r) => setTimeout(r, 30));
    expect(gone.client.status.mock.calls.length).toBeLessThanOrEqual(calls + 1);
  });

  it("another app chosen before the server answered stays chosen", async () => {
    const slow = deferred<ImportResult<PullStatus>>();
    const s = setup({ client: { status: vi.fn(() => slow.promise) } });
    const { screen } = await mount(s);
    await userEvent.click(screen.getByRole("radio", { name: "Todoist" }));
    slow.resolve(ok({ state: "ready" }));
    await expect.element(choice(screen)).toBeVisible();
    await expect.element(screen.getByRole("radio", { name: "Todoist" })).toBeChecked();
    expect(s.client.preview).not.toHaveBeenCalled();
  });

  it("a failure is said once, with its reason", async () => {
    for (const [status, code] of [
      [{ state: "failed", reason: "refused" }, "microsoft_refused"],
      [{ state: "failed" }, "microsoft_unavailable"],
    ] as const) {
      const s = setup({ client: { status: statuses(status) } });
      const { screen } = await mount(s);
      await expect.element(screen.getByRole("alert")).toHaveTextContent(errorText(code));
      await expect.element(screen.getByRole("alert")).toHaveFocus();
      expect(s.client.forget).toHaveBeenCalledWith(WS);
      await screen.unmount();
    }
    // The server forgot (a restart) while it read.
    const { screen } = await mount(setup({ client: { status: statuses({ state: "reading" }, { state: "none" }) } }));
    await expect.element(screen.getByRole("alert")).toHaveTextContent(errorText("not_connected"));
  });

  it("what waited too long is gone: the person signs in again", async () => {
    const s = setup({ client: { status: statuses({ state: "ready" }), preview: vi.fn(async () => ok(ACCOUNT)), run: vi.fn(async () => ({ ok: false, code: "not_connected" }) as ImportResult<Run>) } });
    const { screen } = await mount(s);
    await userEvent.click(screen.getByRole("button", { name: "Import", exact: true }));
    await expect.element(screen.getByRole("alert")).toHaveTextContent(errorText("not_connected"));
    await expect.element(screen.getByRole("button", { name: "Sign in with Microsoft" })).toBeVisible();
  });

  it("nothing new, and an empty account", async () => {
    const s = setup({ client: { status: statuses({ state: "ready" }), preview: vi.fn(async () => ({ ok: false, code: "nothing_new", alreadyImported: 4 }) as ImportResult<Summary>) } });
    const { screen } = await mount(s);
    await expect.element(screen.getByText("4 tasks already imported.")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Import", exact: true })).toBeDisabled();
    await screen.unmount();
    const empty = await mount(setup({ client: { status: statuses({ state: "ready" }), preview: vi.fn(async () => ok({ ...ACCOUNT, rows: 0 })) } }));
    await expect.element(empty.screen.getByRole("group", { name: "Preview" }).getByText("Nothing to import: this account has no tasks.")).toBeVisible();
  });
});

describe("the preview", () => {
  it("reads the file, then shows the numbers, new versus merged lists, what is left out and the archive note", async () => {
    const s = setup();
    const d = deferred<ImportResult<Summary>>();
    s.client.preview.mockReturnValueOnce(d.promise);
    const { screen, input } = await mount(s);
    pick(input);
    await expect.element(screen.getByRole("status")).toHaveTextContent("Reading the file…");
    d.resolve(ok(SUMMARY));
    await expect.element(screen.getByRole("heading", { name: "Preview" })).toBeVisible();
    expect(s.client.preview).toHaveBeenCalledWith(WS, "ticktick", FILE);
    expect(input.value).toBe(""); // the same file can be chosen again
    await expect.element(screen.getByText("5 open · 3 done · 1 won't do · 2 notes", { exact: false })).toBeVisible();
    await expect.element(screen.getByText("6 (of them 4 checklist items)", { exact: false })).toBeVisible();
    await expect.element(screen.getByText("New lists")).toBeVisible();
    await expect.element(screen.getByText("Work", { exact: false })).toBeVisible();
    await expect.element(screen.getByText("Merged into lists")).toBeVisible();
    await expect.element(screen.getByText("Inbox", { exact: false })).toBeVisible();
    await expect.element(screen.getByText("Already imported", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("4 rows older than your last import (later completions and changes of tasks imported before stay in TickTick)", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("1 row that could not be read")).toBeVisible();
    await expect.element(screen.getByText("1 repeat on selected dates kept its date but not the repeat")).toBeVisible();
    await expect.element(screen.getByText("7 rows in kanban columns (the columns are not imported)")).toBeVisible();
    await expect.element(screen.getByText("Unknown columns ignored: Foo")).toBeVisible();
    await expect.element(
      screen.getByText("Done tasks older than 90 days go to the archive: find them with search; they do not show on old calendar weeks."),
    ).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Import" })).toBeEnabled();
    await expect.poll(() => screen.getByRole("group", { name: "Preview" }).element().textContent).toMatch(/TickTick-backup\.csv\s*15 tasks/);
    expect(screen.getByRole("group", { name: "Where to find it" }).elements()).toHaveLength(0); // the how-to gives way to the preview
  });

  it("an empty backup says so and Import stays disabled", async () => {
    const s = setup({ client: { preview: vi.fn(async () => ok({ ...SUMMARY, rows: 0, tasks: { ...COUNTS, open: 0, done: 0, wont_do: 0, notes: 0, subtasks: 0, checklist_items: 0 } })) } });
    const { screen, input } = await mount(s);
    pick(input);
    await expect.element(screen.getByText("Nothing to import: this backup has no tasks.").first()).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Import" })).toBeDisabled();
    await expect.element(screen.getByRole("button", { name: "Choose another file" })).toBeEnabled();
  });

  it("nothing new since the last import says so and Import stays disabled", async () => {
    const s = setup({ client: { preview: vi.fn(async (): Promise<ImportResult<Summary>> => ({ ok: false, code: "nothing_new" })) } });
    const { screen, input } = await mount(s);
    pick(input);
    await expect.element(screen.getByRole("alert")).toHaveTextContent("Nothing new since your last import.");
    expect(screen.container.textContent).not.toContain("rows already imported");
    await expect.element(screen.getByRole("button", { name: "Import" })).toBeDisabled();
    await expect.element(screen.getByRole("button", { name: "Choose another file" })).toBeEnabled();
  });

  it("nothing new says how many rows were already imported, under its copy", async () => {
    const s = setup({ client: { preview: vi.fn(async (): Promise<ImportResult<Summary>> => ({ ok: false, code: "nothing_new", alreadyImported: 12 })) } });
    const { screen, input } = await mount(s);
    pick(input);
    await expect.element(screen.getByRole("alert")).toHaveTextContent("Nothing new since your last import.");
    await expect.element(screen.getByText("12 rows already imported.")).toBeVisible();
  });

  const CODES: ImportErrorCode[] = [
    "not_ticktick",
    "not_todoist",
    "unsupported_version",
    "too_large",
    "import_running",
    "already_undone",
    "rate_limited",
    "import_failed",
    "offline",
    "undo_failed",
    "runs_failed",
    "no_file",
    "bad_workspace",
    "forbidden",
  ];
  it.each(CODES)("a failed preview (%s) shows its copy and leaves the picker", async (code) => {
    const version = code === "unsupported_version" ? "v9" : undefined;
    const s = setup({ client: { preview: vi.fn(async (): Promise<ImportResult<Summary>> => ({ ok: false, code, ...(version ? { version } : {}) })) } });
    const { screen, input } = await mount(s);
    pick(input);
    await expect.element(screen.getByRole("alert")).toHaveTextContent(errorText(code, version));
    await expect.element(screen.getByRole("alert")).toHaveFocus();
    await expect.element(screen.getByRole("button", { name: /Choose file/ })).toBeEnabled();
    expect(screen.container.textContent).toContain("Open");
  });

  it("another file replaces the preview; Choose another file opens the dialog; Import, it and the zone are Tab stops", async () => {
    const s = setup();
    const { screen, input } = await mount(s);
    const open = vi.spyOn(input, "click").mockImplementation(() => {});
    pick(input);
    await expect.element(screen.getByRole("button", { name: "Import" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Choose another file" }));
    expect(open).toHaveBeenCalledTimes(1);
    const second = new File(["x"], "second.csv", { type: "text/csv" });
    s.client.preview.mockResolvedValueOnce(ok({ ...SUMMARY, rows: 1 }));
    pick(input, second);
    await expect.poll(() => s.client.preview.mock.calls.length).toBe(2);
    expect(s.client.preview.mock.calls[1]![2]).toBe(second);
    // Keyboard: from the top, Tab reaches Import, then Choose another file.
    (document.activeElement as HTMLElement | null)?.blur();
    const importBtn = screen.getByRole("button", { name: "Import" }).element() as HTMLElement;
    await userEvent.tab();
    expect(document.activeElement).toBe(importBtn);
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Choose another file" }).element());
  });
});

describe("the import and its report", () => {
  it.each([
    ["the first import runs billing.offer", [], [["billing.offer"]]],
    ["a later one does not", [run("old")], []],
  ])("%s", async (_, runs, calls) => {
    const s = setup({ runs });
    const { screen, input } = await mount(s);
    await expect.poll(() => s.client.runs.mock.settledResults.length).toBe(1);
    pick(input);
    await userEvent.click(screen.getByRole("button", { name: "Import", exact: true }));
    await expect.poll(() => s.client.runs.mock.calls.length).toBe(2);
    expect(s.commandsRun.mock.calls).toEqual(calls);
  });

  it("one open task: the number alone, its kinds and the file's rows say no more", async () => {
    const one: Summary = { ...SUMMARY, rows: 1, tasks: { open: 1, done: 0, wont_do: 0, notes: 0, subtasks: 0, checklist_items: 0 } };
    const { screen, input } = await mount(setup({ client: { preview: vi.fn(async () => ok(one)), run: vi.fn(async () => ok(run("new", { summary: one }))) } }));
    pick(input);
    await expect.poll(() => screen.getByRole("group", { name: "Preview" }).element().textContent).toMatch(/1 task(?!s)/);
    expect(screen.getByText("1 open").elements()).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    await expect.poll(() => screen.getByRole("group", { name: "Imported" }).element().textContent).toMatch(/1 task(?!s)/);
    expect(screen.getByText("Rows in the file").elements()).toHaveLength(0);
  });

  it("shows progress, then the report with the skipped rows by reason, and reloads the runs", async () => {
    const reportRun = run("new", { summary: { ...SUMMARY, skips: [issue("malformed_row", 9, ""), issue("malformed_row", 11, "Broken")] } });
    const d = deferred<ImportResult<Run>>();
    const s = setup();
    s.client.run.mockReturnValueOnce(d.promise);
    const { screen, input } = await mount(s);
    pick(input);
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    await expect.element(screen.getByRole("status").first()).toHaveTextContent("Importing…");
    await expect.element(screen.getByRole("button", { name: "Import" })).toBeDisabled();
    expect(s.client.run).toHaveBeenCalledWith(WS, "ticktick", FILE);
    s.client.runs.mockResolvedValueOnce(ok([reportRun]));
    d.resolve(ok(reportRun));
    await expect.element(screen.getByRole("heading", { name: "Imported" })).toBeVisible();
    await expect.element(screen.getByText("5 open · 3 done · 1 won't do · 2 notes", { exact: false })).toBeVisible();
    const reason = screen.getByText("2 rows that could not be read");
    await expect.element(reason).toBeVisible();
    await userEvent.click(reason);
    await expect.element(screen.getByText("Line 9", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("Line 11: Broken")).toBeVisible();
    expect(s.client.runs).toHaveBeenCalledTimes(2); // on mount, after the import
    await expect.element(screen.getByRole("heading", { name: "Your imports" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: /Undo import/ })).toBeVisible();
    // The picker is back for another file.
    await expect.element(screen.getByRole("button", { name: /Choose file/ })).toBeVisible();
  });

  it("a clean import reports its numbers and no reasons", async () => {
    const clean = { ...SUMMARY, skips: [], changes: [], dropped: {}, unknown_columns: [] };
    const s = setup({ client: { run: vi.fn(async () => ok(run("new", { summary: clean }))) } });
    const { screen, input } = await mount(s);
    pick(input);
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    await expect.element(screen.getByRole("heading", { name: "Imported" })).toBeVisible();
    expect(screen.container.querySelector("details")).toBeNull();
    expect(screen.getByText(/could not be read|kanban|Unknown columns|repeats on/).elements()).toHaveLength(0);
  });

  it("lists at most a hundred rows of a reason and counts the rest", async () => {
    const many = Array.from({ length: 101 }, (_, i) => issue("attachment_left", i + 1));
    const s = setup({ client: { run: vi.fn(async () => ok(run("new", { summary: { ...SUMMARY, skips: many, changes: [] } }))) } });
    const { screen, input } = await mount(s);
    pick(input);
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    await userEvent.click(screen.getByText("101 attachments left in TickTick"));
    await expect.element(screen.getByText("Line 100: A task")).toBeVisible();
    await expect.element(screen.getByText("…and 1 more")).toBeVisible();
    expect(screen.container.textContent).not.toContain("Line 101");
  });

  it("a failed import keeps the preview, shows its copy and can be tried again", async () => {
    const s = setup();
    s.client.run.mockResolvedValueOnce({ ok: false, code: "import_running" });
    const { screen, input } = await mount(s);
    pick(input);
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    await expect.element(screen.getByRole("alert")).toHaveTextContent("An import is already running.");
    await expect.element(screen.getByRole("alert")).toHaveFocus();
    // Quiet: the headline of the preview that is still there does not come back beside the alert.
    expect(screen.getByRole("status").element().textContent).toBe("");
    await expect.element(screen.getByRole("button", { name: "Import" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    await expect.element(screen.getByRole("heading", { name: "Imported" })).toBeVisible();
    expect(screen.container.querySelector('[role="alert"]')).toBeNull();
  });

  it("a re-import that finds nothing new ends in the nothing-new state", async () => {
    const s = setup();
    s.client.run.mockResolvedValueOnce({ ok: false, code: "nothing_new" });
    const { screen, input } = await mount(s);
    pick(input);
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    await expect.element(screen.getByRole("alert")).toHaveTextContent("Nothing new since your last import.");
    await expect.element(screen.getByRole("button", { name: "Import" })).toBeDisabled();
  });
});

describe("the runs", () => {
  it("lists each run's date and tasks, marks an undone one and offers Undo on the others", async () => {
    const s = setup({ runs: [run("r2"), run("r1", { undone_at: "2026-11-23T10:00:00Z" })] });
    const { screen } = await mount(s);
    await expect.element(screen.getByRole("heading", { name: "Your imports" })).toBeVisible();
    await expect.element(screen.getByText("· 15 tasks", { exact: false }).first()).toBeVisible();
    await expect.element(screen.getByText("Undone")).toBeVisible();
    expect(screen.getByRole("button", { name: /Undo import/ }).elements()).toHaveLength(1);
    expect(s.client.runs).toHaveBeenCalledWith(WS);
  });

  it("Undo import runs the command with the run and its numbers, then reloads the list", async () => {
    const d = deferred<{ ok: true }>();
    const s = setup({ runs: [run("r1")], commandsRun: () => d.promise });
    const { screen } = await mount(s);
    await userEvent.click(screen.getByRole("button", { name: /Undo import/ }));
    expect(s.commandsRun).toHaveBeenCalledWith("import.undo", { runId: "r1", counts: { tasks: 15, lists: 1, tags: 1 } });
    expect(s.client.runs).toHaveBeenCalledTimes(1); // not before the command settled
    s.client.runs.mockResolvedValueOnce(ok([run("r1", { undone_at: "2026-11-23T10:00:00Z" })]));
    d.resolve({ ok: true });
    await expect.element(screen.getByText("Undone")).toBeVisible();
    expect(s.client.runs).toHaveBeenCalledTimes(2);
  });

  it("a command that did not run (string outcome) still reloads the list", async () => {
    const s = setup({ runs: [run("r1")], commandsRun: () => "unavailable" });
    const { screen } = await mount(s);
    await userEvent.click(screen.getByRole("button", { name: /Undo import/ }));
    await expect.poll(() => s.client.runs.mock.calls.length).toBe(2);
  });

  it("a list that cannot load says so, in place of the list", async () => {
    const s = setup({ client: { runs: vi.fn(async (): Promise<ImportResult<Run[]>> => ({ ok: false, code: "runs_failed" })) } });
    const { screen } = await mount(s);
    await expect.element(screen.getByRole("alert")).toHaveTextContent("Your imports could not be loaded.");
    expect(screen.getByRole("heading", { name: "Your imports" }).elements()).toHaveLength(0);
  });

  it("no runs, no list", async () => {
    const s = setup();
    const { screen } = await mount(s);
    await expect.poll(() => s.client.runs.mock.calls.length).toBe(1);
    expect(screen.getByRole("heading", { name: "Your imports" }).elements()).toHaveLength(0);
  });
});

describe("the keyboard", () => {
  it("Tab walks the choice of the app, the picker (the drop zone), the app's link and Undo; after a preview, Import, Choose another file and Undo", async () => {
    const s = setup({ runs: [run("r1")] });
    const { screen, input } = await mount(s);
    vi.spyOn(input, "click").mockImplementation(() => {});
    await expect.element(screen.getByRole("button", { name: /Undo import/ })).toBeVisible();
    (document.activeElement as HTMLElement | null)?.blur();
    const at = async () => {
      await userEvent.tab();
      return document.activeElement;
    };
    expect(await at()).toBe(screen.getByRole("radio", { name: "TickTick" }).element());
    expect(await at()).toBe(screen.getByRole("button", { name: /Choose file/ }).element());
    expect(await at()).toBe(screen.getByRole("link", { name: "Open TickTick" }).element());
    expect(await at()).toBe(screen.getByRole("button", { name: /Undo import/ }).element());
    pick(input);
    await expect.element(screen.getByRole("heading", { name: "Preview" })).toHaveFocus();
    expect(await at()).toBe(screen.getByRole("button", { name: "Import", exact: true }).element());
    expect(await at()).toBe(screen.getByRole("button", { name: "Choose another file" }).element());
    expect(await at()).toBe(screen.getByRole("button", { name: /Undo import/ }).element());
  });
});

describe("what a screen reader gets", () => {
  it("one live region says what is going on, then the preview's and the report's headline, and focus follows to their heading", async () => {
    const s = setup();
    const d = deferred<ImportResult<Run>>();
    s.client.run.mockReturnValueOnce(d.promise);
    const { screen, input } = await mount(s);
    const live = screen.getByRole("status");
    expect(live.element().textContent).toBe("");
    pick(input);
    await expect.element(live).toHaveTextContent("Preview ready: 15 tasks to import.");
    await expect.element(screen.getByRole("heading", { name: "Preview" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    await expect.element(live).toHaveTextContent("Importing…");
    d.resolve(ok(run("new")));
    await expect.element(live).toHaveTextContent("Import finished: 15 tasks imported.");
    await expect.element(screen.getByRole("heading", { name: "Imported" })).toHaveFocus();
    expect(screen.getByRole("status").elements()).toHaveLength(1);
  });

  it("an empty backup is announced as such", async () => {
    const s = setup({ client: { preview: vi.fn(async () => ok({ ...SUMMARY, rows: 0 })) } });
    const { screen, input } = await mount(s);
    pick(input);
    await expect.element(screen.getByRole("status")).toHaveTextContent("Nothing to import: this backup has no tasks.");
  });
});

describe("Undo import on several runs", () => {
  it("each button is named by its run, so the names differ", async () => {
    const other = run("r2", { started_at: "2026-10-01T10:00:00Z", summary: { ...SUMMARY, tasks: { ...COUNTS, open: 1, done: 0, wont_do: 0, notes: 0, checklist_items: 0 } } });
    const s = setup({ runs: [run("r1"), other] });
    const { screen } = await mount(s);
    await expect.element(screen.getByRole("heading", { name: "Your imports" })).toBeVisible();
    const buttons = screen.getByRole("button", { name: /Undo import/ }).elements();
    expect(buttons).toHaveLength(2);
    // The computed accessible name, so a lost space or a span hidden from assistive tech would fail.
    const lines = [runLine(run("r1")), runLine(other)];
    expect(new Set(lines).size).toBe(2);
    await expect.element(buttons[0]!).toHaveAccessibleName(`Undo import ${lines[0]}`);
    await expect.element(buttons[1]!).toHaveAccessibleName(`Undo import ${lines[1]}`);
  });

  it("a run's Undo is disabled while its undo is in flight, so a second click opens no second question", async () => {
    const d = deferred<{ ok: true }>();
    const s = setup({ runs: [run("r1")], commandsRun: () => d.promise });
    const { screen } = await mount(s);
    const button = screen.getByRole("button", { name: /Undo import/ });
    await userEvent.click(button);
    await expect.element(button).toBeDisabled();
    (button.element() as HTMLElement).click();
    expect(s.commandsRun).toHaveBeenCalledTimes(1);
    d.resolve({ ok: true });
    await expect.element(button).toBeEnabled();
  });
});

describe("counts of one", () => {
  it("say 1 row, 1 note, 1 checklist item and 1 task", async () => {
    const one: Summary = { ...SUMMARY, already_imported: 1, skips: [], changes: [], dropped: {}, unknown_columns: [], tasks: { open: 0, done: 0, wont_do: 0, notes: 1, subtasks: 1, checklist_items: 1 } };
    const s = setup({ client: { preview: vi.fn(async () => ok(one)) }, runs: [run("r1", { summary: one })] });
    const { screen, input } = await mount(s);
    pick(input);
    await expect.element(screen.getByText("1 note", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("1 (of them 1 checklist item)", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("1 row older than your last import (later completions and changes of tasks imported before stay in TickTick)", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("· 2 tasks", { exact: false }).first()).toBeVisible();
    await expect.element(screen.getByRole("status")).toHaveTextContent("Preview ready: 2 tasks to import.");
  });

  it("the nothing-new count says 1 row already imported", async () => {
    const s = setup({ client: { preview: vi.fn(async (): Promise<ImportResult<Summary>> => ({ ok: false, code: "nothing_new", alreadyImported: 1 })) } });
    const { screen, input } = await mount(s);
    pick(input);
    await expect.element(screen.getByText("1 row already imported.")).toBeVisible();
  });
});

describe("the default client", () => {
  it("talks to the server over fetch with this workspace", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ runs: [] }), { status: 200 }));
    vi.stubGlobal("fetch", f);
    const screen = await render(ImportSection, { props: { commands: setup().commands, workspaceId: WS } });
    await expect.poll(() => f.mock.calls.length).toBe(2);
    expect((f.mock.calls as unknown as [string][]).map(([url]) => url)).toEqual(["/api/import/runs?ws=w1", "/api/import/microsoft-todo/status?ws=w1"]);
    expect(screen.getByRole("alert").elements()).toHaveLength(0);
    await screen.unmount();
  });

  it("on Chill one line stands in the place of the files; the runs stay, with their undo (ADR 0110)", async () => {
    const s = setup({ runs: [run("r1")], chill: true });
    await mount(s);
    await expect.element(page.getByText("Imports from other apps are in the full version.", { exact: false })).toBeVisible();
    await expect.element(page.getByRole("button", { name: /Undo import/ })).toBeVisible();
    expect(document.querySelector(".tiles")).toBeNull();
    await page.getByRole("button", { name: "Upgrade" }).click();
    expect(s.commandsRun).toHaveBeenCalledWith("billing.upgrade");
  });
});
