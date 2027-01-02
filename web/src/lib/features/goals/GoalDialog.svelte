<script lang="ts">
  import { untrack } from "svelte";
  import { t as tr, tc } from "../../core/i18n";
  import type { Commands } from "../../commands";
  import { uuidv7 } from "../../core/id";
  import { GoalMeasure } from "../../core/pb/todopia/sync/v1/entities_pb";
  import { deviceZone, isoOfEpochDay, wallClock } from "../../core/time";
  import { LIFE_AREAS, type LifeArea } from "../../life/pages";
  import { AREA_HUES, isBySteps, liveGoal, pinnedGoals, type GoalFields } from "../../model/goal";
  import { roundValue } from "../../model/goal-edit";
  import { formatCompact, suggestMilestones } from "../../model/goal-math";
  import { HUES, hueTitle, type Hue } from "../../model/list";
  import type { SyncEngine } from "../../sync";
  import { Button, Dialog, Icon, IconButton } from "../../ui";
  import { areaName } from "./areas";
  import { addMilestone, droppedNote, fitMilestones, hueAfterNewest, splitUnit } from "./dialog";
  import { editableValue, parseValue } from "./page";

  // The one form of a goal (spec 2027-01-01 §4, ADR 0100), the `goals` chunk's: `app`'s shell mounts it for `ui.goalDialog`
  // (the Goals page, a life area, the sidebar's `+`, `⌘K`). The name, the description, the life area, the deadline, and how it is
  // measured: by its steps (tasks, added on the goal), or by a number: where it is now, its target and its unit, with the
  // milestones and an earlier start behind More. Create runs `goal.create` (one undo step) with an id made here, pins the
  // goal when none is pinned and, from the calendar, opens it; a refused run keeps the dialog open. Edit runs `goal.edit`
  // with only the fields that changed: another measure writes nothing but the measure, so turned back all is as it was.
  let {
    engine,
    commands,
    id,
    area: areaProp,
    userId,
    today: todayProp,
    onpage = false,
    onclose,
  }: {
    engine: SyncEngine;
    commands: Commands;
    /** The goal to edit; without it the dialog creates one. */
    id?: string;
    /** The life area a new goal begins with. */
    area?: LifeArea;
    /** Whose pinned goal decides whether a new goal is pinned. */
    userId?: string;
    /** The device's `YYYY-MM-DD` (default: read when the dialog opens). */
    today?: string;
    /** Over a life page: the new goal shows among the others there, its own page does not open. */
    onpage?: boolean;
    onclose: () => void;
  } = $props();

  const uid = $props.id();
  const locale = typeof navigator === "undefined" ? "en" : navigator.language;
  const today = untrack(() => todayProp ?? isoOfEpochDay(wallClock(Date.now(), deviceZone()).day));
  const goal = untrack(() => liveGoal(engine, id));
  const editing = goal !== undefined;
  const checkins = untrack(() => (goal === undefined ? [] : engine.checkinsOf(goal.id).map((c) => c.date)));
  /** The number is asked for from nothing: a new goal, or one made by steps, which holds 0 → 1. */
  const isFresh = goal === undefined || (isBySteps(goal) && goal.startValue === 0 && goal.targetValue === 1 && goal.unit === "" && checkins.length === 0);

  // The goal vanishing under the dialog (trashed on another device) closes it.
  $effect(() => {
    if (id !== undefined && liveGoal(engine, id) === undefined) untrack(onclose);
  });

  let title = $state(goal?.title ?? "");
  let why = $state(goal?.why ?? "");
  let area = $state(goal?.area ?? untrack(() => areaProp) ?? "");
  let deadline = $state(goal?.deadline ?? "");
  let bySteps = $state(goal === undefined || isBySteps(goal));
  let color = $state<Hue | undefined>(goal ? (HUES.find((h) => h === goal.color) ?? "neutral") : undefined);
  let more = $state(false);

  let nowText = $state("");
  let startDate = $state(goal?.startDate ?? today);
  let startText = $state(goal && !isFresh ? editableValue(goal.startValue, locale) : "");
  let targetText = $state(goal && !isFresh ? editableValue(goal.targetValue, locale) : "");
  let unit = $state(goal?.unit ?? "");
  let prefix = $state(goal?.prefix ?? "");
  // The user's milestone list once they touched it (or the goal's own in Edit); before, Create suggests.
  let userMs = $state<number[] | undefined>(goal && !isFresh ? [...goal.milestones] : undefined);
  let msText = $state("");
  // The new goal's id, one per dialog: a second submit while the first waits for the lazy step names the same goal, which
  // `goal.create` then refuses (the id is taken), so one dialog never makes two goals.
  const newId = uuidv7();

  // A new goal takes its area's colour; an edited one follows a new area while it still wore the old one's.
  const ownColor = $derived<Hue>(
    color !== undefined && !(editing && color === goal.color && area !== goal.area && AREA_HUES[goal.area] === goal.color) ? color : (AREA_HUES[area] ?? (editing ? (color ?? "blue") : hueAfterNewest(engine.goals.values()))),
  );

  // Only treat a fresh number as "started earlier" once the user actually enters a start date or value.
  const startSet = $derived(isFresh && (startDate !== (goal?.startDate ?? today) || startText.trim() !== ""));
  const startActive = $derived(!isFresh || startSet);

  const num = (t: string) => parseValue(t, prefix, locale);
  const nowValue = $derived(nowText.trim() === "" ? 0 : num(nowText));
  const targetValue = $derived(num(targetText));
  // A growing goal counts from zero unless an earlier start says otherwise (owner 2026-12-14: "500 of 1,000" is half way,
  // not a new start); its "now" becomes the first check-in. A goal that goes down starts where the user is now.
  const fromZero = $derived(!startActive && nowValue !== undefined && targetValue !== undefined && nowValue > 0 && roundValue(targetValue) > roundValue(nowValue));
  const startValue = $derived(startActive ? num(startText) : fromZero ? 0 : nowValue);
  const startDay = $derived(startActive || editing ? startDate : today);
  const range = $derived(
    startValue !== undefined && targetValue !== undefined && roundValue(startValue) !== roundValue(targetValue) ? { start: startValue, target: targetValue } : undefined,
  );

  // The latest start: today, or a goal's own start when another zone made it "tomorrow" (the server allows today + 1),
  // so its Edit is never blocked by the date it already has; and never after the earliest check-in.
  const latestStart = goal !== undefined && goal.startDate > today ? goal.startDate : today;
  const earliest = [...checkins].sort()[0];
  const startMax = earliest !== undefined && earliest < latestStart ? earliest : latestStart;
  const startError = $derived(
    bySteps || !startActive
      ? undefined
      : !/^\d{4}-\d{2}-\d{2}$/.test(startDate)
        ? tr("Pick the day it started")
        : startDate > latestStart
          ? tr("The start can't be in the future")
          : startDate > startMax
            ? tr("The start can't be after the first check-in")
            : undefined,
  );
  const deadlineError = $derived(deadline !== "" && /^\d{4}-\d{2}-\d{2}$/.test(startDay) && deadline <= startDay ? tr("The deadline must come after the start") : undefined);

  // Suggestions lie ahead of where the user is now (the ones already passed say nothing): the start's that remain, else
  // a fresh set from now.
  const suggested = $derived.by(() => {
    if (range === undefined) return [];
    const all = suggestMilestones(roundValue(range.start), roundValue(range.target));
    if (!isFresh || nowValue === undefined) return all;
    const now = roundValue(nowValue);
    const dir = Math.sign(range.target - range.start);
    const left = all.filter((m) => dir * (m - now) > 0);
    return left.length > 0 ? left : suggestMilestones(now, roundValue(range.target));
  });
  const raw = $derived(userMs ?? suggested);
  const milestones = $derived(range ? fitMilestones(raw, range.start, range.target) : []);
  const dropped = $derived(!bySteps && range ? raw.length - milestones.length : 0);
  const addable = $derived(range ? addMilestone(milestones, num(msText), range.start, range.target) : undefined);

  const titleOk = $derived(title.trim() !== "" && title.trim().length <= 200);
  const valid = $derived(titleOk && deadlineError === undefined && (bySteps || (range !== undefined && (!isFresh || nowValue !== undefined) && startError === undefined)));

  const sameList = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => v === b[i]);
  /** The number's fields; a goal by steps keeps 0 → 1, so an older client reads it without an error. */
  const numbers = $derived(
    bySteps || range === undefined
      ? { unit: "", prefix: "", startValue: 0, startDate: startDay, targetValue: 1, milestones: [] }
      : { unit: unit.trim(), prefix, startValue: range.start, startDate: startDay, targetValue: range.target, milestones },
  );
  // Edit: the fields whose rounded value differs from the goal's.
  const changes = $derived.by((): Partial<GoalFields> => {
    if (goal === undefined) return {};
    const f: Partial<GoalFields> = {};
    if (title.trim() !== goal.title) f.title = title.trim();
    if (why.trim() !== goal.why) f.why = why.trim();
    if (area !== goal.area) f.area = area;
    if (ownColor !== goal.color) f.color = ownColor;
    if (deadline !== goal.deadline) f.deadline = deadline;
    if (bySteps !== isBySteps(goal)) f.measure = bySteps ? GoalMeasure.STEPS : GoalMeasure.UNSPECIFIED;
    if (bySteps) return f;
    if (numbers.unit !== goal.unit) f.unit = numbers.unit;
    if (numbers.prefix !== goal.prefix) f.prefix = numbers.prefix;
    if (roundValue(numbers.startValue) !== roundValue(goal.startValue)) f.startValue = numbers.startValue;
    if (numbers.startDate !== goal.startDate) f.startDate = numbers.startDate;
    if (roundValue(numbers.targetValue) !== roundValue(goal.targetValue)) f.targetValue = numbers.targetValue;
    if (!sameList(numbers.milestones, goal.milestones.map(roundValue))) f.milestones = numbers.milestones;
    return f;
  });
  const canSubmit = $derived(valid && (!editing || Object.keys(changes).length > 0));

  // A number field takes digits, separators and a sign only; leaving it shows the number grouped ("50000" → "50,000").
  const grouped = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const numeric = (set: (v: string) => void) => ({
    type: "text",
    inputmode: "decimal" as const,
    autocomplete: "off" as const,
    oninput: (e: Event & { currentTarget: HTMLInputElement }) => {
      const el = e.currentTarget;
      const clean = el.value.replace(/[^\d\s.,'’\-−\u00a0\u202f]/g, "");
      if (clean !== el.value) el.value = clean;
      set(clean);
    },
    onblur: (e: Event & { currentTarget: HTMLInputElement }) => {
      const v = num(e.currentTarget.value);
      if (v !== undefined) set((e.currentTarget.value = grouped.format(v)));
    },
  });

  // The typed unit shows its prefix ("$ per month"); typing a leading `$` sets it.
  const unitText = () => (prefix ? `${prefix} ${unit}` : unit);
  const setUnitText = (t: string) => ({ prefix, unit } = splitUnit(t));
  const compact = (v: number) => formatCompact(v, prefix, locale);

  function add() {
    if (addable === undefined) return;
    userMs = addable;
    msText = "";
  }

  function submit() {
    if (!canSubmit) return;
    const first = !bySteps && isFresh && (startActive || fromZero) && nowValue !== undefined ? { firstCheckin: { date: today, value: nowValue } } : {};
    const done = goal === undefined ? () => created(newId) : onclose;
    const ran =
      goal !== undefined
        ? commands.run("goal.edit", { id: goal.id, fields: changes, ...first })
        : commands.run("goal.create", {
            id: newId,
            fields: { title: title.trim(), why: why.trim(), area, color: ownColor, deadline, measure: bySteps ? GoalMeasure.STEPS : GoalMeasure.UNSPECIFIED, ...numbers },
            ...first,
          });
    if (ran === "ran") done();
    else if (ran instanceof Promise) void ran.then((o) => o.ok && done());
  }

  /** `Enter` is a new line in the description; with ⌘ / Ctrl it submits, as `Enter` does in the other fields. */
  function submitKey(e: KeyboardEvent) {
    if (e.key !== "Enter" || e.isComposing || !(e.metaKey || e.ctrlKey)) return;
    e.preventDefault();
    submit();
  }

  function created(id: string) {
    if (liveGoal(engine, id) !== undefined) {
      if (pinnedGoals(engine, userId === undefined ? undefined : engine.settingsOf(userId)).length === 0) commands.run("goal.pin", { id });
      if (!onpage) commands.run("goal.open", { id });
    }
    onclose();
  }
</script>

<Dialog labelledby="{uid}-title" size="sm" padding="none" {onclose}>
  <form
    class="form"
    onsubmit={(e) => {
      e.preventDefault();
      submit();
    }}
  >
    <header>
      <h2 id="{uid}-title">{editing ? tr("Edit goal") : tr("New goal")}</h2>
      <IconButton label={tr("Close")} onclick={onclose}><Icon name="x" size={16} /></IconButton>
    </header>

    <!-- svelte-ignore a11y_autofocus -->
    <input class="field" type="text" maxlength="200" autocomplete="off" aria-label={tr("What do you want to reach?")} placeholder={tr("What do you want to reach?")} autofocus={!editing} bind:value={title} />
    <textarea class="field text" rows="3" maxlength="5000" aria-label={tr("Description")} placeholder={tr("Description")} bind:value={why} onkeydown={submitKey}></textarea>
    <div class="two">
      <label>
        <span>{tr("Life area")}</span>
        <span class="select">
          <select class="field" bind:value={area}>
            <option value="">{tr("No life area")}</option>
            {#each LIFE_AREAS as a (a)}<option value={a}>{areaName(a)}</option>{/each}
          </select>
          <Icon name="chevron-down" size={13} />
        </span>
      </label>
      <label>
        <span>{tr("Deadline")}</span>
        <input class="field" type="date" bind:value={deadline} aria-invalid={deadlineError !== undefined} />
      </label>
    </div>
    {#if deadlineError}<p class="error" role="alert">{deadlineError}</p>{/if}

    <div class="measure" role="radiogroup" aria-label={tr("How to measure it")}>
      <button type="button" role="radio" aria-checked={bySteps} onclick={() => (bySteps = true)}>{tc("measure a goal by", "Steps")}</button>
      <button type="button" role="radio" aria-checked={!bySteps} onclick={() => (bySteps = false)}>{tc("measure a goal by", "Number")}</button>
    </div>

    {#if bySteps}
      <p class="hint">{tr("Steps become tasks: each can have a date")}</p>
    {:else}
      <div class="numbers" class:fresh={isFresh}>
        {#if isFresh}
          <label><span>{tc("goal", "Now")}</span><input class="field" placeholder="0" value={nowText} {...numeric((v) => (nowText = v))} /></label>
        {/if}
        <label><span>{tr("Target")}</span><input class="field" placeholder="100" value={targetText} {...numeric((v) => (targetText = v))} /></label>
        <label><span>{tr("Unit")}</span><input class="field" type="text" maxlength="26" autocomplete="off" autocapitalize="off" placeholder={tr("km, books, $")} bind:value={unitText, setUnitText} /></label>
      </div>
      <button type="button" class="more" aria-expanded={more} onclick={() => (more = !more)}>
        {tr("More: milestones, the start")}<Icon name={more ? "chevron-up" : "chevron-down"} size={12} />
      </button>
      {#if more}
        <div class="chips">
          {#each milestones as m (m)}
            <span class="chip" data-milestone={m}>
              {compact(m)}<button type="button" aria-label={tr("Remove {value}", { value: compact(m) })} onclick={() => (userMs = milestones.filter((x) => x !== m))}>×</button>
            </span>
          {/each}
          <input
            class="field add"
            aria-label={tr("Add a milestone")}
            placeholder={tr("Add a milestone")}
            disabled={!range}
            value={msText}
            {...numeric((v) => (msText = v))}
            onkeydown={(e) => {
              if (e.key !== "Enter" || e.isComposing) return;
              e.preventDefault();
              add();
            }}
          />
          <Button disabled={addable === undefined} onclick={add}>{tr("+ Add")}</Button>
        </div>
        <div class="two">
          <label><span>{tr("Started on")}</span><input class="field" type="date" max={startMax} bind:value={startDate} aria-invalid={startError !== undefined} /></label>
          <label><span>{tr("Value then")}</span><input class="field" placeholder="0" value={startText} {...numeric((v) => (startText = v))} /></label>
        </div>
      {/if}
      {#if startError}<p class="error" role="alert">{startError}</p>{/if}
      {#if dropped > 0}<p class="hint" role="status">{droppedNote(dropped)}</p>{/if}
    {/if}

    <footer>
      {#if editing}
        <div class="swatches" role="group" aria-label={tr("Colour")}>
          {#each HUES as h (h)}
            <button class="swatch" type="button" aria-label={hueTitle(h).toLowerCase()} aria-pressed={ownColor === h} onclick={() => (color = h)} style:background={`var(--pop-${h}-ink)`}></button>
          {/each}
        </div>
      {/if}
      <button class="submit" type="submit" disabled={!canSubmit}>{editing ? tr("Save") : tr("Add")}</button>
    </footer>
  </form>
</Dialog>

<style>
  .form {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    padding: 1.25rem 1.5rem 1.5rem;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-right: -0.5rem;
  }
  h2 {
    margin: 0;
    font-size: 1.25rem;
    font-weight: 600;
    letter-spacing: -0.02em;
  }
  .field {
    width: 100%;
    height: 2.5rem;
    padding: 0 0.875rem;
    border: 1px solid color-mix(in oklch, var(--border) 70%, transparent);
    border-radius: var(--radius-control);
    background: color-mix(in oklch, var(--background) 60%, transparent);
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-14);
    font-variant-numeric: tabular-nums;
  }
  .field.text {
    height: auto;
    min-height: 4.75rem;
    max-height: 40vh;
    padding-block: 0.5625rem;
    line-height: 1.45;
    resize: none;
    field-sizing: content;
  }
  .field::placeholder {
    color: color-mix(in oklch, var(--muted-foreground) 75%, transparent);
  }
  .field:focus-visible {
    border-color: var(--muted-foreground);
    outline: none;
  }
  .two,
  .numbers {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.625rem;
  }
  .numbers.fresh {
    grid-template-columns: 1fr 1fr 1.4fr;
  }
  label {
    display: grid;
    gap: 0.3125rem;
    min-width: 0;
  }
  label > span:first-child,
  .hint,
  .more {
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }
  .select {
    position: relative;
    display: grid;
    align-items: center;
  }
  .select :global(svg) {
    position: absolute;
    right: 0.75rem;
    color: var(--muted-foreground);
    pointer-events: none;
  }
  select.field {
    padding-right: 2rem;
    appearance: none;
  }
  .measure {
    display: flex;
    gap: 0.25rem;
    padding: 0.1875rem;
    border-radius: var(--radius-control);
    background: color-mix(in oklch, var(--muted-foreground) 10%, transparent);
  }
  .measure button {
    height: 2rem;
    padding: 0 0.875rem;
    border: 0;
    border-radius: calc(var(--radius-control) - 0.125rem);
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-13);
    cursor: var(--cursor-hand);
  }
  .measure button[aria-checked="true"] {
    background: color-mix(in oklch, var(--popover), var(--foreground) 14%);
    color: var(--foreground);
  }
  .hint,
  .error {
    margin: 0;
  }
  .error {
    color: var(--destructive);
    font-size: var(--text-12);
  }
  .more {
    display: inline-flex;
    align-items: center;
    align-self: start;
    gap: 0.25rem;
    padding: 0.25rem 0;
    border: 0;
    background: none;
    font-family: inherit;
    cursor: var(--cursor-hand);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.375rem;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    height: 1.75rem;
    padding-left: 0.625rem;
    border-radius: var(--radius-control);
    background: color-mix(in oklch, var(--muted-foreground) 12%, transparent);
    font-size: var(--text-13);
    font-variant-numeric: tabular-nums;
  }
  .chip button {
    padding: 0 0.5rem;
    border: 0;
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    cursor: var(--cursor-hand);
  }
  .add {
    flex: 1 1 8rem;
    width: auto;
    height: 1.75rem;
  }
  footer {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    margin-top: 0.25rem;
  }
  .swatches {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .swatch {
    width: 1rem;
    height: 1rem;
    padding: 0;
    border: 0;
    border-radius: 50%;
    cursor: var(--cursor-hand);
  }
  .swatch[aria-pressed="true"] {
    box-shadow:
      0 0 0 2px var(--popover),
      0 0 0 3.5px var(--foreground);
  }
  .submit {
    height: 2.25rem;
    margin-left: auto;
    padding: 0 1.125rem;
    border: 0;
    border-radius: var(--radius-control);
    background: var(--primary);
    color: var(--primary-foreground);
    font: inherit;
    font-size: var(--text-14);
    font-weight: 500;
    cursor: var(--cursor-hand);
  }
  .submit:disabled {
    opacity: 0.45;
    cursor: default;
  }
  @media (max-width: 767px) {
    .field,
    .measure button,
    .submit {
      min-height: 2.75rem;
      font-size: 1rem;
    }
    .form {
      padding-inline: 1.125rem;
    }
  }
</style>
