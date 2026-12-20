<script lang="ts">
  import { onMount, tick } from "svelte";
  import type { Commands } from "../../commands";
  import { createImportClient, errorText, type ImportClient, type ImportErrorCode, type ImportSource, type Run, type Summary } from "../../imports/client";
  import { appName, groupIssues, issueLine, LINE_CAP, overview, plural, previewHeadline, removedCounts, reportHeadline, runLine, summaryNotes, taskLine, taskTotal } from "../../imports/summary";
  import { Button, Icon } from "../../ui";
  import Group from "./Group.svelte";

  const SOURCES = [
    { value: "ticktick", label: "TickTick" },
    { value: "todoist", label: "Todoist" },
  ] as const;
  // The apps' marks are files, loaded as images, never inlined: they weigh nothing on the section's script.
  const files = import.meta.glob<string>("../../imports/marks/*.svg", { query: "?no-inline", import: "default", eager: true });
  const mark = (app: string) => files[`../../imports/marks/${app === "Todoist" ? "todoist" : "ticktick"}.svg`];
  /** What each app's files are: TickTick's one CSV; Todoist's ZIP, or a CSV for each project. */
  const ACCEPT: Record<ImportSource, string> = { ticktick: ".csv,text/csv", todoist: ".zip,.csv,application/zip,text/csv" };

  // The Import section of the settings screen (TickTick import spec §5.2, §8, §10; Todoist import spec §8; its own lazy
  // chunk, loaded by `SettingsScreen` only where it shows): the app to import from (a tile each, as the AI assistants'), where its
  // backup is, a file picker that is also a drop zone (owner 2026-12-20: the app's mark, a dotted bridge, todopia's), the
  // preview (nothing is written), the import with its report, and the runs with "Undo import". Server operations
  // like sign-in: the UI awaits them (invariant 1 is about the person's data). The section never touches the store:
  // the server resets every device after an import or an undo and they re-bootstrap. Undo is the `import.undo`
  // command (it asks first); the runs list reloads when it settles. Screen readers: one live region announces what
  // is going on and the headline of the preview and of the report, and focus moves to their heading when they appear
  // (the drop zone or the Import button it was on unmounts).
  let { commands, workspaceId, client = createImportClient() }: { commands: Commands; workspaceId: string; client?: ImportClient } = $props();

  /** The app chosen; only the how-to offers the choice, so a preview and "Choose another file" are of this one. */
  let source = $state<ImportSource>("ticktick");
  /** The files in hand and their preview; no `summary` means the server found nothing new in them. */
  let pending = $state.raw<{ files: File[]; summary?: Summary }>();
  let busy = $state<"reading" | "importing">();
  let error = $state<{ code: ImportErrorCode; version?: string; alreadyImported?: number }>();
  let report = $state<Run>();
  let runs = $state<Run[]>([]);
  let runsError = $state<{ code: ImportErrorCode; version?: string }>();
  let input: HTMLInputElement;
  let over = $state(false);
  /** The run whose undo is in flight: its button is disabled, so a second click cannot open a second question. */
  let undoing = $state<string>();
  let heading = $state<HTMLElement>();
  let alertEl = $state<HTMLElement>();
  // Quiet while an error is shown: the alert says it, the headline of a preview that is gone must not come back.
  const live = $derived(
    error ? "" : busy === "reading" ? "Reading the file…" : busy === "importing" ? "Importing…" : report ? reportHeadline(report.summary) : pending?.summary ? previewHeadline(pending.summary) : "",
  );

  /** The preview's or the report's heading takes the focus once it is in the DOM. */
  async function show() {
    await tick();
    heading?.focus();
  }

  /** An error takes the focus: the button it was on is disabled or gone. */
  async function failed() {
    await tick();
    alertEl?.focus();
  }

  async function refresh() {
    const r = await client.runs(workspaceId);
    runsError = r.ok ? undefined : r;
    if (r.ok) runs = r.value;
  }

  onMount(() => {
    void refresh();
  });

  function from(app: ImportSource) {
    source = app;
    error = undefined;
  }

  /** TickTick's upload is its one file, Todoist's all that were chosen. */
  const payload = (files: File[]) => (source === "ticktick" ? files[0]! : files);

  async function choose(files: File[]) {
    error = undefined;
    report = undefined;
    pending = undefined;
    busy = "reading";
    const r = await client.preview(workspaceId, source, payload(files));
    busy = undefined;
    if (r.ok) pending = { files, summary: r.value };
    else {
      error = r;
      if (r.code === "nothing_new") pending = { files };
    }
    if (error) await failed();
    else await show();
  }

  async function run(p: { files: File[]; summary?: Summary }) {
    error = undefined;
    busy = "importing";
    const r = await client.run(workspaceId, source, payload(p.files));
    busy = undefined;
    if (!r.ok) {
      error = r;
      if (r.code === "nothing_new") pending = { files: p.files };
      await failed();
      return;
    }
    report = r.value;
    pending = undefined;
    await Promise.all([refresh(), show()]);
  }

  async function undo(r: Run) {
    undoing = r.id;
    const out = commands.run("import.undo", { runId: r.id, counts: removedCounts(r) });
    if (typeof out !== "string") await out;
    undoing = undefined;
    await refresh();
  }

  function picked() {
    const files = [...input.files!];
    input.value = ""; // the same file again fires `change` again
    if (files.length > 0) void choose(files);
  }

  function dropped(e: DragEvent) {
    e.preventDefault();
    over = false;
    const files = [...(e.dataTransfer?.files ?? [])];
    if (files.length > 0) void choose(files);
  }
