<script lang="ts">
  import { onMount, tick } from "svelte";
  import { createAssistantsClient, errorText, type AssistantErrorCode, type AssistantsClient, type ClientInfo } from "../../assistants";
  import { Button, Dialog } from "../../ui";
  import { markOf } from "./words";

  // The consent page (AI assistants spec §1.2, §3.1): the route `/app/connect/<request>` that `/oauth/authorize` sends
  // the browser to, a dialog over the planner (as the settings screen), loaded with `app`'s `ConnectHost` in a lazy
  // chunk of its own. It names who asks — a known assistant's name and host; another app's own name, "an app at
  // <host>" and a caution line; "an app on this computer" for a loopback or app-scheme redirect —, says what it will
  // see, and offers the write switch (on; only when the request asks to change tasks: the server grants `tasks:write`
  // only when asked and switched on) with Allow and Cancel. The answer carries the switch and the browser's time
  // zone (stored on the connection, never in the person's settings); the server answers the assistant's redirect,
  // where the browser goes (`assign`), and the page says "Done — go back to …". The request and the answer are server
  // calls the page awaits, like sign-in: not the person's data, so invariant 1 is untouched, and no command (the
  // authorization flow is not a planner action, as the auth screens' sign-in is not). `Esc` or a click outside closes it
  // without an answer (`onclose`): the request waits out its 10 minutes and Back returns to it. Whenever the control
  // that had focus is disabled or replaced (an answer in flight, its outcome, "Try again"), focus moves to the line
  // that says what the page shows now (`data-line`, `tabindex="-1"`), so the dialog keeps `Esc` and `Tab`: they are
  // handled on its panel only.
  let {
    request,
    onclose,
    client = createAssistantsClient(),
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone,
    assign = (url: string) => location.assign(url),
  }: {
    /** The pending request's id (the route's). */
    request: string;
    onclose: () => void;
    client?: AssistantsClient;
    /** The browser's IANA zone, sent with the answer. */
    zone?: string;
    /** Sends the browser to the assistant's redirect (tests pass a fake). */
    assign?: (url: string) => void;
  } = $props();

  const titleId = $props.id();
  /** Who asks, once the request has loaded. */
  let asking = $state<ClientInfo>();
  /** The request asks to change tasks too (`tasks:write`): only then is there a switch. */
  let canWrite = $state(false);
  /** Why the request could not load; `expired` and `not_found` read as expired. */
  let failure = $state<AssistantErrorCode>();
  /** Why the answer failed (the buttons are offered again). */
  let refused = $state<AssistantErrorCode>();
  let write = $state(true);
  let busy = $state(false);
  let done = $state(false);
  let box = $state<HTMLElement>();

  /** The lines focus can move to: each element carries its name in `data-line`. */
  type Line = "title" | "loading" | "failed" | "gone" | "refused" | "done";
  /** Focuses `line` once the flush that shows it is done. */
  async function focusLine(line: Line) {
    await tick();
    box?.querySelector<HTMLElement>(`[data-line="${line}"]`)?.focus();
  }
  /** The line that says what the page shows now, once a request or an answer has settled. */
  const settled = (): Line => (done ? "done" : gone(failure) ? "gone" : failure ? "failed" : refused ? "refused" : "title");

  /** The server no longer has the request: expired, answered already, or never one (spec §3.1: 404 on read, 410 on answer). */
  const gone = (code: AssistantErrorCode | undefined) => code === "expired" || code === "not_found";
  const where = (c: ClientInfo) => (c.native ? "an app on this computer" : c.known ? c.host : `an app at ${c.host}`);

  /** Loads the request; `again`: "Try again", whose button "Loading…" replaces (on mount the dialog places focus itself). */
  async function load(again = false) {
    failure = undefined;
    if (again) void focusLine("loading");
    const r = await client.request(request);
    if (r.ok) {
      asking = r.value.client;
      canWrite = r.value.scopes.includes("tasks:write");
    } else failure = r.code;
    if (again) void focusLine(settled());
  }
  onMount(() => void load());

  async function answer(allow: boolean) {
    if (busy || done) return;
    busy = true;
    refused = undefined;
    // The buttons and the switch are disabled meanwhile: focus waits on the heading.
    void focusLine("title");
    const r = await client.decide(request, { allow, write: write && canWrite, zone });
    busy = false;
    if (!r.ok) {
      if (gone(r.code)) failure = r.code;
      else refused = r.code;
    } else {
      done = true;
      assign(r.value.redirect);
    }
    void focusLine(settled());
  }
