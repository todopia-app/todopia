<script lang="ts">
  import { t } from "../../core/i18n";
  import type { Commands } from "../../commands";
  import { deviceZone } from "../../core/time";
  import type { Notifications } from "../../model/notifications.svelte";
  import { reminderDefaults, type Reminder, type ReminderKind } from "../../model/reminders";
  import { preferences } from "../../model/settings";
  import type { SyncEngine } from "../../sync";
  import { Button } from "../../ui";
  import ReminderEditor from "../../widgets/schedule/ReminderEditor.svelte";
  import Group from "./Group.svelte";
  import Row from "./Row.svelte";
  import Switch from "./Switch.svelte";

  // The Reminders section of the settings screen (M5c spec §8.2, O3, A4, A5, A23): whether this
  // browser notifies, the two default lists (the date panel's editor, shared) and the zone all-day
  // reminders fire on. Defaults and the zone are synced settings (`undo: false`, ADR 0011); the
  // notifications switch is this device's state. A default added while this browser may still be asked
  // (R21) turns notifications on in the same click, so the lists run their command `quiet`.
  let { commands, notifications, engine, userId }: { commands: Commands; notifications: Notifications; engine: SyncEngine; userId: string | undefined } = $props();

  const KINDS: { kind: ReminderKind; label: string }[] = [
    { kind: "timed", label: t("Timed tasks") },
    { kind: "allDay", label: t("All-day tasks") },
  ];

  const UNAVAILABLE = { denied: t("Blocked in this browser's settings"), unsupported: t("Not supported"), unavailable: t("Not set up on this server") } as const;

  const row = $derived(userId === undefined ? undefined : engine.settingsOf(userId));
  const defaults = $derived(reminderDefaults(engine, userId));
  const prefs = $derived(preferences(engine, userId));
  const hour12 = $derived(prefs.hour12);
  const state = $derived(notifications.state);
  const stored = $derived(row?.timezone ?? "");
  const device = deviceZone();

  function change(kind: ReminderKind, next: Reminder[]) {
    const added = next.length > defaults[kind].length;
    if (commands.run("settings.defaultReminders", { kind, reminders: next, quiet: true }) === "ran" && added && notifications.canPrompt) {
      commands.run("notifications.enable");
    }
  }
</script>

<div class="groups">
  <!-- This device's state, not the synced row: it stays usable while the settings row is absent. -->
  <Group label={t("This browser")}>
    <Row label={t("Notifications in this browser")} hint={t("A desktop notification for each reminder.")} as={state === "on" || state === "off" ? "label" : "div"}>
      {#snippet children({ hintId })}
        {#if state === "on" || state === "off"}
          <Switch
            checked={state === "on"}
            describedby={hintId}
            onchange={(v) => commands.run(v ? "notifications.enable" : "notifications.disable")}
          />
        {:else}
          <span class="value">{UNAVAILABLE[state]}</span>
        {/if}
      {/snippet}
    </Row>
  </Group>

  <Group title={t("Default reminders")} label={t("Reminder preferences")} disabled={row === undefined}>
    {#each KINDS as { kind, label } (kind)}
      <Row {label} stack={defaults[kind].length > 0}>
        <ReminderEditor {kind} reminders={defaults[kind]} {hour12} {label} onchange={(next) => change(kind, next)} />
      </Row>
    {/each}
    <Row label={t("All-day reminders use")}>
      <div class="zone">
        <span class="value">{stored === "" ? t("Not set yet") : stored}</span>
        {#if stored !== device && commands.available("settings.timeZone", { zone: device })}
          <Button variant="secondary" onclick={() => commands.run("settings.timeZone", { zone: device })}>{t("Use {zone}", { zone: device })}</Button>
        {/if}
      </div>
    </Row>
  </Group>

  <Group title={t("E-mail")} label={t("E-mail preferences")} disabled={row === undefined}>
    <Row label={t("Weekly report e-mail")} hint={t("What you finished this week, once a week. The mail has an unsubscribe link.")} as="label">
      {#snippet children({ hintId })}
        <Switch checked={prefs.weeklyReport} describedby={hintId} onchange={(v) => commands.run("settings.weeklyReport", { on: v })} />
      {/snippet}
    </Row>
  </Group>
</div>

<style>
  .groups {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }
  .zone {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }
  .value {
    color: var(--muted-foreground);
    font-size: var(--text-13);
    overflow-wrap: anywhere;
  }
</style>
