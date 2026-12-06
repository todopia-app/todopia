<script lang="ts">
  import type { Commands } from "../../commands";
  import { RepeatMode, ScheduleKind } from "../../core/pb/todopia/sync/v1/entities_pb";
  import type { Notifications } from "../../model/notifications.svelte";
  import { remindersOf, type Reminder } from "../../model/reminders";
  import { seriesOf } from "../../model/repeat";
  import { isClosed } from "../../model/task";
  import type { Task } from "../../sync";
  import ReminderEditor from "./ReminderEditor.svelte";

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
  const state = $derived(notifications.state);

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
  <section class="reminders" aria-label="Reminders">
    <span class="name">Reminders</span>
    <ReminderEditor {kind} reminders={list} {hour12} label="Reminders" onchange={change} {canOpenCustom} />
    {#if done}
      <p class="note">Completed tasks don't remind you.</p>
    {:else}
      {#if series !== undefined}
        <p class="note">{task.repeatMode === RepeatMode.COMPLETION ? "Reminds you of the current occurrence." : "Reminds you of every occurrence."}</p>
      {/if}
      {#if state === "denied"}
        <p class="note">Notifications are off in this browser.</p>
      {:else if state === "off" && commands.available("notifications.enable")}
        <p class="note">Notifications aren't on in this browser · <button type="button" class="link" onclick={() => commands.run("notifications.enable")}>Turn on</button></p>
      {:else if state === "unsupported"}
        <p class="note">This browser can't show notifications.</p>
      {:else if state === "unavailable"}
        <p class="note">Notifications aren't set up on this server.</p>
      {/if}
    {/if}
  </section>
{/if}

<style>
  .reminders {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding-top: var(--space-3);
    border-top: 1px solid var(--border);
    font-size: var(--text-15);
  }
  .name {
    color: var(--muted-foreground);
  }
  .note {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-15);
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--foreground);
    font: inherit;
    text-decoration: underline;
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
</style>
