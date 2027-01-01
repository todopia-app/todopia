<script module lang="ts">
  // The repeat section is its own chunk (M5b, Task 7 ruling 1); it starts loading with this
  // module, i.e. with the `task-editor` chunk, so an opened panel rarely waits for it. A failed
  // import is forgotten, so the next panel that opens tries again.
  let repeatSection: Promise<typeof import("./schedule/RepeatSection.svelte")> | undefined;
  function loadRepeatSection() {
    repeatSection ??= import("./schedule/RepeatSection.svelte").catch((e: unknown) => {
      repeatSection = undefined;
      throw e;
    });
    return repeatSection;
  }
  loadRepeatSection().catch(() => {});

  // The reminders section likewise (M5c, A26): its own lazy chunk, the same retrying loader.
  let remindersSection: Promise<typeof import("./schedule/RemindersSection.svelte")> | undefined;
  function loadRemindersSection() {
    remindersSection ??= import("./schedule/RemindersSection.svelte").catch((e: unknown) => {
      remindersSection = undefined;
      throw e;
    });
    return remindersSection;
  }
  loadRemindersSection().catch(() => {});
</script>

<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { t as tr } from "../core/i18n";
  import type { Commands } from "../commands";
  import { uuidv7 } from "../core/id";
  import { deviceZone, formatTime, isoDate, localDay, nowInstant, parseIsoDate } from "../core/time";
  import {
    daysOf,
    pickDay,
    preset,
    scheduleCtx,
    scheduleOf,
    validSchedule,
    wallOf,
    type Schedule,
    type ScheduleCtx,
  } from "../model/schedule";
  import type { Notifications } from "../model/notifications.svelte";
  import { pickRange, setAllDay, setEnd, setStart } from "../model/schedule-panel";
  import { durationLabel, preferences } from "../model/settings";
  import type { SyncEngine } from "../sync";
  import { Popover } from "../ui";
  import MonthGrid from "../ui/MonthGrid.svelte";
  import TimeField from "../ui/TimeField.svelte";

  // The date panel of the task editor (spec M3a §6.5): quick buttons, a month grid, the All day
  // switch, for a timed schedule the start and end times with the duration, and the repeat section
  // (M5b, `schedule/RepeatSection`) and the reminders section (M5c, `schedule/RemindersSection`),
  // both run under this panel's session. It floats in a
  // `ui/Popover` at `anchor` (the editor's schedule chip), also over the full editor's dialog.
  // Every control runs `task.setSchedule` at once; the runs of one panel session share the id
  // minted on mount (the coalesce key `sched:<id>:<session>`, ADR 0008), so one undo takes the
  // whole session back. The panel holds only what is on screen (the displayed month, the anchor of a
  // range, a refused end) and computes nothing itself: the transitions are `model/schedule`'s, in the
  // device zone. It writes only on a user's change: opening it, moving focus through it or leaving a
  // field as it was runs nothing (a task scheduled in another zone keeps its `tz`). A time typed
  // and not yet committed when the panel closes is committed (`ui/TimeField` does it as it is
  // removed); one that is not a time, or an end that is not after the start, is dropped.
  // `Esc` closes the panel and stops there, so the editor around it stays open.
  // Without access (billing spec §5.4) the panel still opens and shows everything: what can be typed
  // (the times, the repeat's numbers and end date, the custom reminder) is read-only or does not open,
  // and a pick (a day, a quick button, the switch, a preset) is a refused run that opens the paywall.
  let {
    engine,
    commands,
    notifications,
    taskId: taskIdProp,
    userId,
    anchor,
    onclose,
  }: {
    engine: SyncEngine;
    commands: Commands;
    notifications: Notifications;
    taskId: string;
    /** Whose preferences (week start, clock, default duration) apply; `undefined` while unknown. */
    userId: string | undefined;
    anchor: HTMLElement | null;
    onclose: () => void;
  } = $props();

  // One panel is for one task: the id it opened for (a draft committed as it closes goes there).
  const taskId = untrack(() => taskIdProp);
  const session = uuidv7();
  const zone = deviceZone();
  const today = isoDate(localDay(nowInstant(), zone));
  const STEP = 15;
  const DAY_MINUTES = 1440;

  const task = $derived.by(() => {
    const t = engine.tasks.get(taskId);
    return t && !t.deletedAt ? t : undefined;
  });
  const schedule = $derived<Schedule>(task ? scheduleOf(task) : { kind: "none" });
  const prefs = $derived(preferences(engine, userId));
  const span = $derived(daysOf(schedule, zone));
  const selected = $derived(span ? { from: isoDate(span.from), to: isoDate(span.to) } : null);
  const timed = $derived(schedule.kind === "timed" ? schedule : null);
  const wall = $derived(timed ? wallOf(timed, zone) : null);
  const minutes = $derived(timed ? (timed.endAt.epochMilliseconds - timed.startAt.epochMilliseconds) / 60_000 : 0);

  const ctx = (): ScheduleCtx => scheduleCtx(prefs, nowInstant(), zone);
  const canEdit = $derived(commands.canEdit);

  // The displayed month starts at the schedule's first day (today without one).
  let month = $state((() => {
    const d = span?.from ?? parseIsoDate(today);
    return { year: d.year, month: d.month };
  })());
  // The day of the last plain pick: a Shift-click or a drag extends the range from it.
  let rangeFrom: string | null = null;
  let endRefused = $state(false);
  let root = $state<HTMLElement>();

  const starts = Array.from({ length: DAY_MINUTES / STEP }, (_, i) => i * STEP);
  const startItems = $derived(starts.map((minute) => ({ minute, label: formatTime(minute, prefs.hour12) })));
  // The end list names each end by its duration from the start ("10:30 (30 min)"); only ends after the start.
  const endItems = $derived.by(() => {
    if (!timed) return [];
    const items: { minute: number; label: string }[] = [];
    for (let minute = 0; minute <= DAY_MINUTES; minute += STEP) {
      const next = setEnd(timed, minute, ctx());
      if (next?.kind !== "timed") continue;
      const length = (next.endAt.epochMilliseconds - next.startAt.epochMilliseconds) / 60_000;
      items.push({ minute, label: `${formatTime(minute, prefs.hour12)} (${durationLabel(length)})` });
    }
    return items;
  });

  // Whether the command layer refuses every date for this task (C4: a backlog subtask of a backlog
  // parent leaves the backlog with its parent): Today and Tomorrow always differ from the current
  // schedule, so both refused means no date is accepted. The picks are then disabled, with the hint.
  const canDate = (p: "today" | "tomorrow") => commands.available("task.setSchedule", { id: taskId, schedule: preset(p, schedule, ctx()), session });
  const refused = $derived(task !== undefined && !canDate("today") && !canDate("tomorrow"));

  /** Runs the change when the schedule is one the planner accepts; true when it ran. */
  function apply(next: Schedule | null): boolean {
    if (next === null || !validSchedule(next)) return false;
    endRefused = false;
    return commands.run("task.setSchedule", { id: taskId, schedule: next, session }) === "ran";
  }

  function showMonthOf(s: Schedule) {
    const d = daysOf(s, zone)?.from;
    if (d) month = { year: d.year, month: d.month };
  }

  function onpick(iso: string, extend: boolean) {
    const day = parseIsoDate(iso);
    const from = extend ? (rangeFrom ?? selected?.from ?? null) : null;
    if (from === null) {
      rangeFrom = iso;
      apply(pickDay(schedule, day, ctx()));
      return;
    }
    rangeFrom ??= from;
    // A range the planner refuses (over 14 days timed, a year and a day all-day) does not extend.
    apply(pickRange(schedule, parseIsoDate(from), day, ctx()));
  }

  function quick(p: "today" | "tomorrow" | "nextWeek" | "clear") {
    const next = preset(p, schedule, ctx());
    showMonthOf(next);
    rangeFrom = null;
    apply(next);
  }

  // No date counts as "all day" for the switch: switching it off then gives a timed schedule today.
  const allDay = $derived(schedule.kind !== "timed");

  function onallday(e: Event & { currentTarget: HTMLInputElement }) {
    apply(setAllDay(schedule, e.currentTarget.checked, ctx()));
    // Controlled: a change the planner refused snaps back.
    e.currentTarget.checked = allDay;
  }

  function onstart(minute: number) {
    apply(setStart(schedule, minute, ctx()));
  }

  function onend(minute: number) {
    const next = setEnd(schedule, minute, ctx());
    endRefused = next === null;
    if (next !== null) apply(next);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key !== "Escape" || e.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    onclose();
  }

  // Focus goes to the grid's tab stop (the selected day, else today); the Popover returns it to the chip.
  onMount(() => {
    const cell = refused ? null : root?.querySelector<HTMLElement>('[role="gridcell"][tabindex="0"]');
    (cell ?? root)?.focus({ preventScroll: true });
  });