</script>

{#snippet issues(list: ReturnType<typeof groupIssues>, lines: boolean)}
  {#each list as g (g.code)}
    {#if lines}
      <details class="issue">
        <summary><span class="chevron" aria-hidden="true"><Icon name="chevron-right" size={13} /></span>{`${g.count} ${g.label}`}</summary>
        <ul>
          {#each g.issues.slice(0, LINE_CAP) as i, n (n)}
            <li>{issueLine(i)}</li>
          {/each}
          {#if g.count > LINE_CAP}<li>…and {g.count - LINE_CAP} more</li>{/if}
        </ul>
      </details>
    {:else}
      <p class="text">{`${g.count} ${g.label}`}</p>
    {/if}
  {/each}
{/snippet}

<!-- How many tasks, large, then the rest as a table: what it is on the left, what comes on the right. -->
{#snippet summaryRows(s: Summary, app: string, lines: boolean)}
  {@const skips = groupIssues(s.skips, app)}
  {@const changes = groupIssues(s.changes, app)}
  {@const notes = summaryNotes(s)}
  <p class="total"><span class="count">{taskTotal(s).toLocaleString()}</span> {taskTotal(s) === 1 ? "task" : "tasks"}</p>
  <!-- All of them open: the line says no more than the number. -->
  {#if s.tasks.open !== taskTotal(s)}<p class="kinds">{taskLine(s)}</p>{/if}
  <div class="facts">
    {#each overview(s, app).filter((r) => r.label !== "Tasks") as row (row.label)}
      <p class="fact"><span class="label">{row.label}</span> <span class="text">{row.text}</span></p>
    {/each}
    {#if lines && s.rows !== taskTotal(s)}
      <p class="fact"><span class="label">{app === "TickTick" ? "Rows in the file" : "Tasks in the files"}</span> <span class="text">{s.rows}</span></p>
    {/if}
    {#if skips.length + changes.length + notes.length > 0}
      <div class="fact">
        <span class="label">Good to know</span>
        <div class="known">
          {@render issues(skips, lines)}
          {@render issues(changes, lines)}
          {#each notes as note (note)}<p class="text">{note}</p>{/each}
        </div>
      </div>
    {/if}
  </div>
{/snippet}

{#snippet activeOnly()}
  <p class="note">Todoist’s files hold your active tasks only: completed ones stay in Todoist.</p>
{/snippet}

{#snippet path(steps: readonly string[])}
  <span class="path">{#each steps as step, i (step)}{#if i > 0}<span class="sep" aria-hidden="true"><Icon name="chevron-right" size={11} /></span>{/if}<span>{step}</span>{/each}</span>
{/snippet}

<!-- From the app to todopia; its dots run while a file is read or imported. -->
{#snippet bridge(app: string)}
  <span class="bridge" class:running={busy !== undefined} aria-hidden="true">
    <span class="end"><img src={mark(app)} alt="" draggable="false" /></span>
    <span class="dots"><i></i><i></i><i></i></span>
    <span class="end"><img src="/logo.webp" alt="" draggable="false" /></span>
  </span>
{/snippet}

<input bind:this={input} type="file" accept={ACCEPT[source]} multiple={source === "todoist"} hidden onchange={picked} />

<div class="section">
  <!-- The one live region: what is going on and the headline of the preview and the report. -->
  <p class="sr" role="status">{live}</p>
  {#if !report && !pending}
    <p class="note">Bring your tasks, lists and tags. Preview first, import after, undo any time.</p>
  {/if}
  {#if error}
    <div class="alert">
      <p class="text" role="alert" tabindex="-1" bind:this={alertEl}>{errorText(error.code, error.version)}</p>
      {#if error.alreadyImported !== undefined}<p class="text">{`${plural(error.alreadyImported, "row", "rows")} already imported.`}</p>{/if}
    </div>
  {/if}

  {#if report}
    {@const app = appName(report.source)}
    <fieldset class="sheet" aria-label="Imported">
      <div class="sheet-head">
        <span class="check" aria-hidden="true"><Icon name="check" size={15} /></span>
        <h4 class="title" tabindex="-1" bind:this={heading}>Imported</h4>
        <span class="aside">{`from ${app}`}</span>
      </div>
      {@render summaryRows(report.summary, app, true)}
    </fieldset>
  {/if}

  {#if pending}
    {@const p = pending}
    <fieldset class="sheet" aria-label="Preview" disabled={busy !== undefined}>
      <div class="sheet-head">
        <img class="mark" src={mark(appName(source))} alt="" draggable="false" />
        <h4 class="title" tabindex="-1" bind:this={heading}>Preview</h4>
        <span class="aside">{p.files.length === 1 ? p.files[0]!.name : `${p.files.length} files`}</span>
      </div>
      {#if p.summary}
        {#if p.summary.rows === 0}
          <p class="text">Nothing to import: this backup has no tasks.</p>
        {:else}
          {@render summaryRows(p.summary, appName(source), false)}
          {#if source === "ticktick"}
            <p class="note">Done tasks older than 90 days go to the archive: find them with search; they do not show on old calendar weeks.</p>
          {:else}
            {@render activeOnly()}
          {/if}
        {/if}
      {/if}
      <div class="actions">
        <Button variant="primary" disabled={p.summary === undefined || p.summary.rows === 0} onclick={() => run(p)}>Import</Button>
        <Button variant="ghost" onclick={() => input.click()}>Choose another file</Button>
        {#if busy}<span class="note" aria-hidden="true">{live}</span>{/if}
      </div>
    </fieldset>
  {:else}
    <fieldset class="apps" disabled={busy !== undefined}>
      <div class="tiles" role="radiogroup" aria-label="Import from">
        {#each SOURCES as app (app.value)}
          <label class="tile">
            <input type="radio" name="import-from" value={app.value} checked={source === app.value} onchange={() => from(app.value)} />
            <img class="mark" src={mark(app.label)} alt="" draggable="false" />
            <span>{app.label}</span>
          </label>
        {/each}
      </div>
      <button
        type="button"
        class="drop"
        class:over
        onclick={() => input.click()}
        ondragover={(e) => {
          e.preventDefault();
          over = true;
        }}
        ondragleave={() => (over = false)}
        ondrop={dropped}
      >
        {@render bridge(appName(source))}
        {#if busy}
          <span class="drop-busy">{live}</span>
        {:else}
          <span class="drop-cta">Choose file</span>
          <span class="drop-sub">{source === "ticktick" ? "or drop the .csv here" : "or drop the .zip or .csv files here"}</span>
        {/if}
      </button>
      <Group title="Where to find it">
        {#if source === "ticktick"}
          <div class="where">
            <span class="where-text"><span class="where-name">In TickTick on the web</span>{@render path(["Settings", "Backup", "Generate backup"])}</span>
            <a class="open" href="https://ticktick.com" target="_blank" rel="noopener noreferrer">Open TickTick</a>
          </div>
        {:else}
          <div class="where">
            <span class="where-text"><span class="where-name">In Todoist on the web</span>{@render path(["Settings", "Backups", "Download the latest"])}</span>
            <a class="open" href="https://app.todoist.com" target="_blank" rel="noopener noreferrer">Open Todoist</a>
          </div>
          <div class="where">
            <span class="where-text"><span class="where-name">No backups on your plan?</span>{@render path(["Each project", "⋯", "Import & export", "Export to CSV"])}</span>
          </div>
        {/if}
      </Group>
      {#if source === "todoist"}{@render activeOnly()}{/if}
    </fieldset>
  {/if}

  {#if runsError}
    <p class="alert" role="alert">{errorText(runsError.code, runsError.version)}</p>
  {:else if runs.length > 0}
    <Group title="Your imports">
      {#each runs as r (r.id)}
        <div class="run" class:undone={r.undone_at !== null}>
          <img class="mark" src={mark(appName(r.source))} alt="" draggable="false" />
          <span class="text">{runLine(r)}</span>
          {#if r.undone_at !== null}
            <span class="note">Undone</span>
          {:else}
            <Button disabled={undoing === r.id} onclick={() => undo(r)}>Undo import <span class="sr">{runLine(r)}</span></Button>
          {/if}
        </div>
      {/each}
    </Group>
  {/if}
</div>

<style>
  .section,
  .apps {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    min-width: 0;
  }
  .apps {
    margin: 0;
    padding: 0;
    border: 0;
  }
  .text,
  .note {
    margin: 0;
    font-size: var(--text-13);
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
  .note,
  .label,
  .aside {
    color: var(--muted-foreground);
  }
  .alert {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0;
    padding: var(--space-3) var(--space-4);
    border-radius: var(--radius-lg);
    background: var(--pop-red-surface);
    color: var(--pop-red-ink);
    font-size: var(--text-13);
  }
  .alert .text {
    outline: none;
  }
  .mark {
    display: block;
    flex: none;
    width: 1.25rem;
    height: 1.25rem;
  }
  /* Read, not seen: the live region, and each Undo's run. */
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* The apps, as the AI assistants' tiles. */
  .tiles {
    display: grid;
    grid-auto-columns: minmax(0, 1fr);
    grid-auto-flow: column;
    gap: var(--space-2);
  }
  .tile {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    padding: 0.9375rem var(--space-2) 0.8125rem;
    border-radius: var(--radius-lg);
    background: var(--card);
    color: var(--muted-foreground);
    font-size: var(--text-13);
    font-weight: 500;
    text-align: center;
    cursor: var(--cursor-hand);
    box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--border) 55%, transparent);
    transition:
      background-color 120ms var(--ease-out),
      box-shadow 120ms var(--ease-out),
      color 120ms var(--ease-out);
  }
  /* The radio is the whole tile, seen through. */
  .tile input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: inherit;
  }
  .tile .mark {
    width: 1.5rem;
    height: 1.5rem;
  }
  .tile:has(:checked) {
    background: var(--accent);
    color: var(--accent-foreground);
    box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--foreground) 32%, transparent);
  }
  .tile:has(:focus-visible),
  .drop:focus-visible,
  .open:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }

  /* The drop zone is a button: it takes a file by click, key or drop. */
  .drop {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    width: 100%;
    min-height: 12.5rem;
    padding: var(--space-6) var(--space-4);
    border: 1px dashed color-mix(in oklch, var(--foreground) 16%, transparent);
    border-radius: var(--radius-lg);
    background: transparent;
    color: var(--foreground);
    font: inherit;
    cursor: var(--cursor-hand);
    transition:
      border-color 160ms var(--ease-out),
      background-color 160ms var(--ease-out);
  }
  .drop.over {
    border-color: color-mix(in oklch, var(--foreground) 55%, transparent);
    background: var(--card);
  }
  .bridge {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    margin-bottom: var(--space-5);
    transition: gap 220ms var(--ease-out);
  }
  .over .bridge {
    gap: var(--space-2);
  }
  .end {
    display: grid;
    place-items: center;
    width: 3rem;
    height: 3rem;
    border-radius: var(--radius-lg);
    background: var(--card);
    box-shadow:
      inset 0 0 0 1px color-mix(in oklch, var(--border) 70%, transparent),
      var(--shadow-sm);
  }
  .end img {
    width: 1.625rem;
    height: 1.625rem;
    object-fit: contain;
  }
  .dots {
    display: flex;
    gap: 5px;
  }
  .dots i {
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: var(--foreground);
    opacity: 0.25;
  }
  .running .dots i {
    animation: run 900ms ease-in-out infinite;
  }
  .running .dots i:nth-child(2) {
    animation-delay: 150ms;
  }
  .running .dots i:nth-child(3) {
    animation-delay: 300ms;
  }
  @keyframes run {
    0%,
    60%,
    100% {
      opacity: 0.2;
    }
    30% {
      opacity: 1;
    }
  }
  .drop-cta,
  .drop-busy {
    display: inline-flex;
    align-items: center;
    height: 2.25rem;
    font-size: var(--text-13);
    font-weight: 600;
  }
  .drop-cta {
    padding: 0 var(--space-5);
    border-radius: var(--radius-control);
    background: var(--primary);
    color: var(--primary-foreground);
    box-shadow: var(--shadow-xs);
  }
  /* As tall as the button and its line, so the bridge stands still. */
  .drop-busy {
    margin-bottom: calc(var(--space-2) + 1.5 * var(--text-12));
    color: var(--muted-foreground);
    font-weight: 500;
  }
  .drop-sub {
    margin-top: var(--space-2);
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }

  /* Where the backup is: the way there under its name, the app's link beside it. */
  .where {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2) var(--space-4);
    padding: var(--space-3) 0;
  }
  .where-text {
    display: flex;
    flex: 1 1 14rem;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }
  .where-name {
    font-size: var(--text-13);
    font-weight: 500;
  }
  .path {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 5px;
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }
  .sep {
    display: inline-flex;
    opacity: 0.55;
  }
  .open {
    display: inline-flex;
    flex: none;
    align-items: center;
    height: 2rem;
    padding: 0 var(--space-4);
    border-radius: var(--radius-control);
    background: var(--secondary);
    color: var(--secondary-foreground);
    font-size: var(--text-13);
    font-weight: 600;
    text-decoration: none;
    box-shadow: var(--shadow-2xs);
  }
  @media (hover: hover) and (pointer: fine) {
    .tile:hover {
      background: color-mix(in oklab, var(--accent) 70%, var(--card));
      color: var(--foreground);
    }
    .drop:hover:not(:disabled) {
      border-color: color-mix(in oklch, var(--foreground) 32%, transparent);
      background: color-mix(in oklab, var(--card) 45%, transparent);
    }
    .open:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }

  /* The preview and the report. */
  .sheet {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-width: 0;
    margin: 0;
    padding: var(--space-5);
    border: 0;
    border-radius: var(--radius-lg);
    background: var(--card);
  }
  .sheet-head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    font-size: var(--text-13);
  }
  .title {
    flex: none;
    margin: 0;
    font-size: var(--text-13);
    font-weight: 500;
    outline: none;
  }
  .aside {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .check {
    display: grid;
    flex: none;
    place-items: center;
    width: 1.5rem;
    height: 1.5rem;
    border-radius: 50%;
    background: var(--pop-green-surface);
    color: var(--pop-green-ink);
  }
  .total {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-16);
  }
  .count {
    margin-right: 0.15em;
    color: var(--foreground);
    font-size: 2.25rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.03em;
    line-height: 1;
  }
  .kinds {
    margin: calc(var(--space-2) * -1) 0 0;
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
  .facts {
    display: flex;
    flex-direction: column;
  }
  .fact {
    display: grid;
    grid-template-columns: 8.5rem minmax(0, 1fr);
    gap: var(--space-3);
    margin: 0;
    padding: 0.5625rem 0;
    border-top: 1px solid var(--background);
    font-size: var(--text-13);
    line-height: 1.45;
  }
  .known {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .issue summary {
    display: flex;
    align-items: baseline;
    gap: 0.25rem;
    list-style: none;
    cursor: var(--cursor-hand);
  }
  .issue summary::-webkit-details-marker {
    display: none;
  }
  .chevron {
    display: inline-flex;
    flex: none;
    align-self: center;
    margin-left: -0.25rem;
    color: var(--muted-foreground);
    transition: rotate 140ms var(--ease-out);
  }
  .issue[open] .chevron {
    rotate: 90deg;
  }
  .issue ul {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: var(--space-1) 0 0;
    padding: 0 0 0 0.875rem;
    color: var(--muted-foreground);
    font-size: var(--text-12);
    list-style: none;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }
  .run {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    min-height: 2rem;
    padding: var(--space-3) 0;
  }
  .run .text {
    flex: 1;
    min-width: 0;
  }
  .undone .mark,
  .undone .text {
    opacity: 0.55;
  }
  @media (max-width: 480px) {
    .fact {
      grid-template-columns: minmax(0, 1fr);
      gap: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .running .dots i {
      animation: none;
    }
    .bridge,
    .chevron {
      transition: none;
    }
  }
</style>
