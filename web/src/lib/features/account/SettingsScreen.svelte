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

  // The Appearance and Reminders sections stay in their own preloaded chunks so the settings chunk stays under budget.
  const loadPagesSection = lazy(() => import("./PagesSection.svelte"));
  const loadAppearanceSection = lazy(() => import("./AppearanceSection.svelte"));
  loadAppearanceSection().catch(() => {});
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
  import { t } from "../../core/i18n";
  import type { AuthClient, Me, ProviderName } from "../../auth";
  import type { CalendarView, Commands, SidebarView } from "../../commands";
  import { settingsSections } from "../../commands/settings-sections";
  import { messageFor } from "../../commands/messages";
  import type { Account } from "../../model/account.svelte";
  import type { Notifications } from "../../model/notifications.svelte";
  import type { MascotLightingChoice } from "../../model/settings";
  import { Button, Dialog, Icon, IconButton, type ThemeChoice } from "../../ui";
  import type { AppIconStyle } from "../../ui/theme-icon";
  import CalendarSection from "./CalendarSection.svelte";
  import DeleteAccountDialog from "./DeleteAccountDialog.svelte";
  import Group from "./Group.svelte";
  import PasswordSection from "./PasswordSection.svelte";
  import ProvidersSection from "./ProvidersSection.svelte";
  import Row from "./Row.svelte";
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
    mascotPreview,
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
    /** Settings → Appearance's live mascot preview, handed in by `app` so `features/account` stays free of `lib/mascot`. */
    mascotPreview?: Snippet<[{ on: boolean; sounds: boolean; lighting: MascotLightingChoice; iconStyle: AppIconStyle }]>;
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
            ? t("Account settings need a connection.")
            : messageFor(me.error.code, me.error.retryAfter),
      };
      return;
    }
    // Without the provider list the linked providers still show (and can be unlinked).
    view = { status: "ready", me: me.value, enabled: providers.ok ? providers.value.names : [] };
  }

  onMount(() => {
    void load();
  });

  // Back from Microsoft's sign-in (`#import=microsoft-todo`, `api/importapi`): Import shows, and asks the server how it
  // went. Read once: the fragment goes.
  if (location.hash.startsWith("#import=")) {
    lastSection = "import";
    history.replaceState(history.state, "", location.pathname + location.search);
  }
  const section = $derived<Section>(routeSection ?? lastSection);
  const ids = $props.id();
  // Quiet Feather icon paths for the settings nav (kept inside the lazy hosts chunk so the shell stays small).
  const NAV_ICONS: Record<Section, string> = {
    appearance: '<circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>',
    pages: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
    calendars: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    tasks: '<polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
    reminders: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
    weather: '<path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/>',
    account: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    plan: '<rect x="1" y="4" width="22" height="16" rx="2" ry="2"/><line x1="1" y1="10" x2="23" y2="10"/>',
    storage: '<line x1="22" y1="12" x2="2" y2="12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
    import: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
    assistants: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/>',
  };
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
      <h2 id="{ids}-title" class="nav-title">{t("Settings")}</h2>
      <!-- Two groups, preferences then the account, apart by space alone: a heading in the nav read as one more item
           (owner, settings polish 2026-11-21). -->
      {#if preferences.length > 0}
        {#each preferences as s (s.id)}
          <button
            type="button"
            class="item"
            aria-current={shown.id === s.id ? "page" : undefined}
            onclick={() => onsection(s.id)}><span class="nav-ico" aria-hidden="true"><Icon paths={NAV_ICONS[s.id]} size={14} /></span>{s.title}</button
          >
        {/each}
      {/if}
      {#each accountSections as s, i (s.id)}
        <button
          type="button"
          class="item"
          class:split={i === 0 && preferences.length > 0}
          aria-current={shown.id === s.id ? "page" : undefined}
          onclick={() => onsection(s.id)}><span class="nav-ico" aria-hidden="true"><Icon paths={NAV_ICONS[s.id]} size={14} /></span>{s.title}</button
        >
      {/each}
    </nav>

    <div class="content">
      <header class="content-head">
        <h3 class="content-title">{shown.title}</h3>
        <IconButton label={t("Close")} onclick={close}><Icon name="x" /></IconButton>
      </header>
      <div class="content-body">
        {#if shown.id === "appearance" && account.engine}
          {#await loadAppearanceSection()}
            <p class="note" role="status">{t("Loading…")}</p>
          {:then { default: AppearanceSection }}
            <AppearanceSection {commands} engine={account.engine!} userId={account.account?.userId} choice={themeChoice} {systemDark} onpreview={onpreviewtheme} {mascotPreview} />
          {:catch}
            <p class="note" role="alert">{t("Appearance settings could not load.")}</p>
          {/await}
        {:else if shown.id === "pages" && account.engine}
          {#await loadPagesSection()}
            <p class="note" role="status">{t("Loading…")}</p>
          {:then { default: PagesSection }}
            <PagesSection {commands} engine={account.engine!} userId={account.account?.userId} />
          {:catch}
            <p class="note" role="alert">{t("Page settings could not load.")}</p>
          {/await}
        {:else if shown.id === "calendar" && account.engine}
          <CalendarSection {commands} engine={account.engine} userId={account.account?.userId} {calendar} />
        {:else if shown.id === "tasks" && account.engine}
          <TasksSection {commands} engine={account.engine} userId={account.account?.userId} view={sidebarView} />
        {:else if shown.id === "reminders" && account.engine}
          {#await loadRemindersSettings()}
            <p class="note" role="status">{t("Loading…")}</p>
          {:then { default: RemindersSettings }}
            <RemindersSettings {commands} {notifications} engine={account.engine!} userId={account.account?.userId} />
          {:catch}
            <p class="note" role="alert">{t("Reminder settings could not load.")}</p>
          {/await}
        {:else if shown.id === "storage" && account.engine && account.account?.attachments}
          {#await loadStorageSection()}
            <p class="note" role="status">{t("Loading…")}</p>
          {:then { default: StorageSection }}
            <StorageSection engine={account.engine!} quota={account.account.storageQuota} />
          {:catch}
            <p class="note" role="alert">{t("Storage usage could not load.")}</p>
          {/await}
        {:else if shown.id === "calendars" && account.engine}
          {#await loadCalendarsSection()}
            <p class="note" role="status">{t("Loading…")}</p>
          {:then { default: ConnectedCalendarsSection }}
            <ConnectedCalendarsSection engine={account.engine!} {commands} />
          {:catch}
            <p class="note" role="alert">{t("Connected calendars could not load.")}</p>
          {/await}
        {:else if shown.id === "weather" && account.engine}
          {#await loadWeatherSection()}
            <p class="note" role="status">{t("Loading…")}</p>
          {:then { default: WeatherSection }}
            <WeatherSection {commands} engine={account.engine!} userId={account.account?.userId} />
          {:catch}
            <p class="note" role="alert">{t("Weather settings could not load.")}</p>
          {/await}
        {:else if shown.id === "import" && account.engine}
          {#await loadImportSection()}
            <p class="note" role="status">{t("Loading…")}</p>
          {:then { default: ImportSection }}
            <ImportSection {commands} workspaceId={account.account!.workspaceId} />
          {:catch}
            <p class="note" role="alert">{t("Import could not load.")}</p>
          {/await}
        {:else if shown.id === "assistants" && account.engine}
          {@render assistants?.()}
        {:else if shown.id === "plan" && account.engine}
          {@render plan?.()}
        {:else if shown.id === "account"}
          <div class="account-stack">
            <Group title={t("Profile")}>
              <Row label={t("Email")}>
                <span class="value">{email}</span>
              </Row>
            </Group>

            {#if view.status === "error"}
              <p role="status" class="note">{view.message}</p>
            {:else if view.status === "ready"}
              {@const me = view.me}
              <Group title={t("Password")}>
                <PasswordSection {commands} hasPassword={me.user.hasPassword} linked={me.user.providers} />
              </Group>

              <Group title={t("Sign-in methods")}>
                <ProvidersSection {commands} rows={providerRows(view.enabled, me.user.providers)} onunlinked={load} />
              </Group>

              <Group title={t("Sessions")}>
                <Row label={t("Active sessions")} hint={t("Sign out on every browser and device.")}>
                  <Button onclick={() => commands.run("account.signOut")}>{commands.title("account.signOut")}</Button>
                  <Button onclick={() => commands.run("account.signOutAll")}>{commands.title("account.signOutAll")}</Button>
                </Row>
              </Group>

              <Group title={t("Danger zone")}>
                <Row label={t("Delete account")} hint={t("Permanently removes your account and all data.")}>
                  <Button variant="danger" onclick={() => commands.run("account.requestDelete")}>
                    {commands.title("account.requestDelete")}
                  </Button>
                </Row>
              </Group>
            {:else}
              <p class="note" role="status">{t("Loading…")}</p>
            {/if}
          </div>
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
    font-size: var(--text-16);
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .item.split {
    margin-top: var(--space-4);
  }
  .item {
    display: flex;
    align-items: center;
    gap: 0.5625rem;
    min-height: 2rem;
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--sidebar-foreground);
    font: inherit;
    font-size: var(--text-13);
    text-align: left;
    cursor: var(--cursor-hand);
  }
  .nav-ico {
    display: inline-flex;
    flex: none;
    color: var(--muted-foreground);
    opacity: 0.7;
  }
  .item:hover .nav-ico,
  .item[aria-current="page"] .nav-ico {
    color: var(--sidebar-accent-foreground);
    opacity: 0.95;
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
    font-size: var(--text-16);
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
  .account-stack {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }
  .value {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-13);
    overflow-wrap: anywhere;
  }
  .note {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-13);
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
