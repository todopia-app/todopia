<script lang="ts">
  import { CalendarLoadState } from "../core/pb/todopia/sync/v1/entities_pb";
  import type { Commands } from "../commands";
  import { calendarGroups, calendarStatus, updatedAgo, WORK_ACCOUNT_HELP } from "../model/external-calendars";
  import { HUES, hueOf } from "../model/list";
  import type { SyncEngine } from "../sync";
  import { Icon } from "../ui";
  import CommandMenu from "./CommandMenu.svelte";

  // The external calendars' rows (spec 2026-11-27 §5.2, ADR 0045), shared by the Calendars window (`compact`) and
  // Settings → Connected calendars: each account (its email, its state: "Reconnect needed" with a Reconnect button,
  // "Can't reach Google Calendar", "Loading…"; in Settings its last sync and Disconnect…) with its calendars, a row a
  // switch in the calendar's hue — a click shows or hides it, `⌥`-click shows it alone; "Loading…" and "Too many events
  // to show" on the row. A row's `⋯` (or a right-click): Colour (the eight hues) and Show only this; an account's `⋯`:
  // Refresh, Disconnect…. Below: Show all · Hide all, the connect offer and "Can't connect a work account?". Every
  // action is a command; nothing here writes the store.
  let { engine, commands, compact = false, now = Date.now }: { engine: SyncEngine; commands: Commands; compact?: boolean; now?: () => number } = $props();

  type Entry = { id: Parameters<Commands["run"]>[0]; args?: unknown; dot?: string; checked?: boolean } | { header: string };
  let menu = $state.raw<{ entries: Entry[]; anchor?: HTMLElement; at?: { x: number; y: number } }>();

  const groups = $derived(calendarGroups(engine));
  // The command runner's arguments are typed per id; these rows pass each command its own.
  const loose = $derived(commands as unknown as { run(id: string, ...args: unknown[]): unknown; available(id: string, ...args: unknown[]): boolean });
  const run = (id: string, args?: unknown) => (args === undefined ? loose.run(id) : loose.run(id, args));
  const can = (id: string, args?: unknown) => (args === undefined ? loose.available(id) : loose.available(id, args));

  function calendarMenu(id: string, color: string): Entry[] {
    return [
      { id: "calendars.showOnly", args: { id } },
      { header: "Colour" },
      ...HUES.map((h) => ({ id: "calendars.setColor" as const, args: { id, hue: h }, dot: `var(--pop-${h}-ink)`, checked: h === hueOf(color) })),
    ];
  }
  const accountMenu = (account: string): Entry[] => [
    { id: "calendars.refresh", args: { account } },
    { id: "calendars.disconnect", args: { account } },
  ];
  const ms = (t: { seconds: bigint; nanos: number } | undefined) => (t === undefined ? undefined : Number(t.seconds) * 1000 + Math.floor(t.nanos / 1e6));
</script>

