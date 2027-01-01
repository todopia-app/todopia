<script lang="ts">
  import { t } from "../lib/core/i18n";
  import type { AuthClient } from "../lib/auth";
  import type { CalendarView, Commands, SettingsSection, SidebarView } from "../lib/commands";
  import { preferences, type MascotLightingChoice } from "../lib/model/settings";
  import type { ThemeChoice } from "../lib/ui";
  import type { AppIconStyle } from "../lib/ui/theme-icon";
  import type { Account } from "../lib/model/account.svelte";
  import type { Notifications } from "../lib/model/notifications.svelte";
  import type { Access } from "../lib/sync";
  import { Dialog } from "../lib/ui";
  import { loadAssistantsUi } from "./assistants-chunk";
  import { loadBillingUi } from "./plan-chunk";
  import { loadedSettings, loadSettings } from "./settings-chunk";

  // Renders the settings screen from its lazy chunk (M5a R1), preloaded when the shell is idle
  // (`Shell`): a visit before it has loaded shows "Loading…" until it arrives; a visit after it
  // renders in the same flush (the module is read from `loadedSettings()` at mount). A failed load
  // shows a message; the next mount (the next visit to the route) retries. Both show in a dialog of the screen's
  // size, like the screen (a dialog over the planner, settings polish 2026-11-21).
  let {
    account,
    auth,
    commands,
    notifications,
    calendar,
    view,
    section,
    onsection,
    themeChoice,
    systemDark,
    onpreviewtheme,
    dialog,
    onclosedialog,
    access,
  }: {
    account: Account;
    auth: AuthClient;
    commands: Commands;
    notifications: Notifications;
    calendar: CalendarView;
    view: SidebarView;
    section?: SettingsSection;
    onsection: (s: SettingsSection) => void;
    /** Settings → Appearance's picker (themes spec): the theme choice, the OS's scheme and the try-on. */
    themeChoice: ThemeChoice;
    systemDark: boolean;
    onpreviewtheme: (id: string | null) => void;
    dialog?: "deleteAccount";
    onclosedialog: () => void;
    /** The account's access (billing spec §5.4): Settings → Plan shows with billing on, its section from the billing chunk. */
    access: { readonly current: Access };
  } = $props();

  let fetched = $state<ReturnType<typeof loadedSettings>>();
  let failed = $state(false);
  const settings = $derived(fetched ?? loadedSettings());
  let mascotPreviewChunk: Promise<typeof import("./MascotPreview.svelte")> | undefined;
  const loadMascotPreview = () =>
    (mascotPreviewChunk ??= import("./MascotPreview.svelte").catch((e: unknown) => {
      mascotPreviewChunk = undefined;
      throw e;
    }));

  $effect(() => {
    if (settings) return;
    loadSettings().then(
      (m) => (fetched = m),
      () => (failed = true),
    );
  });
</script>

<!-- Settings → Plan (billing spec §5.4): `features/billing`'s section, handed to the settings screen (features never import
     each other), loaded when it shows. -->
{#snippet plan()}
  {#await loadBillingUi()}
    <p class="note" role="status">{t("Loading…")}</p>
  {:then { PlanSection }}
    <PlanSection {access} {commands} />
  {:catch}
    <p class="note" role="alert">{t("Plan could not load.")}</p>
  {/await}
{/snippet}

<!-- Settings → AI assistants (AI assistants spec §1.1, §6): `features/assistants`' section, handed in the same way. -->
{#snippet assistants()}
  {#await loadAssistantsUi()}
    <p class="note" role="status">{t("Loading…")}</p>
  {:then { AssistantsSection }}
    <AssistantsSection {commands} sees={preferences(account.engine!, account.account?.userId).assistantsSee} />
  {:catch}
    <p class="note" role="alert">{t("AI assistants could not load.")}</p>
  {/await}
{/snippet}

<!-- Settings → Appearance's live mascot preview (lazy chunk so `hosts` stays small and `features/account` never imports `app`). -->
{#snippet mascotPreview(p: { on: boolean; sounds: boolean; lighting: MascotLightingChoice; iconStyle: AppIconStyle })}
  {#await loadMascotPreview() then { default: MascotPreview }}
    <MascotPreview {...p} />
  {/await}
{/snippet}

{#if settings}
  <settings.SettingsScreen {account} {auth} {commands} {notifications} {calendar} {view} {section} {onsection} {themeChoice} {systemDark} {onpreviewtheme} {dialog} {onclosedialog} billing={access.current.billing} {plan} {assistants} {mascotPreview} />
{:else}
  <Dialog title={t("Settings")} size="xl" height="40rem" sheet dataAttrs={{ "data-settings": "" }} onclose={() => commands.run("nav.home")}>
    {#if failed}
      <p role="alert" class="note">{t("Settings could not load.")}</p>
    {:else}
      <p role="status" class="note">{t("Loading…")}</p>
    {/if}
  </Dialog>
{/if}

<style>
  .note {
    margin: 0;
    padding: var(--space-5);
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
</style>
