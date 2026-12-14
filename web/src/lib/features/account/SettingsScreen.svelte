<script module lang="ts">
  import type { SettingsSection } from "../../commands";

  // A section that is its own lazy chunk: the import starts at the first call and is memoised; a failed import is
  // forgotten, so the next visit tries again.
  function lazy<T>(load: () => Promise<T>): () => Promise<T> {
    let p: Promise<T> | undefined;
    return () => (p ??= load().catch((e: unknown) => {
      p = undefined;
      throw e;
    }));
  }

  // The Reminders section (M5c: it and the shared reminders editor would take the settings chunk over its budget);
  // it starts loading with this module.
  const loadRemindersSettings = lazy(() => import("./RemindersSettings.svelte"));
  loadRemindersSettings().catch(() => {});

  // The Storage section (M5d §8.6) is lazy the same way, but only loaded where it shows: a server that
  // stores no attachments never costs the visit its chunk (nor the attachment helpers it shares).
  const loadStorageSection = lazy(() => import("./StorageSection.svelte"));

  // The Import section (TickTick import spec §10): only loaded where it shows; the shell and this chunk carry its nav row.
  const loadImportSection = lazy(() => import("./ImportSection.svelte"));
  const loadCalendarsSection = lazy(() => import("./ConnectedCalendarsSection.svelte"));
  // The Weather section (weather spec §6): its search and location code only where it shows.
  const loadWeatherSection = lazy(() => import("./WeatherSection.svelte"));

  type Section = SettingsSection;
  /** The section in view, kept across visits in this page load: reopening settings returns to it. */
  let lastSection: Section = "calendar";
</script>

<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import type { AuthClient, Me, ProviderName } from "../../auth";
  import type { CalendarView, Commands, SidebarView } from "../../commands";
  import { settingsSections } from "../../commands/settings-sections";
  import { messageFor } from "../../commands/messages";
  import type { Account } from "../../model/account.svelte";
  import type { Notifications } from "../../model/notifications.svelte";
  import { Button, Dialog, Icon, IconButton, type ThemeChoice } from "../../ui";
  import AppearanceSection from "./AppearanceSection.svelte";
  import CalendarSection from "./CalendarSection.svelte";
  import DeleteAccountDialog from "./DeleteAccountDialog.svelte";
  import PasswordSection from "./PasswordSection.svelte";
  import ProvidersSection from "./ProvidersSection.svelte";
  import { providerRows } from "./settings";
  import TasksSection from "./TasksSection.svelte";

  // `/app/settings` (spec M1c §5.5), a dialog over the planner (settings polish 2026-11-21): the sections in a nav
  // on the left — the preferences (Calendar, Tasks, Reminders), a gap, the account (Account, Storage) — one section shown at a
  // time; `Esc`, × or the scrim goes home (`nav.home`). Account data is server data (ADR 0004): the sections load
  // `Me` and the enabled providers when the screen opens, and without a network only the email
  // (from the cached account) and the Calendar and Tasks preferences (local data) show. The delete dialog
  // is open while the route says so.
  let {
    account,
    auth,
    commands,
    notifications,
    calendar,
    view: sidebarView,
    section: routeSection,
    onsection,
    themeChoice,
    systemDark,
    onpreviewtheme,
    dialog,
    onclosedialog,
    billing = false,
    plan,
    assistants,
  }: {
    account: Account;
    auth: AuthClient;
    commands: Commands;
    notifications: Notifications;
    /** This device's view states: Day progress shown, scheduled tasks in the lists (read; changed by commands). */
    calendar: CalendarView;
    view: SidebarView;
    /** The section the route names (`⌘K` "Settings: Tasks", a nav click); without one, the last section shown. */
    section?: SettingsSection;
    onsection: (s: SettingsSection) => void;
    /** Appearance's picker (themes spec): the theme choice, the OS's scheme and the try-on. */
    themeChoice: ThemeChoice;
    systemDark: boolean;
    onpreviewtheme: (id: string | null) => void;
    dialog?: "deleteAccount";
    onclosedialog: () => void;
    /** Billing is on for this account (billing spec §5.4): the Plan section is offered. */
    billing?: boolean;
    /** Settings → Plan's body (billing spec §5.4): the billing feature's lazy section, handed in by `app`. */
    plan?: Snippet;
    /** Settings → AI assistants' body (AI assistants spec §1.1): the assistants feature's lazy section, handed in by `app`. */
    assistants?: Snippet;
  } = $props();

  type View =
    | { status: "loading" }
    | { status: "error"; message: string }
    | { status: "ready"; me: Me; enabled: ProviderName[] };

  let view = $state<View>({ status: "loading" });
  const email = $derived(account.account?.email ?? "");

  async function load() {
    const [me, providers] = await Promise.all([account.refreshMe(), auth.providers()]);
    if (!me.ok) {
      view = {
        status: "error",
        message:
          me.error.code === "network"
            ? "Account settings need a connection."
            : messageFor(me.error.code, me.error.retryAfter),
      };
      return;
    }
    // Without the provider list the linked providers still show (and can be unlinked).
    view = { status: "ready", me: me.value, enabled: providers.ok ? providers.value : [] };
  }

  onMount(() => {
    void load();
  });

  const section = $derived<Section>(routeSection ?? lastSection);
  const ids = $props.id();
  // The account's sections (one source with `⌘K`, `commands`' `settingsSections`); all but Account need the engine.
  const sections = $derived(settingsSections(account.account?.attachments, billing).filter((s) => s.id === "account" || account.engine));
  const preferences = $derived(sections.filter((s) => !s.account));
  const accountSections = $derived(sections.filter((s) => s.account));
  // A section that is not offered (no engine yet, no attachments on this server) falls back to the first offered.
  const shown = $derived(sections.find((s) => s.id === section) ?? sections[0]!);
  $effect(() => {
    lastSection = shown.id;
  });
  const close = () => commands.run("nav.home");