<div class="calendars" class:compact>
  {#each groups as g (g.account.id)}
    {@const status = calendarStatus(g.account, g.calendars)}
    <section class="account" data-account-id={g.account.id} aria-label={g.account.email}>
      <div class="account-head">
        <span class="email">{g.account.email}</span>
        <!-- Only while the menu has an entry: the demo has neither Refresh nor Disconnect (server commands). -->
        {#if can("calendars.refresh", { account: g.account.id }) || can("calendars.disconnect", { account: g.account.id })}
          <button type="button" class="more" aria-label="{g.account.email} options" aria-haspopup="menu" onclick={(e) => (menu = { entries: accountMenu(g.account.id), anchor: e.currentTarget })}>
            <Icon name="more-horizontal" size={16} />
          </button>
        {/if}
      </div>
      {#if status === "reconnect"}
        <p class="state">Reconnect needed <button type="button" class="link" onclick={() => run("calendars.connect")}>Reconnect</button></p>
      {:else if status === "unreachable"}
        <p class="state">Can't reach Google Calendar</p>
      {:else if status === "loading"}
        <p class="state">Loading…</p>
      {/if}
      {#if !compact}
        <p class="state">{updatedAgo(ms(g.account.lastSyncedAt), now())}</p>
      {/if}
      <ul class="rows">
        {#each g.calendars as c (c.id)}
          {@const hue = hueOf(c.color)}
          <li
            class="row"
            data-calendar-id={c.id}
            style:--hue-ink="var(--pop-{hue}-ink)"
            oncontextmenu={(e) => {
              e.preventDefault();
              menu = { entries: calendarMenu(c.id, c.color), at: { x: e.clientX, y: e.clientY } };
            }}
          >
            <button
              type="button"
              class="toggle"
              role="checkbox"
              aria-checked={!c.hidden}
              onclick={(e) => run(e.altKey ? "calendars.showOnly" : "calendars.toggle", { id: c.id })}
            >
              <span class="box" class:on={!c.hidden} aria-hidden="true">{#if !c.hidden}<Icon name="check" size={12} />{/if}</span>
              <span class="name">{c.name}</span>
              {#if c.loadState === CalendarLoadState.LOADING && !c.hidden}<span class="note">Loading…</span>{/if}
              {#if c.loadState === CalendarLoadState.TOO_LARGE}<span class="note">Too many events to show</span>{/if}
            </button>
            <button type="button" class="more" aria-label="{c.name} options" onclick={(e) => (menu = { entries: calendarMenu(c.id, c.color), anchor: e.currentTarget })}>
              <Icon name="more-horizontal" size={16} />
            </button>
          </li>
        {/each}
      </ul>
      {#if !compact}
        <button type="button" class="link danger" onclick={() => run("calendars.disconnect", { account: g.account.id })}>Disconnect…</button>
      {/if}
    </section>
  {/each}
  {#if groups.length === 0 && can("calendars.connect")}
    <!-- No account yet (owner 2026-11-30): what the window is for, one offer, the work-account help quiet below it. -->
    <div class="empty">
      <p class="lead">See your Google Calendar events beside your tasks. Read-only: todopia never changes them.</p>
      <button type="button" class="connect primary" onclick={() => run("calendars.connect")}><Icon name="calendar" size={16} />Connect Google Calendar</button>
      <a class="help" href={WORK_ACCOUNT_HELP} target="_blank" rel="noopener noreferrer">Can't connect a work account?</a>
    </div>
  {:else}
  <div class="foot">
    {#if groups.length > 0 && !compact}
      <p class="all">
        <button type="button" class="link" disabled={!can("calendars.showAll")} onclick={() => run("calendars.showAll")}>Show all</button>
        <span aria-hidden="true">·</span>
        <button type="button" class="link" disabled={!can("calendars.hideAll")} onclick={() => run("calendars.hideAll")}>Hide all</button>
      </p>
    {/if}
    {#if can("calendars.connect")}
      <button type="button" class="connect add" onclick={() => run("calendars.connect")}><Icon name="plus" size={16} />Add Google account</button>
    {/if}
  </div>
  {/if}
</div>
{#if menu}
  <CommandMenu {commands} entries={menu.entries as never} anchor={menu.anchor} at={menu.at} onclose={() => (menu = undefined)} />
{/if}

<style>
  .calendars {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    font-size: var(--text-15);
  }
  .account {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
  }
  .account-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .email {
    min-width: 0;
    overflow: hidden;
    color: var(--muted-foreground);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .state {
    margin: 0;
    color: var(--muted-foreground);
  }
  .rows {
    margin: 0;
    padding: 0;
    list-style: none;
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
  .note {
    flex: none;
    color: var(--muted-foreground);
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
  .foot {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.25rem;
  }
  .foot:empty {
    display: none;
  }
  .empty {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0.75rem;
  }
  .lead {
    margin: 0;
    color: var(--muted-foreground);
  }
  .connect {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
  }
  .connect.primary {
    justify-content: center;
    height: 2.25rem;
    padding: 0 1rem;
    border-radius: var(--radius-control);
    background: var(--primary);
    color: var(--primary-foreground);
    font-weight: 600;
  }
  .connect.add {
    padding: 0.25rem 0.375rem;
    border-radius: var(--radius-control);
    color: var(--muted-foreground);
  }
  @media (hover: hover) and (pointer: fine) {
    .connect.primary:hover {
      background: color-mix(in oklab, var(--primary) 88%, var(--background));
    }
    .connect.add:hover {
      background: var(--accent);
      color: var(--foreground);
    }
  }
  .all {
    display: flex;
    gap: 0.375rem;
    margin: 0;
    color: var(--muted-foreground);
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
  .link:disabled {
    color: var(--muted-foreground);
    cursor: default;
  }
  .danger {
    align-self: flex-start;
    margin-top: 0.25rem;
    color: var(--destructive);
  }
  .help {
    align-self: center;
    color: var(--muted-foreground);
    font-size: var(--text-15);
    text-decoration: none;
  }
  .help:hover {
    color: var(--foreground);
    text-decoration: underline;
  }
</style>
