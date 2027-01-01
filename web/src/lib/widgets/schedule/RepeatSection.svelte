<script lang="ts">
  import { untrack } from "svelte";
  import { t, tc, tn } from "../../core/i18n";
  import type { Commands } from "../../commands";
  import { RepeatMode, ScheduleKind } from "../../core/pb/todopia/sync/v1/entities_pb";
  import { dateOfEpochDay, deviceZone, epochDayOfIso, formatDay, formatWeekday, instantOf, isoDate, isoOfEpochDay, localDay, nowInstant, wallClock, weekdayOfEpochDay } from "../../core/time";
  import { addInterval, formatRule, parseRule, type Freq, type Rule, type Weekday } from "../../model/recurrence";
  import { futureOccurrences, seriesOf, type RepeatMode as Mode } from "../../model/repeat";
  import { isClosed } from "../../model/task";
  import type { Task } from "../../sync";
  import { Icon, Segmented, TextInput, type MenuItem } from "../../ui";
  import Menu from "../../ui/Menu.svelte";
  import { describe, explicit, monthlyChoices, panelPresets, presetKeyOf, simplify, weekdayName, withEnd, withInterval, withMonthly, withWeekdays } from "./repeat-rules";

  // The repeat section of the date panel (M5b spec §6.2, plan R13): a menu of presets, a custom form
  // (every n units, weekdays, the monthly choice), the end, the mode and a preview of the next dates.
  // Every control is one `task.setRepeat` of the panel's session (coalesced as one undo step, A27); the
  // section holds only what is on screen (the open menu, whether the custom form is open, the number
  // fields' text) and reads the rule from the task, so a change another device made shows at once.
  // A closed task (done or won't do) has no repeat: the section is not drawn for it. A subtask repeats as any
  // task does (ADR 0068).
  // Without access (billing spec §5.4) everything shows: the number and date fields are read-only and
  // a pick is a refused run (the paywall), after which the monthly radios show the rule again.
  let {
    commands,
    task,
    session,
    weekStart,
  }: {
    commands: Commands;
    task: Task;
    session: string;
    weekStart: number;
  } = $props();

  const NEXT_DATES = 3;
  const UNITS: { value: Freq; label: string }[] = [
    { value: "daily", label: tc("unit", "Day") },
    { value: "weekly", label: tc("unit", "Week") },
    { value: "monthly", label: tc("unit", "Month") },
    { value: "yearly", label: tc("unit", "Year") },
  ];
  /** The presets simple rules have: completion mode takes no weekday or ordinal (A9). */
  const SIMPLE = new Set(["daily", "weekly", "monthly-day", "yearly"]);
  const SIMPLE_LABELS: Record<string, string> = { daily: t("Daily"), weekly: t("Weekly"), "monthly-day": t("Monthly"), yearly: t("Yearly") };

  const hidden = $derived(isClosed(task));
  const rule = $derived(task.rrule === "" ? null : parseRule(task.rrule));
  const mode = $derived<Mode>(task.repeatMode === RepeatMode.COMPLETION ? "completion" : "due");
  const completion = $derived(mode === "completion");
  const canEdit = $derived(commands.canEdit);
  // Bumped by a refused run: the native radios, which move on a click, are drawn again from the rule.
  let refusals = $state(0);

  // The series' start on its wall clock (the floating date, or the date in `tz`); today when undated.
  const start = $derived.by(() => {
    if (task.scheduleKind === ScheduleKind.ALL_DAY && epochDayOfIso(task.startDate) !== undefined) return task.startDate;
    if (task.scheduleKind === ScheduleKind.TIMED && task.startAt !== undefined) {
      try {
        return isoOfEpochDay(wallClock(instantOf(task.startAt).epochMilliseconds, task.tz).day);
      } catch {
        // a zone this runtime does not know: the device's date will do
      }
    }
    return isoDate(localDay(nowInstant(), deviceZone()));
  });
  const startDay = $derived(epochDayOfIso(start)!);
  const startLabel = $derived(formatDay(dateOfEpochDay(startDay), "chip"));

  const presets = $derived(panelPresets(start).filter((p) => !completion || SIMPLE.has(p.key)));
  const presetKey = $derived(rule === null ? "none" : presetKeyOf(rule, start));
  const buttonLabel = $derived.by(() => {
    if (task.rrule === "") return tc("repeat", "None");
    if (rule === null) return t("Repeats");
    const p = presets.find((x) => x.key === presetKey);
    return p === undefined ? describe(rule, start, mode) : completion ? SIMPLE_LABELS[p.key]! : p.label;
  });

  let customOpen = $state(false);
  const showCustom = $derived(rule !== null && (customOpen || presetKey === "custom"));
  let menu = $state<HTMLElement | undefined>();
  let menuButton = $state<HTMLButtonElement>();

  const items = $derived<MenuItem[]>([
    { id: "none", label: tc("repeat", "None"), checked: task.rrule === "" },
    ...presets.map((p) => ({ id: p.key, label: completion ? SIMPLE_LABELS[p.key]! : p.label, checked: presetKey === p.key })),
    { id: "custom", label: t("Custom…"), checked: presetKey === "custom" },
  ]);

  /**
   * Runs the rule. A due-mode rule carries every BY part (A1: the start gives them, so a unit switch
   * writes `FREQ=WEEKLY;BYDAY=MO`, not a bare `FREQ=WEEKLY`) and the week start where it matters; a
   * completion-mode rule is the simple form.
   */
  function run(next: Rule | null, nextMode: Mode = mode) {
    let out = next;
    if (out !== null && nextMode === "due") {
      out = explicit(out, start);
      if (out.freq === "weekly" && out.byDay !== undefined) out = withWeekdays(out, out.byDay, weekStart);
    }
    if (commands.run("task.setRepeat", { id: task.id, rrule: out === null ? "" : formatRule(out), mode: nextMode, session }) === "paywall") refusals++;
  }

  /** A change from the custom form's own controls (the interval, the unit, the weekdays, the monthly choice) keeps the form open. */
  function change(next: Rule, form = true) {
    if (form) customOpen = true;
    run(next);
  }

  function onmenu(id: string) {
    if (id === "none") {
      customOpen = false;
      run(null);
      return;
    }
    const weekly = presets.find((p) => p.key === "weekly")!.rule;
    if (id === "custom") {
      customOpen = true;
      // From no repeat the form starts at the weekly preset; from a rule it edits that one.
      if (rule === null) run(completion ? simplify(weekly) : weekly);
      return;
    }
    const p = presets.find((x) => x.key === id);
    if (p === undefined) return;
    customOpen = false;
    // A preset is a cadence: the end the rule has stays.
    const end = rule?.count !== undefined ? { count: rule.count } : rule?.until !== undefined ? { until: rule.until } : {};
    run({ ...(completion ? simplify(p.rule) : p.rule), ...end });
  }

  // The number fields keep their text while it is not a number in range; the rule wins once it changes.
  let intervalText = $state("");
  let countText = $state("");
  $effect.pre(() => {
    const n = rule?.interval;
    untrack(() => {
      if (n !== undefined && Number(intervalText) !== n) intervalText = String(n);
    });
  });
  $effect.pre(() => {
    const n = rule?.count;
    untrack(() => {
      if (n !== undefined && Number(countText) !== n) countText = String(n);
    });
  });

  function onintervalinput(e: Event & { currentTarget: HTMLInputElement }) {
    const n = e.currentTarget.valueAsNumber;
    if (rule !== null && Number.isInteger(n) && n >= 1 && n <= 99 && n !== rule.interval) change(withInterval(rule, n));
  }

  function oncountinput(e: Event & { currentTarget: HTMLInputElement }) {
    const n = e.currentTarget.valueAsNumber;
    if (rule !== null && Number.isInteger(n) && n >= 1 && n <= 999 && n !== rule.count) change(withEnd(rule, { kind: "after", n }), false);
  }

  function onuntilchange(e: Event & { currentTarget: HTMLInputElement }) {
    const day = epochDayOfIso(e.currentTarget.value);
    if (rule !== null && day !== undefined && day >= startDay && e.currentTarget.value !== rule.until) change(withEnd(rule, { kind: "on", date: e.currentTarget.value }), false);
  }

  const weekdays = $derived(Array.from({ length: 7 }, (_, i) => (((weekStart - 1 + i) % 7) + 1) as Weekday));
  const startWeekday = $derived(weekdayOfEpochDay(startDay));
  const days = $derived(rule?.byDay ?? [startWeekday]);

  function toggleDay(d: Weekday) {
    if (rule === null) return;
    const on = days.includes(d);
    if (on && days.length === 1) return; // at least one stays on
    change(withWeekdays(rule, on ? days.filter((x) => x !== d) : [...days, d], weekStart));
  }

  const monthlyRadios = $derived(rule === null ? [] : monthlyChoices(rule, start));

  const endKind = $derived(rule?.count !== undefined ? "after" : rule?.until !== undefined ? "on" : "never");

  function onend(kind: "never" | "on" | "after") {
    if (rule === null) return;
    // Three months on, ten times: a start the end does not shut out (a rule with no date after it is refused).
    if (kind === "on") change(withEnd(rule, { kind: "on", date: isoOfEpochDay(addInterval({ freq: "monthly", interval: 3 }, startDay)) }), false);
    else if (kind === "after") change(withEnd(rule, { kind: "after", n: 10 }), false);
    else change(withEnd(rule, { kind: "never" }), false);
  }

  function onmode(next: Mode) {
    if (rule === null || next === mode) return;
    // Completion mode takes only the interval and the end (A9).
    run(next === "completion" ? simplify(rule) : rule, next);
  }

  const preview = $derived.by(() => {
    const s = seriesOf(task);
    if (s === undefined || rule === null) return undefined;
    if (completion) {
      const n = rule.interval;
      switch (rule.freq) {
        case "daily":
          return tn(n, "{n} day after you complete it", "{n} days after you complete it");
        case "weekly":
          return tn(n, "{n} week after you complete it", "{n} weeks after you complete it");
        case "monthly":
          return tn(n, "{n} month after you complete it", "{n} months after you complete it");
        case "yearly":
          return tn(n, "{n} year after you complete it", "{n} years after you complete it");
      }
    }
    // Windows of growing length: a daily rule needs 3 days, a yearly one 3 years.
    let found: number[] = [];
    for (const span of [45, 400, 3700]) {
      found = futureOccurrences(s, s.anchor + 1, s.anchor + span).slice(0, NEXT_DATES);
      if (found.length === NEXT_DATES) break;
    }
    return found.length === 0 ? t("No more occurrences") : t("Next: {dates}", { dates: found.map((d) => formatDay(dateOfEpochDay(d), "chip")).join(" · ") });
  });
