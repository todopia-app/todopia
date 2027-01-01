<script lang="ts">
  import { t } from "../../core/i18n";
  import type { Commands } from "../../commands";
  import { RepeatMode, ScheduleKind } from "../../core/pb/todopia/sync/v1/entities_pb";
  import type { Notifications } from "../../model/notifications.svelte";
  import { remindersOf, type Reminder } from "../../model/reminders";
  import { seriesOf } from "../../model/repeat";
  import { isClosed } from "../../model/task";
  import type { Task } from "../../sync";
  import ReminderEditor from "./ReminderEditor.svelte";
  import { notificationHelp } from "./notification-help";

  // The reminders section of the date panel (M5c spec §8.1, A23, A26): the shared editor over the
  // task's list, the series line, the done line and the permission note. Every change is one
  // `task.setReminders` of the panel's session (coalesced as one undo step, A27); the section holds
  // nothing and reads the list from the task, so a change another device made shows at once. Edited
  // from an upcoming occurrence's editor the reminders are still the series' (A26). An added
  // reminder runs `notifications.enable` right after it, inside the same click (the browser needs the
  // gesture for the permission prompt), only while this browser may still be asked (R21).
  let {
    commands,
    notifications,
    task,
    session,
    hour12,
  }: {
    commands: Commands;
    notifications: Notifications;
    task: Task;
    session: string;
    hour12: boolean;
  } = $props();

  const scheduled = $derived(task.scheduleKind === ScheduleKind.ALL_DAY || task.scheduleKind === ScheduleKind.TIMED);
  const kind = $derived(task.scheduleKind === ScheduleKind.TIMED ? "timed" : "allDay");
  const list = $derived(remindersOf(task.reminders));
  // Closed (done or won't do, both under "Completed"): nothing reminds (Won't do 2026-11-22).
  const done = $derived(isClosed(task));
  const series = $derived(done ? undefined : seriesOf(task));
  const pushState = $derived(notifications.state);
  // Denied: "How to turn on" opens the steps for this browser in place (a site cannot ask again; owner 2026-12-21).
  let helpOpen = $state(false);
  const help = notificationHelp(typeof navigator === "undefined" ? "" : navigator.userAgent);

  // Without access the custom form does not open (it is typed into): the paywall does (billing spec §5.4).
  function canOpenCustom(): boolean {
    if (commands.canEdit) return true;
    commands.run("billing.open");
    return false;
  }

  function change(next: Reminder[]) {
    const added = next.length > list.length;
    if (commands.run("task.setReminders", { id: task.id, reminders: next, session }) === "ran" && added && notifications.canPrompt) {
      commands.run("notifications.enable");
    }
  }
</script>

{#if scheduled}
  <section class="reminders" aria-label={t("Reminders")}>
    <div class="head-row" class:stacked={list.length > 0}>
      <span class="name">{t("Reminders")}</span>
      <ReminderEditor {kind} reminders={list} {hour12} label={t("Reminders")} onchange={change} {canOpenCustom} />
    </div>
    {#if done}
      <p class="note">{t("Completed tasks don't remind you.")}</p>
    {:else}
      <!-- A due-mode series reminds of every occurrence, as anyone expects: no line for it (owner 2026-12-21); a
           completion-mode one says it reminds of the current occurrence only. -->
      {#if series !== undefined && task.repeatMode === RepeatMode.COMPLETION}
        <p class="note">{t("Reminds you of the current occurrence.")}</p>
      {/if}
      <!-- The browser's state matters once there is a reminder to deliver (owner 2026-12-21: the note sat in every panel);
           the first reminder asks for the permission itself. -->
      {#if list.length === 0}
        <!-- No reminder: nothing to say about notifications. -->
      {:else if pushState === "denied"}
        <p class="note">
          <span>{t("Notifications are off in this browser.")}</span>
          <button type="button" class="link" aria-expanded={helpOpen} onclick={() => (helpOpen = !helpOpen)}>{t("How to turn on")}</button>
        </p>
        {#if helpOpen}<p class="note help">{help}</p>{/if}
      {:else if pushState === "off" && commands.available("notifications.enable")}
        <p class="note">{t("Notifications aren't on in this browser")} · <button type="button" class="link" onclick={() => commands.run("notifications.enable")}>{t("Turn on")}</button></p>
      {:else if pushState === "unsupported"}
        <p class="note">{t("This browser can't show notifications.")}</p>
      {:else if pushState === "unavailable"}
        <p class="note">{t("Notifications aren't set up on this server.")}</p>
      {/if}
    {/if}
  </section>
{/if}

<style>
  .reminders {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    /* No line above it: the date panel parts its sections with air (owner 2026-12-21). */
    font-size: var(--text-13);
  }
  .head-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.375rem;
    min-height: 1.75rem;
  }
  .head-row.stacked {
    flex-direction: column;
    align-items: stretch;
  }
  .name {
    color: var(--muted-foreground);
  }
  .note {
    margin: 0;
    color: color-mix(in oklch, var(--muted-foreground) 72%, transparent);
    font-size: var(--text-11);
    line-height: 1.35;
  }
  .help {
    color: var(--secondary-foreground);
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--secondary-foreground);
    font: inherit;
    font-weight: 500;
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  @media (hover: hover) and (pointer: fine) {
    .link:hover {
      color: var(--foreground);
      text-decoration: underline;
    }
  }
</style>
