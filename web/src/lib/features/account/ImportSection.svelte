<script lang="ts">
  import { onMount, tick } from "svelte";
  import type { Commands } from "../../commands";
  import { createImportClient, errorText, type ImportClient, type ImportErrorCode, type ImportSource, type PullStatus, type Run, type Summary } from "../../imports/client";
  import { appName, emptyText, groupIssues, issueLine, LINE_CAP, overview, plural, previewHeadline, removedCounts, reportHeadline, runLine, summaryNotes } from "../../imports/summary";
  import { Button, Icon, Segmented } from "../../ui";
  import Group from "./Group.svelte";

  const UPLOAD = '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line>';

  const FILES = [
    { value: "ticktick", label: "TickTick" },
    { value: "todoist", label: "Todoist" },
  ] as const;
  const ALL = [...FILES, { value: "microsoft-todo", label: "Microsoft To Do" }] as const;
  /** What each app's files are: TickTick's one CSV; Todoist's ZIP, or a CSV for each project. */
  const ACCEPT: Partial<Record<ImportSource, string>> = { ticktick: ".csv,text/csv", todoist: ".zip,.csv,application/zip,text/csv" };

  // The Import section of the settings screen (TickTick import spec §5.2, §8, §10; Todoist import spec §8; its own lazy
  // chunk, loaded by `SettingsScreen` only where it shows): the app to import from, how to get its backup, a file picker that is also a drop zone, the
  // preview (nothing is written), the import with its report, and the runs with "Undo import". Server operations
  // like sign-in: the UI awaits them (invariant 1 is about the person's data). The section never touches the store:
  // the server resets every device after an import or an undo and they re-bootstrap. Undo is the `import.undo`
  // command (it asks first); the runs list reloads when it settles. Screen readers: one live region announces what
  // is going on and the headline of the preview and of the report, and focus moves to their heading when they appear
  // (the drop zone or the Import button it was on unmounts).
  // Microsoft To Do (its import spec §6, §8) is an account: the browser leaves for Microsoft and comes back here, the
  // server reads the tasks meanwhile, and the section asks how far it is every `poll` ms until they can be previewed.
  // The server's status outlives a reload, so the section starts from it; without the keys it is "off" and no choice.
  let { commands, workspaceId, client = createImportClient(), poll = 1000 }: { commands: Commands; workspaceId: string; client?: ImportClient; poll?: number } = $props();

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
  /** The server offers Microsoft To Do. */
  let microsoft = $state(false);
  /** How many tasks of the account came so far. */
  let came = $state(0);
  /** Counts what the person does: an answer that comes after they left is of an older turn and changes nothing. */
  let turn = 0;
  let heading = $state<HTMLElement>();
  let alertEl = $state<HTMLElement>();
  // Quiet while an error is shown: the alert says it, the headline of a preview that is gone must not come back.
  const live = $derived(
    error ? "" : busy === "reading" ? (source === "microsoft-todo" ? "Reading your tasks…" : "Reading the file…") : busy === "importing" ? "Importing…" : report ? reportHeadline(report.summary) : pending?.summary ? previewHeadline(pending.summary, appName(source)) : "",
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
    void resume();
    return () => void turn++;
  });

  /** A sign-in that came back, or a read that was going on before a reload. */
  async function resume() {
    const mine = turn;
    const r = await client.status(workspaceId);
    if (!r.ok || r.value.state === "off") return;
    microsoft = true;
    if (mine !== turn || r.value.state === "none") return;
    source = "microsoft-todo";
    await follow(r.value);
  }

  /** Waits for the account to be read, then previews it; a failure is said and forgotten, so that it is said once. */
  async function follow(first: PullStatus) {
    const mine = ++turn;
    let status = first;
    error = undefined;
    busy = "reading";
    while (status.state === "reading") {
      came = status.tasks ?? 0;
      await new Promise((done) => setTimeout(done, poll));
      if (mine !== turn) return;
      const r = await client.status(workspaceId);
      if (mine !== turn) return;
      if (r.ok) status = r.value; // else asked again: the read goes on without us
    }
    if (status.state === "ready") return choose([]);
    busy = undefined;
    error = { code: status.state === "failed" ? `microsoft_${status.reason ?? "unavailable"}` : "not_connected" };
    void client.forget(workspaceId);
    await failed();
  }

  /** The person leaves the account: the read ends, what was read goes. */
  function leave() {
    turn++;
    busy = undefined;
    pending = undefined;
    error = undefined;
    void client.forget(workspaceId);
  }

  function from(app: ImportSource) {
    turn++;
    source = app;
    error = undefined;
  }

  /** TickTick's upload is its one file, Todoist's all that were chosen; an account is on the server already. */
  const payload = (files: File[]) => (source === "microsoft-todo" ? undefined : source === "ticktick" ? files[0]! : files);

  async function choose(files: File[]) {
    const mine = ++turn;
    error = undefined;
    report = undefined;
    pending = undefined;
    busy = "reading";
    const r = await client.preview(workspaceId, source, payload(files));
    if (mine !== turn) return;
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
      if (r.code === "not_connected") pending = undefined;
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
        <summary>{`${g.count} ${g.label}`}</summary>
        <ul>
          {#each g.issues.slice(0, LINE_CAP) as i, n (n)}
            <li>{issueLine(i)}</li>
          {/each}
          {#if g.count > LINE_CAP}<li>…and {g.count - LINE_CAP} more</li>{/if}
        </ul>
      </details>
    {:else}
      <p class="line">{`${g.count} ${g.label}`}</p>
    {/if}
  {/each}
{/snippet}

{#snippet summaryRows(s: Summary, app: string, lines: boolean)}
  {#each overview(s, app) as row (row.label)}
    <p class="line"><span class="label">{row.label}</span> <span>{row.text}</span></p>
  {/each}
  {@const skips = groupIssues(s.skips, app)}
  {@const changes = groupIssues(s.changes, app)}
  {@const notes = summaryNotes(s)}
  {#if skips.length + changes.length + notes.length > 0}
    <div class="left">
      {@render issues(skips, lines)}
      {@render issues(changes, lines)}
      {#each notes as note (note)}<p class="line">{note}</p>{/each}
    </div>
  {/if}
{/snippet}

{#snippet activeOnly()}
  <p class="note">Todoist’s files hold your active tasks only: completed ones stay in Todoist.</p>
{/snippet}

<input bind:this={input} type="file" accept={ACCEPT[source]} multiple={source === "todoist"} hidden onchange={picked} />

<div class="section">
  <!-- The one live region: what is going on and the headline of the preview and the report. -->
  <p class="sr" role="status">{live}</p>
  {#if error}
    <p class="alert" role="alert" tabindex="-1" bind:this={alertEl}>{errorText(error.code, error.version)}</p>
    {#if error.alreadyImported !== undefined}<p class="note">{`${source === "microsoft-todo" ? plural(error.alreadyImported, "task", "tasks") : plural(error.alreadyImported, "row", "rows")} already imported.`}</p>{/if}
  {/if}
  {#if busy === "reading" && source === "microsoft-todo"}
    <div class="reading">
      <p class="note" aria-hidden="true">{`${live}${came > 0 ? ` ${came.toLocaleString()} so far` : ""}`}</p>
      <Button onclick={leave}>Cancel</Button>
    </div>
  {:else if busy}<p class="note" aria-hidden="true">{live}</p>{/if}

  {#if report}
    {@const app = appName(report.source)}
    <h4 class="title" tabindex="-1" bind:this={heading}>Imported</h4>
    <Group label="Imported">
      <div class="block">
        <p class="line"><span class="label">{app === "TickTick" ? "Rows in the file" : app === "Todoist" ? "Tasks in the files" : "Tasks in your account"}</span> <span>{report.summary.rows}</span></p>
        {@render summaryRows(report.summary, app, true)}
        {#if app === "Microsoft To Do"}
          <p class="note">todopia kept no access to your Microsoft account. To take it off the account’s list of apps too, open <a class="ext" href="https://account.live.com/consent/Manage" target="_blank" rel="noopener noreferrer">account.live.com</a>.</p>
        {/if}
      </div>
    </Group>
  {/if}

  {#if pending}
    {@const p = pending}
    <h4 class="title" tabindex="-1" bind:this={heading}>Preview</h4>
    <Group label="Preview" disabled={busy !== undefined}>
      {#if p.summary}
        <div class="block">
          {#if p.summary.rows === 0}
            <p class="line">{emptyText(appName(source))}</p>
          {:else}
            {@render summaryRows(p.summary, appName(source), false)}
            {#if source !== "todoist"}
              <p class="note">Done tasks older than 90 days go to the archive: find them with search; they do not show on old calendar weeks.</p>
            {:else}
              {@render activeOnly()}
            {/if}
          {/if}
        </div>
      {/if}
      <div class="block actions">
        <Button variant="primary" disabled={p.summary === undefined || p.summary.rows === 0} onclick={() => run(p)}>Import</Button>
        {#if source === "microsoft-todo"}
          <Button onclick={leave}>Cancel</Button>
        {:else}
          <Button onclick={() => input.click()}>Choose another file</Button>
        {/if}
      </div>
    </Group>
  {:else}
    <fieldset class="source" disabled={busy !== undefined}>
      <span class="label" aria-hidden="true">Import from</span>
      <Segmented label="Import from" options={microsoft ? ALL : FILES} value={source} onselect={from} />
    </fieldset>
    <Group title={appName(source)} disabled={busy !== undefined}>
      <div class="block">
        <ol class="steps">
          {#if source === "ticktick"}
            <li><span class="step-num" aria-hidden="true">1</span><span>Open <a class="ext" href="https://ticktick.com" target="_blank" rel="noopener noreferrer">ticktick.com</a> and sign in.</span></li>
            <li><span class="step-num" aria-hidden="true">2</span><span>Settings → Backup → Generate backup.</span></li>
            <li><span class="step-num" aria-hidden="true">3</span><span>Choose the downloaded <code>.csv</code> file here.</span></li>
          {:else if source === "microsoft-todo"}
            <li><span class="step-num" aria-hidden="true">1</span><span>Sign in with Microsoft and allow todopia to read your tasks.</span></li>
            <li><span class="step-num" aria-hidden="true">2</span><span>Check the preview, then press Import.</span></li>
          {:else}
            <li><span class="step-num" aria-hidden="true">1</span><span>Open <a class="ext" href="https://app.todoist.com" target="_blank" rel="noopener noreferrer">todoist.com</a> and sign in.</span></li>
            <li><span class="step-num" aria-hidden="true">2</span><span>Settings → Backups → download the latest one. No backups on your plan? Open each project → ⋯ → Import &amp; export → Export to CSV.</span></li>
            <li><span class="step-num" aria-hidden="true">3</span><span>Choose the <code>.zip</code> here, or all the <code>.csv</code> files at once.</span></li>
          {/if}
        </ol>
        {#if source === "todoist"}{@render activeOnly()}{/if}
        {#if source === "microsoft-todo"}
          <p class="note">todopia reads your tasks once, changes nothing in Microsoft To Do and keeps no access. Files and flagged emails stay there.</p>
          <p class="note">With a work or school account, your administrator may have to allow todopia first.</p>
        {/if}
      </div>
      <div class="block">
        {#if source === "microsoft-todo"}
          <div><Button variant="primary" onclick={() => commands.run("import.connectMicrosoft", { ws: workspaceId })}>Sign in with Microsoft</Button></div>
        {:else}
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
          <span class="drop-icon" aria-hidden="true"><Icon paths={UPLOAD} size={18} /></span>
          <span class="drop-title">Choose file</span>
          <span class="drop-sub">{source === "ticktick" ? "or drop the .csv here" : "or drop the .zip or .csv files here"}</span>
        </button>
        {/if}
      </div>
    </Group>
  {/if}

  {#if runsError}
    <p class="alert" role="alert">{errorText(runsError.code, runsError.version)}</p>
  {:else if runs.length > 0}
    <Group title="Your imports">
      {#each runs as r (r.id)}
        <div class="block run">
          <span>{runLine(r)}</span>
          {#if r.undone_at !== null}
            <span class="note">Undone</span>
          {:else}
            <Button variant="danger" disabled={undoing === r.id} onclick={() => undo(r)}>Undo import <span class="sr">{runLine(r)}</span></Button>
          {/if}
        </div>
      {/each}
    </Group>
  {/if}
</div>

<style>
  .section {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .block {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3) 0;
    font-size: var(--text-13);
  }
  .source {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
    font-size: var(--text-13);
  }
  .reading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }
  .actions,
  .run {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
  }
  .steps {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
    color: var(--muted-foreground);
  }
  .steps li {
    display: flex;
    align-items: center;
    gap: 0.625rem;
  }
  .step-num {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 1.25rem;
    height: 1.25rem;
    border-radius: var(--radius-full);
    background: color-mix(in oklch, var(--foreground) 8%, transparent);
    color: var(--secondary-foreground);
    font-size: var(--text-11);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .steps code {
    padding: 0.0625rem 0.3125rem;
    border-radius: 4px;
    background: var(--background);
    color: var(--foreground);
    font-family: var(--font-mono);
    font-size: var(--text-12);
  }
  .ext {
    color: var(--foreground);
    font-weight: 500;
    text-decoration: none;
  }
  @media (hover: hover) and (pointer: fine) {
    .ext:hover {
      text-decoration: underline;
    }
  }
  .line,
  .note,
  .alert {
    margin: 0;
    font-size: var(--text-13);
    overflow-wrap: anywhere;
  }
  .note {
    color: var(--muted-foreground);
  }
  .alert {
    color: var(--pop-red-ink);
  }
  .label {
    color: var(--muted-foreground);
  }
  .title {
    margin: 0 0 calc(var(--space-2) * -1);
    color: var(--muted-foreground);
    font-size: var(--text-13);
    font-weight: 500;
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
  .left {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding-top: var(--space-2);
  }
  .issue ul {
    margin: var(--space-1) 0 0;
    padding-left: var(--space-5);
    color: var(--muted-foreground);
  }
  /* The drop zone is a button: a dashed target that takes a file by click, key or drop. */
  .drop {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.25rem;
    box-sizing: border-box;
    width: 100%;
    min-height: 6.5rem;
    padding: var(--space-4);
    border: 1px dashed color-mix(in oklch, var(--border) 90%, transparent);
    border-radius: var(--radius-lg);
    background: color-mix(in oklab, var(--background) 65%, var(--card));
    color: var(--foreground);
    font: inherit;
    cursor: var(--cursor-hand);
    transition: border-color 140ms var(--ease-out), background-color 140ms var(--ease-out);
  }
  .drop-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2.125rem;
    height: 2.125rem;
    margin-bottom: 0.125rem;
    border-radius: var(--radius-control);
    background: var(--card);
    color: var(--muted-foreground);
    box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--border) 65%, transparent);
  }
  .drop-title {
    font-size: var(--text-13);
    font-weight: 500;
  }
  .drop-sub {
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }
  .drop:hover,
  .drop.over {
    border-color: color-mix(in oklch, var(--foreground) 32%, transparent);
    background: var(--accent);
  }
  .drop:hover .drop-icon,
  .drop.over .drop-icon {
    color: var(--foreground);
  }
  .drop:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }
</style>