</script>

{#if !hidden}
  <section class="repeat" aria-label={t("Repeat")}>
    <div class="row">
      <span class="name">{t("Repeat")}</span>
      <button
        bind:this={menuButton}
        type="button"
        class="pick"
        aria-label={t("Repeat: {rule}", { rule: buttonLabel })}
        aria-haspopup="menu"
        aria-expanded={menu !== undefined}
        onclick={() => (menu = menu ? undefined : menuButton)}
      >
        <span class="label">{buttonLabel}</span><Icon name="chevron-down" size={16} />
      </button>
    </div>

    {#if rule !== null}
      {#if showCustom}
        <div class="custom">
          <div class="every">
            <span class="name">{t("Every")}</span>
            <div class="number">
              <TextInput
                bind:value={intervalText}
                type="number"
                attrs={{ "aria-label": t("Repeat every"), min: 1, max: 99, inputmode: "numeric", readonly: !canEdit, oninput: onintervalinput }}
              />
            </div>
            <Segmented label={t("Unit")} options={UNITS} value={rule.freq} onselect={(f) => change(withInterval(rule, rule.interval, f))} />
          </div>
          {#if rule.freq === "weekly" && !completion}
            <div class="days" role="group" aria-label={t("Weekdays")}>
              {#each weekdays as d (d)}
                <button type="button" class="day" aria-label={weekdayName(d)} aria-pressed={days.includes(d)} onclick={() => toggleDay(d)}>{formatWeekday(d)}</button>
              {/each}
            </div>
          {:else if rule.freq === "monthly" && !completion}
            {#key refusals}
              <div class="radios" role="radiogroup" aria-label={t("Monthly on")}>
                {#each monthlyRadios as c (c.kind)}
                  <label class="radio">
                    <input type="radio" name={`monthly-${session}`} checked={c.checked} onchange={() => change(withMonthly(rule, c.kind, start))} />
                    <span>{c.label}</span>
                  </label>
                {/each}
              </div>
            {/key}
          {/if}
        </div>
      {/if}

      <!-- Each on one line as Repeat's own (owner 2026-12-21): the name at the start, the control at the end; an end's
           date or count goes on the line under it, at the end too. -->
      <div class="field">
        <div class="row">
          <span class="name">{t("Ends")}</span>
          <Segmented
            label={t("Ends")}
            options={[
              { value: "never", label: t("Never") },
              { value: "on", label: t("On date") },
              { value: "after", label: tc("ends", "After") },
            ]}
            value={endKind}
            onselect={onend}
          />
        </div>
        {#if endKind === "on"}
          <div class="end">
            <div class="number wide">
              <TextInput value={rule.until ?? ""} type="date" attrs={{ "aria-label": t("Ends on"), min: start, readonly: !canEdit, onchange: onuntilchange }} />
            </div>
          </div>
        {:else if endKind === "after"}
          <div class="end">
            <span class="hint">{t("counting from {date}", { date: startLabel })}</span>
            <div class="number">
              <TextInput bind:value={countText} type="number" attrs={{ "aria-label": t("Occurrences"), min: 1, max: 999, inputmode: "numeric", readonly: !canEdit, oninput: oncountinput }} />
            </div>
          </div>
        {/if}
      </div>

      <div class="field">
        <div class="row">
          <span class="name">{t("Repeat from")}</span>
          <Segmented
            label={t("Repeat from")}
            options={[
              { value: "due", label: t("Due date") },
              { value: "completion", label: t("Completion") },
            ]}
            value={mode}
            onselect={onmode}
          />
        </div>
        {#if completion}<p class="hint">{t("The next one counts from the day you complete it, so weekdays and month days are not kept.")}</p>{/if}
      </div>

      {#if preview !== undefined}<p class="preview" role="status">{preview}</p>{/if}
    {/if}
  </section>

  {#if menu}
    <Menu {items} anchor={menu} onselect={onmenu} onclose={() => (menu = undefined)} />
  {/if}
{/if}

<style>
  .repeat {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    /* No line above it: the date panel parts its sections with air, one divider under the month (owner 2026-12-21). */
    font-size: var(--text-13);
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    min-height: 1.75rem;
  }
  .name {
    color: var(--muted-foreground);
  }
  .pick {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    box-sizing: border-box;
    min-width: 0;
    height: 1.75rem;
    padding: 0 0.5rem 0 0.625rem;
    /* A soft fill, no frame, as the panel's quick buttons. */
    border: 0;
    border-radius: var(--radius-control);
    background: color-mix(in oklch, var(--foreground) 5%, transparent);
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-12);
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  .pick .label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  @media (hover: hover) and (pointer: fine) {
    .pick:hover {
      background: color-mix(in oklch, var(--foreground) 9%, transparent);
    }
  }
  @media (pointer: coarse) {
    .pick {
      height: 2.75rem;
    }
  }
  .custom,
  .field {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
  }
  .every {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }
  .end {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-2);
  }
  .number {
    width: 4rem;
  }
  .number.wide {
    width: 9rem;
  }
  .days {
    display: flex;
    gap: var(--space-1);
  }
  .day {
    flex: 1;
    box-sizing: border-box;
    height: 2rem;
    min-width: 0;
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--radius-control);
    background: color-mix(in oklch, var(--foreground) 5%, transparent);
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-13);
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  .day[aria-pressed="true"] {
    border-color: var(--primary);
    background: var(--primary);
    color: var(--primary-foreground);
  }
  @media (pointer: coarse) {
    .day {
      height: 2.75rem;
    }
  }
  .radios {
    display: flex;
    flex-direction: column;
  }
  .radio {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 2rem;
  }
  @media (pointer: coarse) {
    .radio {
      min-height: 2.75rem;
    }
  }
  /* Quiet lines under the controls, as the reminders' notes (owner 2026-12-21: "Next" read as a setting). */
  .hint,
  .preview {
    margin: 0;
    color: color-mix(in oklch, var(--muted-foreground) 72%, transparent);
    font-size: var(--text-11);
    line-height: 1.35;
  }
</style>
