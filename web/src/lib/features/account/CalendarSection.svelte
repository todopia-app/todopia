<script lang="ts">
  import { t, tc } from "../../core/i18n";
  import type { CalendarView, Commands } from "../../commands";
  import { formatTime, formatWeekday, formatWeekdayLong } from "../../core/time";
  import { durationLabel, MOTTO_MAX, preferences, type TimeFormatChoice } from "../../model/settings";
  import { validNight } from "../../model/time-axis";
  import type { SyncEngine } from "../../sync";
  import { Icon, Segmented, TextInput } from "../../ui";
  import TimeField from "../../ui/TimeField.svelte";
  import { CommandMenu } from "../../widgets";
  import Group from "./Group.svelte";
  import Row from "./Row.svelte";
  import Switch from "./Switch.svelte";
  import { timeFormatChoice } from "./time-format";

  // The Calendar section of the settings screen (M3a spec §6.6): week start, time format,
  // default duration and the motto line in the top bar (top bar polish 2026-11-20). Preferences are local data (the synced `user_settings` row), so the section
  // works offline; every control runs a settings command (ADR 0011: none is undoable). While the
  // row has not arrived the defaults show disabled.
  let {
    commands,
    engine,
    userId,
    calendar,
  }: { commands: Commands; engine: SyncEngine; userId: string | undefined; calendar: CalendarView } = $props();

  /** The durations the menu offers; the command accepts any valid one. */
  const DURATIONS = [15, 30, 45, 60, 90, 120] as const;
  const FORMATS: { value: TimeFormatChoice; label: string }[] = [
    { value: "24h", label: t("24-hour") },
    { value: "12h", label: t("12-hour") },
  ];

  const row = $derived(userId === undefined ? undefined : engine.settingsOf(userId));
  const weekStart = $derived(row?.weekStart ?? 0);
  const format = $derived(timeFormatChoice(row));
  const duration = $derived(preferences(engine, userId).defaultDurationMin);
  // The motto line in the top bar (top bar polish 2026-11-20): shown or hidden, its text kept.
  const showMotto = $derived(preferences(engine, userId).showMotto);

  // Live previews (settings polish 2026-11-21, item E): what a choice looks like, from the resolved preference (a
  // locale default shows the locale's): the week's day order and two sample times.
  const resolved = $derived(preferences(engine, userId));
  const weekOrder = $derived(
    Array.from({ length: 7 }, (_, i) => formatWeekday(((resolved.weekStart - 1 + i) % 7) + 1)).join(" "),
  );
  const timeSample = $derived(`${formatTime(9 * 60 + 30, resolved.hour12)} · ${formatTime(15 * 60 + 30, resolved.hour12)}`);

  // The motto itself, edited here too (the top bar edits it in place): Enter (focus stays) or blur saves through `settings.motto`
  // (one undo step, unchanged text runs nothing), Esc puts the stored text back and leaves the dialog open. While the
  // field has focus a remote change does not overwrite what is being typed.
  const mottoText = $derived(resolved.motto);
  let draft = $state("");
  let typing = $state(false);
  $effect.pre(() => {
    if (!typing) draft = mottoText;
  });
  function saveMotto() {
    typing = false;
    if (draft !== mottoText) commands.run("settings.motto", { text: draft });
  }
  function onMottoKey(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (draft !== mottoText) commands.run("settings.motto", { text: draft }); // focus stays in the field
    } else if (e.key === "Escape" && draft !== mottoText) {
      e.preventDefault();
      e.stopPropagation(); // the dialog's Esc would close the settings
      draft = mottoText;
    }
  }

  // Highlight weekends and Day progress (settings polish 2026-11-21: every preference shows here, not only in `⌘K`).
  // Day progress is one control over two stores: shown or hidden is this device's (`calendar.dayProgress`), every
  // day or today only is synced; choosing Every day / Today on a device that hides it shows it first.
  const weekends = $derived(preferences(engine, userId).highlightWeekends);
  const strongerGrid = $derived(preferences(engine, userId).strongerGrid);
  type Progress = "all" | "today" | "off";
  const progress = $derived<Progress>(
    !calendar.dayProgress ? "off" : preferences(engine, userId).dayProgressTodayOnly ? "today" : "all",
  );
  const PROGRESS: { value: Progress; label: string }[] = [
    { value: "all", label: t("Every day") },
    { value: "today", label: t("Today") },
    { value: "off", label: t("Off") },
  ];
  function setProgress(p: Progress) {
    if (p === progress) return;
    if ((p === "off") === calendar.dayProgress) commands.run("calendar.toggleDayProgress");
    if (p !== "off") commands.run("calendar.dayProgressDays", { todayOnly: p === "today" });
  }
  // How a sideways scroll ends, on this device (owner 2026-12-22).
  const SCROLL: { value: "days" | "free"; label: string }[] = [
    { value: "days", label: t("Whole days") },
    { value: "free", label: tc("scroll", "Free") },
  ];
  // Hide night hours (spec 2026-11-30): the switch and the range's two time fields in 15-minute steps. Both ends go
  // together (`calendar.nightHours`); a range that breaks the rule shows its message on the edited field and saves nothing.
  const night = $derived(resolved.night);
  // The From / To suggestions on the clock in use: a 12 / 24-hour change while Settings is open relabels them.
  const hour12 = $derived(resolved.hour12);
  const quarters = $derived(Array.from({ length: 96 }, (_, i) => ({ minute: i * 15, label: formatTime(i * 15, hour12) })));
  let nightError = $state<{ field: "from" | "to"; text: string }>();
  // A change that arrives from elsewhere (sync) replaces what was refused.
  $effect.pre(() => {
    void night.start;
    void night.end;
    nightError = undefined;
  });
  function setNight(field: "from" | "to", minute: number) {
    const m = minute % 1440; // 24:00 is midnight
    const start = field === "from" ? m : night.start;
    const end = field === "to" ? m : night.end;
    if (validNight(start, end)) {
      nightError = undefined;
      // `nightHours` compares with the stored row, so re-entering the shown default repairs an invalid stored range.
      commands.run("calendar.nightHours", { start, end });
    } else {
      nightError = {
        field,
        text: m % 15 !== 0 ? t("Use whole quarters of an hour.") : t("A hidden night is 1 to 18 hours."),
      };
    }
  }
  const ids = $props.id();
  let open = $state<"week" | "duration">();
  let weekButton = $state<HTMLButtonElement>();
  let durationButton = $state<HTMLButtonElement>();

  const weekLabel = $derived(weekStart === 0 ? t("Locale default") : formatWeekdayLong(weekStart));
  const weekEntries = $derived(
    Array.from({ length: 8 }, (_, day) => ({ id: "settings.weekStart" as const, args: { day }, checked: day === weekStart })),
  );
  const durationEntries = $derived(
    DURATIONS.map((min) => ({ id: "settings.defaultDuration" as const, args: { min }, checked: min === duration })),
  );