</script>

<Dialog labelledby="{ids}-title" size="xl" height="40rem" padding="none" sheet dataAttrs={{ "data-settings": "" }} onclose={close}>
  <div class="layout">
    <nav class="nav" aria-labelledby="{ids}-title">
      <h2 id="{ids}-title" class="nav-title">Settings</h2>
      <!-- Two groups, preferences then the account, apart by space alone: a heading in the nav read as one more item
           (owner, settings polish 2026-11-21). -->
      {#if preferences.length > 0}
        {#each preferences as s (s.id)}
          <button
            type="button"
            class="item"
            aria-current={shown.id === s.id ? "page" : undefined}
            onclick={() => onsection(s.id)}>{s.title}</button
          >
        {/each}
      {/if}
      {#each accountSections as s, i (s.id)}
        <button
          type="button"
          class="item"
          class:split={i === 0 && preferences.length > 0}
          aria-current={shown.id === s.id ? "page" : undefined}
          onclick={() => onsection(s.id)}>{s.title}</button
        >
      {/each}
    </nav>

    <div class="content">
      <header class="content-head">
        <h3 class="content-title">{shown.title}</h3>
        <IconButton label="Close" onclick={close}><Icon name="x" /></IconButton>
      </header>
      <div class="content-body">
        {#if shown.id === "appearance" && account.engine}
          <AppearanceSection {commands} engine={account.engine} userId={account.account?.userId} choice={themeChoice} {systemDark} onpreview={onpreviewtheme} />
        {:else if shown.id === "calendar" && account.engine}
          <CalendarSection {commands} engine={account.engine} userId={account.account?.userId} {calendar} />
        {:else if shown.id === "tasks" && account.engine}
          <TasksSection {commands} engine={account.engine} userId={account.account?.userId} view={sidebarView} />
        {:else if shown.id === "reminders" && account.engine}
          {#await loadRemindersSettings()}
            <p class="note" role="status">Loading…</p>
          {:then { default: RemindersSettings }}
            <RemindersSettings {commands} {notifications} engine={account.engine!} userId={account.account?.userId} />
          {:catch}
            <p class="note" role="alert">Reminder settings could not load.</p>
          {/await}
        {:else if shown.id === "storage" && account.engine && account.account?.attachments}
          {#await loadStorageSection()}
            <p class="note" role="status">Loading…</p>
          {:then { default: StorageSection }}
            <StorageSection engine={account.engine!} quota={account.account.storageQuota} />
          {:catch}
            <p class="note" role="alert">Storage usage could not load.</p>
          {/await}
        {:else if shown.id === "calendars" && account.engine}
          {#await loadCalendarsSection()}
            <p class="note" role="status">Loading…</p>
          {:then { default: ConnectedCalendarsSection }}
            <ConnectedCalendarsSection engine={account.engine!} {commands} />
          {:catch}
            <p class="note" role="alert">Connected calendars could not load.</p>
          {/await}
        {:else if shown.id === "weather" && account.engine}
          {#await loadWeatherSection()}
            <p class="note" role="status">Loading…</p>
          {:then { default: WeatherSection }}
            <WeatherSection {commands} engine={account.engine!} userId={account.account?.userId} />
          {:catch}
            <p class="note" role="alert">Weather settings could not load.</p>
          {/await}
        {:else if shown.id === "import" && account.engine}
          {#await loadImportSection()}
            <p class="note" role="status">Loading…</p>
          {:then { default: ImportSection }}
            <ImportSection {commands} workspaceId={account.account!.workspaceId} />
          {:catch}
            <p class="note" role="alert">Import could not load.</p>
          {/await}
        {:else if shown.id === "assistants" && account.engine}
          {@render assistants?.()}
        {:else if shown.id === "plan" && account.engine}
          {@render plan?.()}
        {:else if shown.id === "account"}
          <section class="section" aria-labelledby="settings-email">
            <h4 id="settings-email" class="heading">Email</h4>
            <p class="value">{email}</p>
          </section>

          {#if view.status === "error"}
            <p role="status" class="note">{view.message}</p>
          {:else if view.status === "ready"}
            {@const me = view.me}
            <section class="section" aria-labelledby="settings-password">
              <h4 id="settings-password" class="heading">Password</h4>
              <PasswordSection {commands} hasPassword={me.user.hasPassword} linked={me.user.providers} />
            </section>

            <section class="section" aria-labelledby="settings-providers">
              <h4 id="settings-providers" class="heading">Sign-in methods</h4>
              <ProvidersSection {commands} rows={providerRows(view.enabled, me.user.providers)} onunlinked={load} />
            </section>

            <section class="section" aria-labelledby="settings-sessions">
              <h4 id="settings-sessions" class="heading">Sessions</h4>
              <div>
                <Button onclick={() => commands.run("account.signOutAll")}>{commands.title("account.signOutAll")}</Button>
              </div>
            </section>

            <section class="section" aria-labelledby="settings-danger">
              <h4 id="settings-danger" class="heading danger">Danger zone</h4>
              <div>
                <Button variant="danger" onclick={() => commands.run("account.requestDelete")}>
                  {commands.title("account.requestDelete")}
                </Button>
              </div>
            </section>
          {:else}
            <p class="note" role="status">Loading…</p>
          {/if}
        {/if}
      </div>
    </div>
  </div>
</Dialog>

{#if dialog === "deleteAccount"}
  <DeleteAccountDialog {email} {commands} onclose={onclosedialog} />
{/if}

<style>
  .layout {
    display: flex;
    flex: 1;
    min-width: 0;
    min-height: 0;
    color: var(--foreground);
  }
  /* The modal frame (ui Dialog's --dialog-pad / --dialog-edge, the same for every modal): 24 px from the panel's edge
     to every text and card. The column's top row and the content's are both 32 px tall (the × sets it) and start
     --dialog-edge down, so the two titles share a line. The nav's pills are inset half the frame, their text on it;
     their radius is concentric with the corner (32 - 12 = 20 px, --radius-md). */
  .nav {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: 1px;
    width: 13rem;
    box-sizing: border-box;
    padding: var(--dialog-edge) calc(var(--dialog-pad) / 2);
    background: var(--sidebar);
    overflow-y: auto;
  }
  .nav-title {
    display: flex;
    align-items: center;
    min-height: 2rem;
    margin: 0 0 var(--space-3);
    padding: 0 var(--space-3);
    font-size: var(--text-18);
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .item.split {
    margin-top: var(--space-4);
  }
  .item {
    display: flex;
    align-items: center;
    min-height: 2rem;
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--sidebar-foreground);
    font: inherit;
    font-size: var(--text-15);
    text-align: left;
    cursor: var(--cursor-hand);
  }
  .item:hover {
    background: color-mix(in oklab, var(--sidebar-accent) 60%, transparent);
  }
  .item[aria-current="page"] {
    background: var(--sidebar-accent);
    color: var(--sidebar-accent-foreground);
    font-weight: 500;
  }
  .item:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: -2px;
  }
  /* The ground the setting groups sit on (cards of --card, D: surfaces by background). */
  .content {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    background: var(--background);
  }
  .content-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: var(--dialog-edge) var(--dialog-edge) var(--space-4) var(--dialog-pad);
  }
  .content-title {
    margin: 0;
    font-size: var(--text-18);
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .content-body {
    flex: 1;
    min-height: 0;
    padding: 0 var(--dialog-pad) var(--dialog-pad);
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .section {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4) 0;
    border-top: 1px solid var(--border);
  }
  .section:first-child {
    padding-top: 0;
    border-top: 0;
  }
  .heading {
    margin: 0;
    font-size: var(--text-15);
    font-weight: 600;
  }
  .danger {
    color: var(--pop-red-ink);
  }
  .value {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-15);
    overflow-wrap: anywhere;
  }
  .note {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-15);
  }
  /* Below 768 px the dialog is a full-screen sheet: the nav is a row of sections over the content. */
  @media (max-width: 47.9375rem) {
    .layout {
      flex-direction: column;
    }
    .nav {
      flex-direction: row;
      align-items: center;
      gap: var(--space-1);
      width: auto;
      padding: var(--space-2) var(--space-3);
      overflow-x: auto;
    }
    .nav-title {
      display: none;
    }
    .item.split {
      margin-top: 0;
    }
    .item {
      flex: none;
      min-height: 2.75rem;
      padding: 0 var(--space-3);
    }
    .content-head {
      padding-left: var(--space-4);
    }
    .content-body {
      padding: 0 var(--space-4) var(--space-4);
    }
  }
</style>
