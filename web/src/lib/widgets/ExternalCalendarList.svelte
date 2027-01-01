<script lang="ts">
  import { t as tr } from "../core/i18n";
  import { CalendarAccess, CalendarLoadState, CalendarProvider, type ExternalCalendar } from "../core/pb/todopia/sync/v1/entities_pb";
  import type { Commands } from "../commands";
  import { takeLinkWish, type LinkWish } from "../model/calendar-intent";
  import { isLink, serviceName } from "../model/calendar-providers";
  import { calendarGroups, calendarStatus, updatedAgo, WORK_ACCOUNT_HELP } from "../model/external-calendars";
  import { HUES, hueOf } from "../model/list";
  import type { SyncEngine } from "../sync";
  import { Icon } from "../ui";
  import CalendarLinkForm from "./CalendarLinkForm.svelte";
  import CommandMenu from "./CommandMenu.svelte";
  import type { MenuEntry } from "./CommandMenuView.svelte";
  import FullVersion from "./FullVersion.svelte";

  // Feather arrow-up-right: quiet external-link cue on the work-account help footer.
  const ARROW_UP_RIGHT = '<line x1="7" y1="17" x2="17" y2="7"></line><polyline points="7 7 17 7 17 17"></polyline>';

  // The external calendars' rows (spec 2026-11-27 §5.2, ADR 0045), shared by the Calendars window (`compact`) and
  // Settings → Connected calendars: each account (its email, its state: "Reconnect needed" with a Reconnect button,
  // "Can't reach Google Calendar", "Loading…"; in Settings its last sync and Disconnect…) with its calendars, a row a
  // switch in the calendar's hue — a click shows or hides it, `⌥`-click shows it alone; "Loading…" and "Too many events
  // to show" on the row. A row's `⋯` (or a right-click): Colour (the eight hues) and Show only this; an account's `⋯`:
  // Refresh, Disconnect…. Calendar links (ADR 0084) stand together under "Calendar links": a row each, whose `⋯` also
  // renames it, replaces its link and removes it; one that stopped working says so. Below: Show all · Hide all, the
  // connect offers and "Can't connect a work account?". The link's form stands in the list's place while it is open.
  // Every action is a command; nothing here writes the store.
  let { engine, commands, compact = false, now = Date.now }: { engine: SyncEngine; commands: Commands; compact?: boolean; now?: () => number } = $props();

  type Entry = MenuEntry;
  let menu = $state.raw<{ entries: Entry[]; anchor?: HTMLElement; at?: { x: number; y: number } }>();

  // The link form, open with what `⌘K` asked for or a button here.
  let form = $state.raw<LinkWish | undefined>(takeLinkWish());
  // The calendar being renamed and its text.
  let renaming = $state<{ id: string; name: string }>();

  const groups = $derived(calendarGroups(engine));
  const accounts = $derived(groups.filter((g) => !isLink(g.account)));
  const links = $derived(groups.filter((g) => isLink(g.account)));
  // The command runner's arguments are typed per id; these rows pass each command its own.
  const loose = $derived(commands as unknown as { run(id: string, ...args: unknown[]): unknown; available(id: string, ...args: unknown[]): boolean });
  const run = (id: string, args?: unknown) => (args === undefined ? loose.run(id) : loose.run(id, args));
  const can = (id: string, args?: unknown) => (args === undefined ? loose.available(id) : loose.available(id, args));

  function calendarMenu(id: string, color: string): Entry[] {
    return [
      { id: "calendars.showOnly", args: { id } },
      { header: tr("Colour") },
      ...HUES.map((h) => ({ id: "calendars.setColor" as const, args: { id, hue: h }, dot: `var(--pop-${h}-ink)`, checked: h === hueOf(color) })),
    ];
  }
  const linkMenu = (account: string, id: string, name: string, color: string): Entry[] => [
    { id: "calendars.rename", args: { id, name }, label: tr("Rename…"), onchoose: () => (renaming = { id, name }) },
    { id: "calendars.connect", args: { provider: "link" }, label: tr("Replace link…"), onchoose: () => (form = { source: "link", account }) },
    { id: "calendars.refresh", args: { account }, label: tr("Refresh") },
    { divider: true },
    ...calendarMenu(id, color),
    { divider: true },
    { id: "calendars.disconnect", args: { account }, label: tr("Remove…") },
  ];
  // A way per service, the ones this server has (ADR 0084). Google alone keeps its own button.
  /** On Chill nothing connects and what is connected is paused (ADR 0110): one line says so in the offers' place. */
  const chill = $derived(can("billing.upgrade"));
  const more = $derived(can("calendars.connect", { provider: "link" }));
  const addMenu = (): Entry[] => [
    { id: "calendars.connect", args: { provider: "google" }, label: "Google Calendar" },
    { id: "calendars.connect", args: { provider: "outlook" }, label: "Outlook", onchoose: () => (form = { source: "outlook" }) },
    { id: "calendars.connect", args: { provider: "icloud" }, label: "iCloud Calendar", onchoose: () => (form = { source: "icloud" }) },
    { id: "calendars.connect", args: { provider: "link" }, label: tr("Other calendar link"), onchoose: () => (form = { source: "link" }) },
  ];
  function rename() {
    const r = renaming;
    renaming = undefined;
    if (r && r.name.trim() !== "") run("calendars.rename", { id: r.id, name: r.name });
  }
  const focusAll = (el: HTMLInputElement) => {
    el.focus();
    el.select();
  };
  const accountMenu = (account: string): Entry[] => [
    { id: "calendars.refresh", args: { account } },
    { id: "calendars.disconnect", args: { account } },
  ];
  const ms = (t: { seconds: bigint; nanos: number } | undefined) => (t === undefined ? undefined : Number(t.seconds) * 1000 + Math.floor(t.nanos / 1e6));