</script>

<div class="groups">
  <Group label={t("Calendar preferences")} disabled={row === undefined}>
    <Row label={t("Week starts on")} hint={weekOrder}>
      {#snippet children({ labelId })}
        <button
          bind:this={weekButton}
          id="{ids}-week-button"
          aria-labelledby="{labelId} {ids}-week-button"
          type="button"
          class="trigger"
          aria-haspopup="menu"
          aria-expanded={open === "week"}
          onclick={() => (open = open === "week" ? undefined : "week")}
        >
          {weekLabel}<Icon name="chevron-down" />
        </button>
      {/snippet}
    </Row>
    <Row label={t("Time format")} hint={timeSample}>
      <Segmented
        label={t("Time format")}
        value={format}
        options={FORMATS.map((f) => ({ ...f, title: commands.title("settings.timeFormat", { format: f.value }) }))}
        onselect={(f) => commands.run("settings.timeFormat", { format: f })}
      />
    </Row>
    <Row label={t("Default duration")} hint={t("For a new task with a time.")}>
      {#snippet children({ labelId })}
        <button
          bind:this={durationButton}
          id="{ids}-duration-button"
          aria-labelledby="{labelId} {ids}-duration-button"
          type="button"
          class="trigger"
          aria-haspopup="menu"
          aria-expanded={open === "duration"}
          onclick={() => (open = open === "duration" ? undefined : "duration")}
        >
          {durationLabel(duration)}<Icon name="chevron-down" />
        </button>
      {/snippet}
    </Row>
  </Group>

  <Group title={t("Display")} disabled={row === undefined}>
    <Row label={t("Highlight weekends")} as="label">
      <Switch checked={weekends} onchange={(v) => v !== weekends && commands.run("calendar.toggleWeekends")} />
    </Row>
    <Row label={t("Stronger grid lines")} as="label">
      <Switch checked={strongerGrid} onchange={(v) => v !== strongerGrid && commands.run("calendar.toggleStrongerGrid")} />
    </Row>
    <Row label={t("Hide night hours")} hint={t("Fold the hours you sleep into a thin strip.")} as="label">
      <Switch checked={night.hidden} onchange={(v) => v !== night.hidden && commands.run("calendar.toggleNight")} />
    </Row>
    <Row label={t("Night from")}>
      <TimeField label={tc("time", "From")} value={night.start} hour12={resolved.hour12} suggestions={quarters} onchange={(m) => setNight("from", m)} error={nightError?.field === "from" ? nightError.text : undefined} />
    </Row>
    <Row label={t("Night to")}>
      <TimeField label={tc("time", "To")} value={night.end} hour12={resolved.hour12} suggestions={quarters} onchange={(m) => setNight("to", m)} error={nightError?.field === "to" ? nightError.text : undefined} />
    </Row>
    <Row label={t("Day progress")} hint={t("The ring by each date. Off is for this device.")}>
      <Segmented label={t("Day progress")} value={progress} options={PROGRESS} onselect={setProgress} />
    </Row>
    <Row label={t("Calendar scroll")} hint={t("Where a sideways swipe stops. For this device.")}>
      <Segmented
        label={t("Calendar scroll")}
        value={calendar.freeScroll ? "free" : "days"}
        options={SCROLL}
        onselect={(s) => (s === "free") !== calendar.freeScroll && commands.run("calendar.toggleFreeScroll")}
      />
    </Row>
    <Row label={t("Motto")} hint={t("Your own line of text in the top bar.")} stack>
      {#snippet children({ labelId, hintId })}
        <TextInput
          bind:value={draft}
          placeholder={t("Keep in mind…")}
          attrs={{
            "aria-labelledby": labelId,
            "aria-describedby": hintId,
            maxlength: MOTTO_MAX,
            onfocus: () => (typing = true),
            onblur: saveMotto,
            onkeydown: onMottoKey,
          }}
        />
      {/snippet}
    </Row>
    <Row label={t("Show motto in the top bar")} as="label">
      <Switch checked={showMotto} onchange={(v) => commands.run("settings.showMotto", { on: v })} />
    </Row>
  </Group>
</div>

{#if row === undefined}
  <p class="note" role="status">{t("Your preferences are still loading.")}</p>
{/if}

{#if open === "week"}
  <CommandMenu {commands} anchor={weekButton} entries={weekEntries} onclose={() => (open = undefined)} />
{:else if open === "duration"}
  <CommandMenu {commands} anchor={durationButton} entries={durationEntries} onclose={() => (open = undefined)} />
{/if}

<style>
  .groups {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    --input: var(--background);
  }
  .groups :global(input) {
    border-color: color-mix(in oklch, var(--border) 82%, transparent);
  }
  /* Loam's secondary pill (the `Button` look), as a menu trigger that carries the current value. */
  .trigger {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    box-sizing: border-box;
    height: 2rem;
    padding: 0 var(--space-3) 0 var(--space-4);
    border: 1px solid transparent;
    border-radius: var(--radius-control);
    background: var(--secondary);
    color: var(--secondary-foreground);
    box-shadow: var(--shadow-2xs);
    font: inherit;
    font-size: var(--text-13);
    font-weight: 600;
    white-space: nowrap;
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  .trigger:disabled {
    cursor: var(--cursor-arrow);
  }
  .trigger[aria-expanded="true"] {
    background: var(--accent);
  }
  @media (hover: hover) and (pointer: fine) {
    .trigger:hover:not(:disabled) {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  @media (pointer: coarse) {
    .trigger {
      height: 2.75rem;
    }
  }
  .note {
    margin: var(--space-3) 0 0;
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
</style>