</script>

<Popover {anchor} open label={tr("Schedule")} onclose={onclose}>
  <div bind:this={root} class="panel" role="presentation" tabindex="-1" {onkeydown}>
    {#if refused}
      <p class="hint">{tr("Move the parent task out of the backlog first")}</p>
    {/if}
    <div class="quick">
      <button type="button" class="qbtn" disabled={refused} onclick={() => quick("today")}>{tr("Today")}</button>
      <button type="button" class="qbtn" disabled={refused} onclick={() => quick("tomorrow")}>{tr("Tomorrow")}</button>
      <button type="button" class="qbtn" disabled={refused} onclick={() => quick("nextWeek")}>{tr("Next week")}</button>
    </div>
    <!-- The grid has no disabled state of its own: `inert` takes its days out of reach. -->
    <div class="grid" class:off={refused} inert={refused}>
      <MonthGrid
        {month}
        weekStart={prefs.weekStart}
        {selected}
        {today}
        {onpick}
        onmonth={(m) => (month = m)}
      />
    </div>
    <label class="row switch">
      <span>{tr("All day")}</span>
      <input type="checkbox" role="switch" checked={allDay} disabled={refused} onchange={onallday} />
    </label>
    {#if wall}
      <!-- One line, start → end and the duration (owner 2026-12-21): the fields keep their names ("Starts", "Ends") for
           a screen reader and the tests; the arrow says it to the eye. -->
      <div class="times">
        <div class="field">
          <TimeField label={tr("Starts")} value={wall.startMinute} hour12={prefs.hour12} suggestions={startItems} onchange={onstart} readonly={!canEdit} />
        </div>
        <span class="arrow" aria-hidden="true">→</span>
        <div class="field">
          <TimeField
            label={tr("Ends")}
            value={wall.endMinute}
            hour12={prefs.hour12}
            suggestions={endItems}
            onchange={onend}
            readonly={!canEdit}
            error={endRefused ? tr("The end must be after the start") : undefined}
          />
        </div>
        <span class="duration">{durationLabel(minutes)}</span>
      </div>
    {/if}
    <!-- The section is its own lazy chunk (loaded with the editor's): it keeps the `task-editor` chunk
         within its budget, and the date panel is complete without it for the moment it takes to load.
         A task that takes no date takes no repeat either (a rule dates it, C4): no section then. -->
    {#if task}
      {#if !refused}
        {#await loadRepeatSection() then { default: RepeatSection }}
          <RepeatSection {commands} {task} {session} weekStart={prefs.weekStart} />
        {:catch}
          <!-- The chunk did not load: the panel is complete without it. -->
        {/await}
      {/if}
      {#await loadRemindersSection() then { default: RemindersSection }}
        <RemindersSection {commands} {notifications} {task} {session} hour12={prefs.hour12} />
      {:catch}
        <!-- Likewise. -->
      {/await}
    {/if}
    <div class="foot">
      <!-- A repeating task's Clear says what it does in its tooltip, not in a line of its own (owner 2026-12-21). -->
      <button type="button" class="clear-btn" title={task?.rrule ? tr("Removing the date stops the repeat.") : undefined} onclick={() => quick("clear")}>{tr("Clear")}</button>
    </div>
  </div>
</Popover>

<style>
  .panel {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    box-sizing: border-box;
    width: min(18.5rem, calc(100vw - 1rem));
    padding: 0.875rem;
    outline: none;
  }
  .hint {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }
  .grid.off {
    opacity: 0.5;
  }
  .switch input:disabled {
    cursor: var(--cursor-arrow);
    opacity: 0.5;
  }
  .quick {
    display: flex;
    gap: 0.25rem;
  }
  .qbtn {
    flex: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 1.75rem;
    padding: 0 0.375rem;
    /* A soft fill, no frame (owner 2026-12-21: the framed buttons read as raw), as the fields' (`ui/TextInput`). */
    border: 0;
    border-radius: var(--radius-control);
    background: color-mix(in oklch, var(--foreground) 5%, transparent);
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-12);
    font-weight: 500;
    white-space: nowrap;
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  .qbtn:disabled {
    opacity: 0.45;
    cursor: default;
  }
  @media (hover: hover) and (pointer: fine) {
    .qbtn:not(:disabled):hover {
      background: color-mix(in oklch, var(--foreground) 9%, transparent);
    }
  }
  @media (pointer: coarse) {
    .qbtn {
      height: 2.5rem;
    }
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 1.75rem;
    padding-top: 0.5rem;
    border-top: 1px solid color-mix(in oklch, var(--border) 42%, transparent);
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
  @media (pointer: coarse) {
    .row {
      min-height: 2.75rem;
    }
  }
  /* The All day switch: compact track with a knob, calm tone on dark themes. */
  .switch input {
    appearance: none;
    position: relative;
    flex: none;
    width: 1.875rem;
    height: 1.0625rem;
    margin: 0;
    border-radius: var(--radius-full);
    background: color-mix(in oklch, var(--border) 95%, transparent);
    cursor: var(--cursor-hand);
    transition: background-color var(--transition-duration-fast) var(--ease-out);
  }
  .switch input::after {
    content: "";
    position: absolute;
    top: 0.125rem;
    left: 0.125rem;
    width: 0.8125rem;
    height: 0.8125rem;
    border-radius: var(--radius-full);
    background: var(--background);
    box-shadow: var(--shadow-xs);
    transition: translate var(--transition-duration-fast) var(--ease-out);
  }
  .switch input:checked {
    background: color-mix(in oklab, var(--foreground) 72%, var(--popover));
  }
  .switch input:checked::after {
    translate: 0.8125rem 0;
  }
  .times {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    font-size: var(--text-13);
  }
  .field {
    flex: 1;
    min-width: 0;
  }
  .arrow {
    display: flex;
    align-items: center;
    min-height: 2rem;
    color: color-mix(in oklch, var(--muted-foreground) 70%, transparent);
  }
  .duration {
    display: flex;
    align-items: center;
    min-height: 2rem;
    color: var(--muted-foreground);
    font-size: var(--text-12);
    white-space: nowrap;
  }
  /* No line above it: one divider (under the month) is enough; air parts the rest (owner 2026-12-21). */
  .foot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-2);
    margin-top: -0.25rem;
  }
  .clear-btn {
    display: inline-flex;
    align-items: center;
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
    touch-action: manipulation;
  }
  @media (hover: hover) and (pointer: fine) {
    .clear-btn:hover {
      background: var(--accent);
      color: var(--foreground);
    }
  }
</style>
