<script lang="ts">
  import { onMount, tick } from "svelte";
  import { t } from "../../core/i18n";
  import { site } from "../../core/site";
  import { createAssistantsClient, errorText, type AssistantErrorCode, type AssistantsClient, type ClientInfo, type Sees } from "../../assistants";
  import { Button, Dialog } from "../../ui";
  import AssistantMark from "./AssistantMark.svelte";

  // The consent page (AI assistants spec §1.2, §3.1): the route `/app/connect/<request>` that `/oauth/authorize` sends
  // the browser to, a dialog over the planner (as the settings screen), loaded with `app`'s `ConnectHost` in a lazy
  // chunk of its own. It names who asks — a known assistant's name and host; another app's own name, "an app at
  // <host>" and a caution line; "an app on this computer" for a loopback or app-scheme redirect —, says what it will
  // see, and offers the write switch (on; only when the request asks to change tasks: the server grants `tasks:write`
  // only when asked and switched on) with Allow and Cancel. Money and Journal are two checkboxes (ADR 0103), ticked for a
  // first assistant and as they are now once one is connected, for they are the account's: a line then says they hold
  // for every assistant. The answer carries the switch, the two and the browser's time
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
  let sees = $state<Sees>({ money: false, journal: false });
  /** Another assistant is connected: the two hold for it too. */
  let shared = $state(false);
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
  const where = (c: ClientInfo) => (c.native ? t("An app on this computer") : c.known ? c.host : t("An app at {host}", { host: c.host }));

  const PAGES: { page: keyof Sees; name: string; hint: string }[] = [
    { page: "money", name: t("Money"), hint: t("Your accounts and everything you spend and earn") },
    { page: "journal", name: t("Journal"), hint: t("Your moods and everything you wrote") },
  ];

  /** Loads the request; `again`: "Try again", whose button "Loading…" replaces (on mount the dialog places focus itself). */
  async function load(again = false) {
    failure = undefined;
    if (again) void focusLine("loading");
    const r = await client.request(request);
    if (r.ok) {
      asking = r.value.client;
      canWrite = r.value.scopes.includes("tasks:write");
      sees = { money: r.value.sees.money, journal: r.value.sees.journal };
      shared = r.value.sees.shared;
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
    const r = await client.decide(request, { allow, write: write && canWrite, sees: { ...sees }, zone });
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

<Dialog labelledby={titleId} size="xs" {onclose}>
  <div class="consent" bind:this={box}>
    {#if asking && !gone(failure)}
      <!-- Who connects to what: the assistant's mark, a dotted bridge, todopia's logo. -->
      <div class="bridge" aria-hidden="true">
        <AssistantMark known={asking.known} size="lg" />
        <span class="dots"><i></i><i></i><i></i></span>
        <span class="app"><img src={site.mark?.icon ?? "/logo.webp"} alt="" draggable="false" /></span>
      </div>
      <div class="who">
        <h2 class="title" id={titleId} tabindex="-1" data-line="title">{t("Connect {name} to todopia", { name: asking.name })}</h2>
        <p class="note">{where(asking)}</p>
      </div>
      {#if done}
        <p class="line done" role="status" tabindex="-1" data-line="done">{t("Done — go back to {name}.", { name: asking.name })}</p>
      {:else}
        {#if !asking.known}<p class="line caution">{t("Only allow apps you trust.")}</p>{/if}
        <ul class="grants">
          <li class="grant">
            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
            <span class="text">
              <span class="name">{t("View tasks, lists, tags, goals & calendar")}</span>
              <span class="hint">{t("Habits, sleep, books and the pinboard too.")}</span>
            </span>
            <span class="badge">{t("Always")}</span>
          </li>
          {#each PAGES as { page, name, hint } (page)}
            <li class="grant page" data-page={page}>
              <label class="text" for="{titleId}-{page}">
                <span class="name" id="{titleId}-{page}-name">{name}</span>
                <span class="hint" id="{titleId}-{page}-hint">{hint}</span>
              </label>
              <input id="{titleId}-{page}" type="checkbox" class="tick" aria-labelledby="{titleId}-{page}-name" aria-describedby="{titleId}-{page}-hint" checked={sees[page]} disabled={busy} onchange={(e) => (sees[page] = e.currentTarget.checked)} />
            </li>
          {/each}
          {#if canWrite}
            <li class="grant">
              <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
              <label class="text" for="{titleId}-write">
                <span class="name" id="{titleId}-write-name">{t("Create and edit tasks")}</span>
                <span class="hint" id="{titleId}-write-hint">{t("Every change can be undone in Settings, except deleting from the trash")}</span>
              </label>
              <!-- `checked` + `onchange`, not `bind:checked`: the binding's runtime helper would land in the shell's shared chunk. -->
              <input id="{titleId}-write" type="checkbox" role="switch" class="switch" aria-labelledby="{titleId}-write-name" aria-describedby="{titleId}-write-hint" checked={write} disabled={busy} onchange={(e) => (write = e.currentTarget.checked)} />
            </li>
          {/if}
        </ul>
        {#if shared}<p class="trust">{t("Money and Journal are the same for every assistant you connect.")}</p>{/if}
        {#if refused}<p class="line alert" role="alert" tabindex="-1" data-line="refused">{errorText(refused)}</p>{/if}
        <div class="actions">
          <Button disabled={busy} onclick={() => answer(false)}>{t("Cancel")}</Button>
          <Button variant="primary" disabled={busy} onclick={() => answer(true)}>{t("Allow")}</Button>
        </div>
        <p class="trust">{t("You can disconnect it anytime in Settings → AI assistants.")}</p>
      {/if}
    {:else}
      <h2 class="title" id={titleId}>{t("Connect an assistant")}</h2>
      {#if gone(failure)}
        <p class="line" role="alert" tabindex="-1" data-line="gone">{errorText("expired")}</p>
      {:else if failure}
        <p class="line alert" role="alert" tabindex="-1" data-line="failed">{errorText(failure)}</p>
        <div class="actions"><Button onclick={() => load(true)}>{t("Try again")}</Button></div>
      {:else}
        <p class="line note" role="status" tabindex="-1" data-line="loading">{t("Loading…")}</p>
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
    text-align: center;
  }
  .bridge {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-3);
    padding-top: var(--space-1);
  }
  .bridge :global(.mark),
  .app {
    border: 1px solid var(--border);
  }
  .app {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2.5rem;
    height: 2.5rem;
    border-radius: var(--radius-md);
    background: var(--muted);
  }
  .app img {
    width: 1.5rem;
    height: 1.5rem;
    object-fit: contain;
  }
  .dots {
    display: inline-flex;
    gap: 4px;
  }
  .dots i {
    width: 3px;
    height: 3px;
    border-radius: 50%;
    background: var(--muted-foreground);
    opacity: 0.5;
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
  /* What it gets, one row a permission, in one inset box. */
  .grants {
    margin: 0;
    padding: 0;
    list-style: none;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: color-mix(in oklab, var(--muted) 50%, transparent);
    text-align: start;
  }
  .grant {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    min-height: 2.75rem;
    padding: var(--space-3) var(--space-4);
  }
  .grant + .grant {
    border-top: 1px solid var(--border);
  }
  /* Parts of what it views: under that row's text, with no line between. */
  .grant.page {
    min-height: 0;
    padding-top: 0;
    padding-inline-start: calc(var(--space-4) + 1rem + var(--space-3));
    border-top: 0;
  }
  .tick {
    flex: none;
    width: 1rem;
    height: 1rem;
    margin: 0;
    accent-color: var(--primary);
    cursor: var(--cursor-hand);
  }
  .tick:disabled {
    cursor: var(--cursor-arrow);
  }
  .icon {
    flex: none;
    width: 1rem;
    height: 1rem;
    fill: none;
    stroke: var(--muted-foreground);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  label.text {
    cursor: var(--cursor-hand);
  }
  .name {
    font-size: var(--text-14);
    font-weight: 500;
  }
  .hint {
    font-size: var(--text-12);
    color: var(--muted-foreground);
  }
  .badge {
    flex: none;
    padding: 2px var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--muted);
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }
  .actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-2);
  }
  .actions :global(.btn) {
    width: 100%;
    height: 2.25rem;
  }
  .actions:has(> :global(:only-child)) {
    grid-template-columns: 1fr;
  }
  .trust {
    margin: calc(-1 * var(--space-1)) 0 0;
    font-size: var(--text-12);
    color: var(--muted-foreground);
  }
  /* The settings' switch (`features/account/Switch`, out of reach of this feature): a native checkbox drawn as a track
     with a knob. */
  .switch {
    appearance: none;
    position: relative;
    flex: none;
    width: 2.125rem;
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
    translate: 0.875rem 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .switch,
    .switch::after {
      transition: none;
    }
  }
</style>