</script>

{#snippet row(c: ExternalCalendar, entries: Entry[])}
  {@const hue = hueOf(c.color)}
  <li
    class="row"
    data-calendar-id={c.id}
    style:--hue-ink="var(--pop-{hue}-ink)"
    oncontextmenu={(e) => {
      e.preventDefault();
      menu = { entries, at: { x: e.clientX, y: e.clientY } };
    }}
  >
    {#if renaming?.id === c.id}
      <input
        class="rename"
        aria-label={tr("Calendar name")}
        maxlength="200"
        bind:value={renaming.name}
        {@attach focusAll}
        onblur={rename}
        onkeydown={(e) => {
          if (e.key === "Enter") rename();
          else if (e.key === "Escape") {
            // The field's own Escape: the window behind it stays.
            e.stopPropagation();
            renaming = undefined;
          }
        }}
      />
    {:else}
      <button
        type="button"
        class="toggle"
        role="checkbox"
        aria-checked={!c.hidden}
        onclick={(e) => run(e.altKey ? "calendars.showOnly" : "calendars.toggle", { id: c.id })}
      >
        <span class="box" class:on={!c.hidden} aria-hidden="true">{#if !c.hidden}<Icon name="check" size={12} />{/if}</span>
        <span class="name">{c.name}</span>
        {#if c.loadState === CalendarLoadState.LOADING && !c.hidden}<span class="note">{tr("Loading…")}</span>{/if}
        {#if c.loadState === CalendarLoadState.TOO_LARGE}<span class="note">{tr("Too many events to show")}</span>{/if}
      </button>
    {/if}
    <button type="button" class="more" aria-label={tr("{name} options", { name: c.name })} onclick={(e) => (menu = { entries, anchor: e.currentTarget })}>
      <Icon name="more-horizontal" size={16} />
    </button>
  </li>
{/snippet}

<div class="calendars" class:compact>
  {#if form}
    <CalendarLinkForm {commands} source={form.source} account={form.account} email={groups.find((g) => g.account.id === form?.account)?.account.email} onclose={() => (form = undefined)} />
  {:else}
    {#each accounts as g (g.account.id)}
      {@const status = calendarStatus(g.account, g.calendars)}
      <section class="account" data-account-id={g.account.id} aria-label={g.account.email}>
        <div class="account-head">
          <div class="account-meta">
            <span class="email">{g.account.email}</span>
            {#if !compact}
              <p class="state">{updatedAgo(ms(g.account.lastSyncedAt), now())}</p>
            {/if}
          </div>
          <div class="account-actions">
            {#if !compact}
              <button type="button" class="disconnect" onclick={() => run("calendars.disconnect", { account: g.account.id })}>{tr("Disconnect…")}</button>
            {/if}
            <!-- Only while the menu has an entry: the demo has neither Refresh nor Disconnect (server commands). -->
            {#if can("calendars.refresh", { account: g.account.id }) || can("calendars.disconnect", { account: g.account.id })}
              <button type="button" class="more" aria-label={tr("{email} options", { email: g.account.email })} aria-haspopup="menu" onclick={(e) => (menu = { entries: accountMenu(g.account.id), anchor: e.currentTarget })}>
                <Icon name="more-horizontal" size={16} />
              </button>
            {/if}
          </div>
        </div>
        {#if chill}
          <p class="state">{tr("Paused")}</p>
        {:else if status === "reconnect"}
          <p class="state warn">{tr("Reconnect needed")} <button type="button" class="link" onclick={() => (g.account.provider === CalendarProvider.ICLOUD ? (form = { source: "icloud", account: g.account.id }) : run("calendars.connect"))}>{tr("Reconnect")}</button></p>
        {:else if status === "unreachable"}
          <p class="state warn">{tr("Can't reach {service}", { service: serviceName(g.account) })}</p>
        {:else if status === "loading"}
          <p class="state">{tr("Loading…")}</p>
        {/if}
        <ul class="rows">
          {#each g.calendars as c (c.id)}
            {@render row(c, calendarMenu(c.id, c.color))}
          {/each}
        </ul>
      </section>
    {/each}
    {#if links.length > 0}
      <section class="account" data-links aria-label={tr("Calendar links")}>
        <div class="account-head"><span class="email">{tr("Calendar links")}</span></div>
        <ul class="rows">
          {#each links as g (g.account.id)}
            {@const status = calendarStatus(g.account, g.calendars)}
            {#each g.calendars as c (c.id)}
              {@render row(c, linkMenu(g.account.id, c.id, c.name, c.color))}
              {#if chill}
                <li class="state" data-link-state={g.account.id}>{tr("Paused")}</li>
              {:else if status === "reconnect"}
                <li class="state warn" data-link-state={g.account.id}>
                  {tr("This link stopped working")} <button type="button" class="link" onclick={() => (form = { source: "link", account: g.account.id })}>{tr("Replace link…")}</button>
                </li>
              {:else if status === "unreachable"}
                <li class="state warn" data-link-state={g.account.id}>{tr("Can't reach {service}", { service: serviceName(g.account) })}</li>
              {:else if c.access === CalendarAccess.FREE_BUSY}
                <li class="state" data-link-state={g.account.id}>{tr("This link shares only busy times. Publish the calendar with all details to see the names.")}</li>
              {:else if !compact}
                <li class="state">{serviceName(g.account)} · {updatedAgo(ms(g.account.lastSyncedAt), now())}</li>
              {/if}
            {/each}
          {/each}
        </ul>
      </section>
    {/if}
    {#if chill}<FullVersion {commands} what="calendars" paused={groups.length > 0} />{/if}
    {#if groups.length === 0 && (can("calendars.connect") || more)}
      <!-- No account yet (quiet UI 2026-12-15): two clean lines, one high-contrast Google CTA, and a hairline-separated help footer. -->
      <div class="empty">
        <p class="lead">{more ? tr("See your events beside your tasks. Todopia never edits them.") : tr("See your Google Calendar events beside your tasks. Todopia never edits them.")}</p>
        {#if can("calendars.connect")}
          <button type="button" class="connect primary" onclick={() => run("calendars.connect")}>
            <!-- Google's "G" in its four brand colours (Google's sign-in branding guidelines). -->
            <svg class="google" viewBox="0 0 48 48" aria-hidden="true">
              <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
              <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
              <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
              <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
            </svg>
            {tr("Connect Google Calendar")}
          </button>
        {/if}
        {#if more}
          <button type="button" class="connect primary" onclick={() => (form = { source: "outlook" })}>{tr("Connect Outlook")}</button>
          {#if can("calendars.connect", { provider: "icloud" })}
            <button type="button" class="connect primary" onclick={() => (form = { source: "icloud" })}>{tr("Connect iCloud Calendar")}</button>
          {/if}
          <button type="button" class="connect add" onclick={() => (form = { source: "link" })}><Icon name="plus" size={14} />{tr("Add a calendar link")}</button>
        {/if}
        {#if can("calendars.connect")}
          <a class="help" href={WORK_ACCOUNT_HELP} target="_blank" rel="noopener noreferrer">{tr("Can't connect a work account?")}<Icon paths={ARROW_UP_RIGHT} size={12} /></a>
        {/if}
      </div>
    {:else}
      <div class="foot">
        {#if more}
          <button type="button" class="connect add" aria-haspopup="menu" onclick={(e) => (menu = { entries: addMenu(), anchor: e.currentTarget })}><Icon name="plus" size={14} />{tr("Add calendar")}</button>
        {:else if can("calendars.connect")}
          <button type="button" class="connect add" onclick={() => run("calendars.connect")}><Icon name="plus" size={14} />{tr("Add Google account")}</button>
        {/if}
        {#if groups.length > 0 && !compact}
          <p class="all">
            <button type="button" class="link" disabled={!can("calendars.showAll")} onclick={() => run("calendars.showAll")}>{tr("Show all")}</button>
            <span aria-hidden="true">·</span>
            <button type="button" class="link" disabled={!can("calendars.hideAll")} onclick={() => run("calendars.hideAll")}>{tr("Hide all")}</button>
          </p>
        {/if}
      </div>
    {/if}
  {/if}
</div>
{#if menu}
  <CommandMenu {commands} entries={menu.entries} anchor={menu.anchor} at={menu.at} onclose={() => (menu = undefined)} />
{/if}

<style>
  .calendars {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    font-size: var(--text-13);
  }
  .account {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
  }
  .calendars:not(.compact) .account {
    gap: 0;
    padding: 0.75rem var(--space-4) 0.5rem;
    border-radius: var(--radius-lg);
    background: var(--card);
  }
  .compact .account + .account {
    padding-top: 0.5rem;
    border-top: 1px solid color-mix(in oklch, var(--border) 45%, transparent);
  }
  .account-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0 0.25rem;
  }
  .calendars:not(.compact) .account-head {
    padding: 0 0 0.625rem;
  }
  .account-meta {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .account-actions {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 0.25rem;
  }
  .email {
    min-width: 0;
    overflow: hidden;
    color: var(--muted-foreground);
    font-size: var(--text-11);
    font-weight: 500;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .calendars:not(.compact) .email {
    color: var(--foreground);
    font-size: var(--text-13);
  }
  .state {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }
  .state.warn {
    padding-bottom: 0.5rem;
    color: var(--pop-amber-ink);
  }
  .rows {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .calendars:not(.compact) .rows {
    margin-inline: -0.375rem;
    padding-top: 0.375rem;
    border-top: 1px solid var(--background);
  }
  .row {
    display: flex;
    align-items: center;
    border-radius: var(--radius-control);
  }
  .row:hover {
    background: var(--accent);
  }
  .toggle {
    display: flex;
    flex: 1 1 auto;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    padding: 0.25rem 0.375rem;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: var(--cursor-hand);
  }
  .calendars:not(.compact) .toggle {
    padding: 0.375rem 0.375rem;
  }
  .box {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 1rem;
    height: 1rem;
    box-sizing: border-box;
    border: 1.5px solid var(--hue-ink);
    border-radius: var(--radius-check, var(--radius-control));
    color: var(--background);
  }
  .box.on {
    background: var(--hue-ink);
  }
  .name {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .rename {
    flex: 1 1 auto;
    min-width: 0;
    margin: 0.125rem 0.375rem;
    padding: 0.125rem 0.375rem;
    border: 1px solid transparent;
    border-radius: var(--radius-control);
    background: color-mix(in oklch, var(--foreground) 7%, transparent);
    color: inherit;
    font: inherit;
  }
  li.state {
    padding: 0 0.375rem 0.375rem 1.875rem;
    line-height: 1.4;
  }
  .note {
    flex: none;
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }
  .more {
    display: inline-flex;
    flex: none;
    padding: 0.25rem;
    border: 0;
    border-radius: var(--radius-control);
    background: none;
    color: var(--muted-foreground);
    cursor: var(--cursor-hand);
  }
  .row .more {
    opacity: 0;
  }
  .row:hover .more,
  .row .more:focus-visible {
    opacity: 1;
  }
  .disconnect {
    height: 1.625rem;
    padding: 0 0.5rem;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-12);
    font-weight: 500;
    cursor: var(--cursor-hand);
  }
  @media (hover: hover) and (pointer: fine) {
    .disconnect:hover {
      background: color-mix(in oklab, var(--pop-red-ink) 12%, transparent);
      color: var(--pop-red-ink);
    }
    .more:hover {
      background: var(--accent);
      color: var(--foreground);
    }
  }
  .foot {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0.25rem;
  }
  .calendars:not(.compact) .foot {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding-top: 0.125rem;
  }
  .compact .foot {
    padding-top: 0.5rem;
    border-top: 1px solid color-mix(in oklch, var(--border) 45%, transparent);
  }
  .foot:empty {
    display: none;
  }
  /* The offer (quiet UI 2026-12-15): two balanced muted lines, one crisp Google CTA, and a hairline-separated help row. */
  .empty {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0.75rem;
    max-width: 18rem;
  }
  .calendars:not(.compact) .empty {
    max-width: none;
    padding: var(--space-4);
    border-radius: var(--radius-lg);
    background: var(--card);
  }
  .compact .empty {
    width: 15.75rem;
  }
  .lead {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-12);
    line-height: 1.5;
    text-wrap: pretty;
  }
  .google {
    flex: none;
    width: 0.9375rem;
    height: 0.9375rem;
  }
  .connect {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
  }
  .connect.primary {
    justify-content: center;
    height: 2.125rem;
    padding: 0 0.875rem;
    border-radius: var(--radius-control);
    background: var(--background);
    color: var(--foreground);
    font-size: var(--text-13);
    font-weight: 500;
    box-shadow:
      inset 0 0 0 1px color-mix(in oklch, var(--border) 82%, transparent),
      var(--shadow-xs);
  }
  .calendars:not(.compact) .connect.primary {
    align-self: flex-start;
  }
  .connect.add {
    width: 100%;
    height: 1.875rem;
    padding: 0 0.375rem;
    border-radius: var(--radius-control);
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }
  .calendars:not(.compact) .connect.add {
    width: auto;
    height: 2rem;
    padding: 0 0.75rem;
    background: var(--card);
    color: var(--foreground);
    font-size: var(--text-12);
    font-weight: 500;
    box-shadow:
      inset 0 0 0 1px color-mix(in oklch, var(--border) 72%, transparent),
      var(--shadow-xs);
  }
  @media (hover: hover) and (pointer: fine) {
    .connect.primary:hover {
      background: var(--accent);
      box-shadow:
        inset 0 0 0 1px color-mix(in oklch, var(--border) 95%, transparent),
        var(--shadow-sm);
    }
    .connect.add:hover {
      background: var(--accent);
      color: var(--foreground);
    }
    .calendars:not(.compact) .connect.add:hover {
      box-shadow:
        inset 0 0 0 1px color-mix(in oklch, var(--border) 95%, transparent),
        var(--shadow-sm);
    }
  }
  .all {
    display: flex;
    gap: 0.375rem;
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }
  .link,
  .connect {
    padding: 0;
    border: 0;
    background: none;
    color: var(--foreground);
    font: inherit;
    cursor: var(--cursor-hand);
  }
  .all .link {
    color: var(--muted-foreground);
  }
  @media (hover: hover) and (pointer: fine) {
    .all .link:not(:disabled):hover {
      color: var(--foreground);
    }
  }
  .link:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .help {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding-top: 0.625rem;
    border-top: 1px solid color-mix(in oklch, var(--border) 45%, transparent);
    color: var(--muted-foreground);
    font-size: var(--text-12);
    text-decoration: none;
  }
  .help :global(svg) {
    opacity: 0.7;
  }
  @media (hover: hover) and (pointer: fine) {
    .help:hover {
      color: var(--foreground);
    }
    .help:hover :global(svg) {
      opacity: 1;
    }
  }
</style>
