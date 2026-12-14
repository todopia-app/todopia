<script lang="ts">
  import type { Commands } from "../../commands";
  import type { ConnectNotice } from "../../model/connect-result";
  import { WORK_ACCOUNT_HELP } from "../../model/external-calendars";
  import type { SyncEngine } from "../../sync";
  import { calendarGroups } from "../../model/external-calendars";
  import { Icon, Popover } from "../../ui";
  import CommandMenu from "../../widgets/CommandMenu.svelte";
  import ExternalCalendarList from "../../widgets/ExternalCalendarList.svelte";

  // The Calendars window (spec 2026-11-27 §5.2, ADR 0045), a lazy chunk the calendar's toolbar opens under its
  // Calendars button: the accounts and their calendars' switches (`ExternalCalendarList`), open across toggles so
  // several calendars change in a row with the grid behind it updating live; `Esc` or a press outside closes it. After
  // a connect came back (`#calendars=<result>`) it opens with that result's notice.
  let {
    engine,
    commands,
    anchor,
    notice,
    onclose,
  }: { engine: SyncEngine; commands: Commands; anchor: HTMLElement | null; notice?: ConnectNotice; onclose: () => void } = $props();

  // While the window shows, its button says so (`aria-haspopup` + `aria-expanded`): screen readers hear it, and the app's
  // tooltip keeps off the button instead of covering the window (spec 2026-11-30-tooltips). Set here, in the lazy
  // window, since the shell has no room for an `IconButton` prop (ADR 0053). The button is the view switch (quiet UI
  // 2026-12-13: the window opens from its menu), a menu's own: its `aria-haspopup` comes back on close.
  $effect(() => {
    const button = anchor?.querySelector("button");
    const popup = button?.getAttribute("aria-haspopup");
    button?.setAttribute("aria-haspopup", "dialog");
    button?.setAttribute("aria-expanded", "true");
    return () => {
      if (popup) button?.setAttribute("aria-haspopup", popup);
      else button?.removeAttribute("aria-haspopup");
      button?.setAttribute("aria-expanded", "false");
    };
  });

  // Keyboard-first (as the theme window): focus goes to the first switch when it opens (from `⌘K` too), or to the connect
  // offer without an account; `Esc` gives it back to the toolbar's button (`returnFocus`).
  // Show all / Hide all in the title's ⋯ (owner 2026-11-30): rare, so out of the list's way.
  let more = $state<HTMLElement>();
  let menuOpen = $state(false);
  const hasCalendars = $derived(calendarGroups(engine).some((g) => g.calendars.length > 0));
  let box = $state<HTMLElement>();
  let focused = false;
  $effect(() => {
    if (!box || focused) return;
    focused = true;
    box.querySelector<HTMLElement>('[role="checkbox"], .connect')?.focus({ preventScroll: true });
  });
</script>

<Popover {anchor} open label="Calendars" placement="bottom-start" isInside={(t) => t.closest('[role="menu"]') !== null} onclose={() => onclose()} returnFocus={() => anchor?.querySelector("button")}>
  <div class="window" bind:this={box}>
    <div class="head">
      <h2 class="title">Calendars</h2>
      {#if hasCalendars}
        <button bind:this={more} type="button" class="more" aria-label="Calendars options" aria-haspopup="menu" aria-expanded={menuOpen} onclick={() => (menuOpen = !menuOpen)}>
          <Icon name="more-horizontal" size={16} />
        </button>
      {/if}
    </div>
    {#if notice}
      <p class="notice" class:error={notice.tone === "error"} role="status">
        {notice.message}
        {#if notice.help}<a href={WORK_ACCOUNT_HELP} target="_blank" rel="noopener noreferrer">Learn more</a>{/if}
      </p>
    {/if}
    <ExternalCalendarList {engine} {commands} compact />
  </div>
</Popover>
{#if menuOpen}
  <CommandMenu {commands} anchor={more} entries={[{ id: "calendars.showAll" }, { id: "calendars.hideAll" }]} onclose={() => (menuOpen = false)} />
{/if}

<style>
  .window {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    box-sizing: border-box;
    /* As wide as its content (owner 2026-11-30): the offer alone is narrower than a list of calendars. */
    width: max-content;
    min-width: 16rem;
    max-width: min(22rem, 90vw);
    max-height: min(32rem, 80vh);
    padding: 0.875rem 1rem;
    overflow-y: auto;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .more {
    display: inline-flex;
    padding: 0.25rem;
    border: 0;
    border-radius: var(--radius-control);
    background: none;
    color: var(--muted-foreground);
    cursor: var(--cursor-hand);
  }
  .more:hover,
  .more[aria-expanded="true"] {
    background: var(--accent);
    color: var(--foreground);
  }
  .title {
    margin: 0;
    font-size: var(--text-15);
    font-weight: var(--weight-title);
  }
  .notice {
    margin: 0;
    padding: 0.5rem 0.625rem;
    border-radius: var(--radius-control);
    background: var(--accent);
    font-size: var(--text-15);
  }
  .notice.error {
    color: var(--destructive);
  }
  .notice a {
    color: inherit;
  }
</style>