</script>

<Dialog labelledby={titleId} {onclose}>
  <div class="consent" bind:this={box}>
    {#if asking && !gone(failure)}
      <span class="mark" aria-hidden="true">{markOf(asking.known, asking.name)}</span>
      <div class="who">
        <h2 class="title" id={titleId} tabindex="-1" data-line="title">{asking.name} wants to use your todopia</h2>
        <p class="note">{where(asking)}</p>
      </div>
      {#if done}
        <p class="line" role="status" tabindex="-1" data-line="done">Done — go back to {asking.name}.</p>
      {:else}
        {#if !asking.known}<p class="line caution">Only allow apps you trust.</p>{/if}
        <p class="line">It will be able to see your tasks, lists, tags and calendar.</p>
        {#if canWrite}
          <label class="line write">
            <!-- `checked` + `onchange`, not `bind:checked`: the binding's runtime helper would land in the shell's shared chunk. -->
            <input type="checkbox" role="switch" class="switch" checked={write} disabled={busy} onchange={(e) => (write = e.currentTarget.checked)} />
            Let it create and change tasks — every change can be undone in Settings.
          </label>
        {/if}
        {#if refused}<p class="line alert" role="alert" tabindex="-1" data-line="refused">{errorText(refused)}</p>{/if}
        <div class="actions">
          <Button variant="primary" disabled={busy} onclick={() => answer(true)}>Allow</Button>
          <Button disabled={busy} onclick={() => answer(false)}>Cancel</Button>
        </div>
      {/if}
    {:else}
      <h2 class="title" id={titleId}>Connect an assistant</h2>
      {#if gone(failure)}
        <p class="line" role="alert" tabindex="-1" data-line="gone">{errorText("expired")}</p>
      {:else if failure}
        <p class="line alert" role="alert" tabindex="-1" data-line="failed">{errorText(failure)}</p>
        <div class="actions"><Button onclick={() => load(true)}>Try again</Button></div>
      {:else}
        <p class="line note" role="status" tabindex="-1" data-line="loading">Loading…</p>
      {/if}
    {/if}
  </div>
</Dialog>

<style>
  /* A line focused so the dialog keeps the keys is not a control: no ring. */
  [data-line]:focus {
    outline: none;
  }
  .consent {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .who {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .title {
    margin: 0;
    font-size: var(--text-18);
    font-weight: 600;
    letter-spacing: -0.01em;
    overflow-wrap: anywhere;
  }
  .line,
  .note {
    margin: 0;
    font-size: var(--text-15);
    overflow-wrap: anywhere;
  }
  .note {
    color: var(--muted-foreground);
  }
  .caution {
    color: var(--pop-amber-ink);
    font-weight: 500;
  }
  .alert {
    color: var(--pop-red-ink);
  }
  .mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2.5rem;
    height: 2.5rem;
    border-radius: var(--radius-sm);
    background: var(--muted);
    color: var(--muted-foreground);
    font-size: var(--text-15);
    font-weight: 600;
  }
  .write {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
    cursor: var(--cursor-hand);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  /* The settings' switch (`features/account/Switch`, out of reach of this feature): a native checkbox drawn as a track
     with a knob. */
  .switch {
    appearance: none;
    position: relative;
    flex: none;
    width: 2.25rem;
    height: 1.25rem;
    margin: 0;
    border-radius: var(--radius-control);
    background: var(--border);
    cursor: var(--cursor-hand);
    transition: background-color var(--transition-duration-fast) var(--ease-out);
  }
  .switch:disabled {
    cursor: var(--cursor-arrow);
  }
  .switch::after {
    content: "";
    position: absolute;
    top: 0.125rem;
    left: 0.125rem;
    width: 1rem;
    height: 1rem;
    border-radius: max(0px, calc(var(--radius-control) - 0.125rem));
    background: var(--background);
    box-shadow: var(--shadow-xs);
    transition: translate var(--transition-duration-fast) var(--ease-out);
  }
  .switch:checked {
    background: var(--primary);
  }
  .switch:checked::after {
    translate: 1rem 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .switch,
    .switch::after {
      transition: none;
    }
  }
</style>
