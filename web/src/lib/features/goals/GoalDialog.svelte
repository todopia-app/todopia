<script lang="ts">
  import { untrack } from "svelte";
  import type { Commands } from "../../commands";
  import { uuidv7 } from "../../core/id";
  import { deviceZone, isoOfEpochDay, wallClock } from "../../core/time";
  import { liveGoal, type GoalFields } from "../../model/goal";
  import { roundValue } from "../../model/goal-edit";
  import { formatCompact, suggestMilestones } from "../../model/goal-math";
  import { HUES, type Hue } from "../../model/list";
  import type { SyncEngine } from "../../sync";
  import { Button, Dialog, Icon } from "../../ui";
  import { GoalRing } from "../../widgets";
  import { addMilestone, addMonths, droppedNote, fitMilestones, splitUnit } from "./dialog";
  import { editableValue, parseValue } from "./page";

  // The create / edit dialog (goals spec §6.4), the `goals` chunk's: `app`'s shell mounts it for `ui.goalDialog` (the
  // sidebar's `+`, `⌘K` "New goal…", "Edit goal…") without the page being open. Create runs `goal.create` (one undo
  // step) with an id made here, then pins that goal when none is pinned and opens it (after the step's lazy chunk when
  // the run waits for it); a refused run keeps the dialog open. Edit runs `goal.edit` with only the fields that changed.
  // Every number is judged as the goal step stores it, rounded to 2 decimals. "Started earlier?" starts collapsed: the
  // goal starts today at "where you are now"; expanded, the start comes from its two fields and "now" becomes the first
  // check-in. Milestones are suggested until the user touches them; a change of start or target keeps the ones that
  // still fall inside and says how many leave.
  let {
    engine,
    commands,
    id,
    userId,
    today: todayProp,
    onclose,
  }: {
    engine: SyncEngine;
    commands: Commands;
    /** The goal to edit; without it the dialog creates one. */
    id?: string;
    /** Whose pinned goal decides whether a new goal is pinned. */
    userId?: string;
    /** The device's `YYYY-MM-DD` (default: read when the dialog opens). */
    today?: string;
    onclose: () => void;
  } = $props();

  const locale = typeof navigator === "undefined" ? "en" : navigator.language;
  const today = untrack(() => todayProp ?? isoOfEpochDay(wallClock(Date.now(), deviceZone()).day));
  const goal = untrack(() => liveGoal(engine, id));
  const editing = goal !== undefined;

  // The goal vanishing under the dialog (trashed on another device) closes it.
  $effect(() => {
    if (id !== undefined && liveGoal(engine, id) === undefined) untrack(onclose);
  });

  const UNITS = [
    { unit: "subscribers", prefix: "", label: "subscribers" },
    { unit: "per month", prefix: "$", label: "$ per month" },
    { unit: "kg", prefix: "", label: "kg" },
    { unit: "km", prefix: "", label: "km" },
    { unit: "books", prefix: "", label: "books" },
  ] as const;

  let titleText = $state(goal?.title ?? "");
  let nowText = $state("");
  let startOpen = $state(editing);
  let startDate = $state(goal?.startDate ?? today);
  let startText = $state(goal ? editableValue(goal.startValue, locale) : "");
  let targetText = $state(goal ? editableValue(goal.targetValue, locale) : "");
  let unit = $state(goal?.unit ?? "");
  let prefix = $state(goal?.prefix ?? "");
  let deadline = $state(goal?.deadline ?? "");
  let color = $state<Hue>(goal ? (HUES.find((h) => h === goal.color) ?? "neutral") : "blue");
  // The user's milestone list once they touched it (or the goal's own in Edit); before, Create suggests.
  let userMs = $state<number[] | undefined>(goal ? [...goal.milestones] : undefined);
  let msText = $state("");
  // The new goal's id, one per dialog: a second submit while the first waits for the lazy step names the same goal, which
  // `goal.create` then refuses (the id is taken), so one dialog never makes two goals.
  const newId = uuidv7();

  const num = (t: string) => parseValue(t, prefix, locale);
  const nowValue = $derived(num(nowText));
  const targetValue = $derived(num(targetText));
  // A growing goal counts from zero unless "Started earlier?" says otherwise (owner 2026-12-14: "500 of 1,000" is half
  // way, not a new start); its "now" becomes the first check-in. A goal that goes down starts where the user is now.
  const fromZero = $derived(!editing && !startOpen && nowValue !== undefined && targetValue !== undefined && nowValue > 0 && roundValue(targetValue) > roundValue(nowValue));
  const startValue = $derived(startOpen ? num(startText) : fromZero ? 0 : nowValue);
  const startDay = $derived(startOpen ? startDate : today);
  const range = $derived(
    startValue !== undefined && targetValue !== undefined && roundValue(startValue) !== roundValue(targetValue) ? { start: startValue, target: targetValue } : undefined,
  );

  // The latest start: today, or a goal's own start when another zone made it "tomorrow" (the server allows today + 1),
  // so its Edit is never blocked by the date it already has; and never after the earliest check-in.
  const latestStart = goal !== undefined && goal.startDate > today ? goal.startDate : today;
  const earliest = $derived(goal === undefined ? undefined : engine.checkinsOf(goal.id).map((c) => c.date).sort()[0]);
  const startMax = $derived(earliest !== undefined && earliest < latestStart ? earliest : latestStart);
  const startError = $derived(
    !startOpen
      ? undefined
      : !/^\d{4}-\d{2}-\d{2}$/.test(startDate)
        ? "Pick the day it started"
        : startDate > latestStart
          ? "The start can't be in the future"
          : startDate > startMax
            ? "The start can't be after the first check-in"
            : undefined,
  );
  const deadlineError = $derived(deadline !== "" && /^\d{4}-\d{2}-\d{2}$/.test(startDay) && deadline <= startDay ? "The deadline must come after the start" : undefined);

  // Suggestions lie ahead of where the user is now (the ones already passed say nothing): the start's that remain, else
  // a fresh set from now.
  const suggested = $derived.by(() => {
    if (range === undefined) return [];
    const all = suggestMilestones(roundValue(range.start), roundValue(range.target));
    if (editing || nowValue === undefined) return all;
    const now = roundValue(nowValue);
    const dir = Math.sign(range.target - range.start);
    const left = all.filter((m) => dir * (m - now) > 0);
    return left.length > 0 ? left : suggestMilestones(now, roundValue(range.target));
  });
  const raw = $derived(userMs ?? suggested);
  const milestones = $derived(range ? fitMilestones(raw, range.start, range.target) : []);
  const dropped = $derived(range ? raw.length - milestones.length : 0);
  const addable = $derived(range ? addMilestone(milestones, num(msText), range.start, range.target) : undefined);

  const titleOk = $derived(titleText.trim() !== "" && titleText.trim().length <= 200);
  const valid = $derived(titleOk && range !== undefined && (editing || nowValue !== undefined) && startError === undefined && deadlineError === undefined);

  const sameList = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => v === b[i]);
  // Edit: the fields whose rounded value differs from the goal's.
  const changes = $derived.by((): Partial<GoalFields> => {
    if (goal === undefined || range === undefined) return {};
    const f: Partial<GoalFields> = {};
    if (titleText.trim() !== goal.title) f.title = titleText.trim();
    if (color !== goal.color) f.color = color;
    if (unit.trim() !== goal.unit) f.unit = unit.trim();
    if (prefix !== goal.prefix) f.prefix = prefix;
    if (roundValue(range.start) !== roundValue(goal.startValue)) f.startValue = range.start;
    if (startDate !== goal.startDate) f.startDate = startDate;
    if (roundValue(range.target) !== roundValue(goal.targetValue)) f.targetValue = range.target;
    if (deadline !== goal.deadline) f.deadline = deadline;
    if (!sameList(milestones, goal.milestones.map(roundValue))) f.milestones = milestones;
    return f;
  });
  const canSubmit = $derived(valid && (!editing || Object.keys(changes).length > 0));
  // What still keeps Create disabled, said beside it, so a grey button is never a puzzle.
  const missing = $derived(
    !titleOk
      ? "Name your goal"
      : !editing && nowValue === undefined
        ? "Enter where you are now"
        : targetValue === undefined
          ? "Enter a target"
          : range === undefined
            ? "The target must differ from the start"
            : undefined,
  );

  // A number field takes digits, separators and a sign only; leaving it shows the number grouped ("50000" → "50,000").
  const grouped = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const numeric = (set: (v: string) => void) => ({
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

  const QUICK = [
    { months: 3, label: "3 months" },
    { months: 6, label: "6 months" },
    { months: 12, label: "1 year" },
  ] as const;
  const dateLabel = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric" });

  // The goal as it will read, live: its ring in the chosen colour and "12k → 50k subscribers · by Jun 14, 2027".
  const heroProgress = $derived(range && nowValue !== undefined ? Math.min(1, Math.max(0, (nowValue - range.start) / (range.target - range.start))) : 0);
  const summary = $derived.by(() => {
    const from = editing ? undefined : nowValue;
    if (targetValue === undefined) return undefined;
    const u = unit.trim() ? ` ${unit.trim()}` : "";
    // Growing: "500 / 1k" (how much of it is done); going down: "92 → 80 kg" (from where to where).
    const way = from === undefined ? `${compact(targetValue)}${u}` : targetValue > from ? `${compact(from)} / ${compact(targetValue)}${u}` : `${compact(from)} → ${compact(targetValue)}${u}`;
    return deadline && deadlineError === undefined ? `${way} · by ${dateLabel(deadline)}` : way;
  });

  function setUnit(u: (typeof UNITS)[number]) {
    unit = u.unit;
    prefix = u.prefix;
  }

  function removeMilestone(m: number) {
    userMs = milestones.filter((x) => x !== m);
  }

  function add() {
    if (addable === undefined) return;
    userMs = addable;
    msText = "";
  }

  function submit() {
    if (!canSubmit || range === undefined) return;
    if (goal !== undefined) {
      if (commands.run("goal.edit", { id: goal.id, fields: changes }) === "ran") onclose();
      return;
    }
    if (nowValue === undefined) return;
    const fields: GoalFields = {
      title: titleText.trim(),
      color,
      unit: unit.trim(),
      prefix,
      startValue: range.start,
      startDate: startDay,
      targetValue: range.target,
      deadline,
      milestones,
    };
    const id = newId;
    const ran = commands.run("goal.create", { id, fields, ...(startOpen || fromZero ? { firstCheckin: { date: today, value: nowValue } } : {}) });
    if (ran === "ran") created(id);
    else if (ran instanceof Promise) void ran.then((o) => o.ok && created(id));
  }

  function created(id: string) {
    if (liveGoal(engine, id) !== undefined) {
      if (liveGoal(engine, userId === undefined ? undefined : engine.settingsOf(userId)?.pinnedGoalId) === undefined) commands.run("goal.pin", { id });
      commands.run("goal.open", { id });
    }
    onclose();
  }

  const at = (m: number) => (range ? ((m - range.start) / (range.target - range.start)) * 100 : 0);
  const compact = (v: number) => formatCompact(v, prefix, locale);
</script>

{#snippet amount(value: string, set: (v: string) => void, placeholder: string)}
  <!-- The number reads as the goal does: "$ 10,000 per month", "50,000 subscribers". -->
  <span class="field affix">
    {#if prefix}<span class="soft" aria-hidden="true">{prefix}</span>{/if}
    <input class="num" type="text" inputmode="decimal" autocomplete="off" {placeholder} {value} {...numeric(set)} />
    {#if unit.trim()}<span class="soft unit" aria-hidden="true">{unit.trim()}</span>{/if}
  </span>
{/snippet}

<Dialog title={editing ? "Edit goal" : "New goal"} size="md" {onclose}>
  <form
    class="form"
    onsubmit={(e) => {
      e.preventDefault();
      submit();
    }}
  >
    <div class="hero">
      <GoalRing progress={heroProgress} {color} size={40} />
      <div class="hero-text">
        <!-- svelte-ignore a11y_autofocus -->
        <input class="title" type="text" maxlength="200" autocomplete="off" aria-label="What do you want to reach?" placeholder="What do you want to reach?" autofocus={!editing} bind:value={titleText} />
        <span class="summary num" class:soft={summary === undefined}>{summary ?? "Where you are → where you want to be"}</span>
      </div>
    </div>

    <div class="grid">
      {#if !editing}
        <label class="fld">
          <span>Where you are now</span>
          {@render amount(nowText, (v) => (nowText = v), "0")}
        </label>
      {/if}
      <label class="fld">
        <span>Target</span>
        {@render amount(targetText, (v) => (targetText = v), "10,000")}
      </label>
    </div>

    <div class="fld" role="group" aria-labelledby="goal-unit">
      <span id="goal-unit">Measured in</span>
      <div class="chips">
        {#each UNITS as u (u.label)}
          <button class="chip" type="button" aria-pressed={unit === u.unit && prefix === u.prefix} onclick={() => setUnit(u)}>{u.label}</button>
        {/each}
      </div>
      <input class="field" type="text" maxlength="26" autocomplete="off" aria-label="Unit" placeholder="or type your own — “$ per hour”, “pages”" bind:value={unitText, setUnitText} />
    </div>

    {#if !editing}
      <button class="quiet" type="button" aria-expanded={startOpen} onclick={() => (startOpen = !startOpen)}><Icon name={startOpen ? "chevron-down" : "chevron-right"} size={16} />Started earlier?</button>
    {/if}
    {#if startOpen}
      <div class="grid">
        <label class="fld">
          <span>Started on</span>
          <input class="field" type="date" max={startMax} bind:value={startDate} aria-invalid={startError !== undefined} />
        </label>
        <label class="fld">
          <span>Value then</span>
          <input class="field num" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value={startText} {...numeric((v) => (startText = v))} />
        </label>
      </div>
      {#if startError}<p class="error" role="alert">{startError}</p>{/if}
    {/if}


    <div class="fld" role="group" aria-labelledby="goal-deadline">
      <span id="goal-deadline">Deadline <span class="soft">optional</span></span>
      <div class="chips">
        {#each QUICK as q (q.months)}
          {@const d = addMonths(today, q.months)}
          <button class="chip" type="button" aria-pressed={deadline === d} onclick={() => (deadline = deadline === d ? "" : d)}>{q.label}</button>
        {/each}
        <input class="field date" type="date" aria-label="Deadline" bind:value={deadline} aria-invalid={deadlineError !== undefined} />
      </div>
    </div>
    <div class="fld" role="group" aria-labelledby="goal-colour">
      <span id="goal-colour">Colour</span>
      <div class="swatches">
        {#each HUES as h (h)}
          <button class="swatch" type="button" aria-label={h} aria-pressed={color === h} onclick={() => (color = h)} style:background={`var(--pop-${h}-ink)`}></button>
        {/each}
      </div>
    </div>
    {#if deadlineError}<p class="error" role="alert">{deadlineError}</p>{/if}

    <!-- Always laid out, so the dialog keeps its height when the numbers make the milestones possible. -->
    <div class="fld" role="group" aria-labelledby="goal-ms">
      <span id="goal-ms">Milestones on the way <span class="soft">— suggested, remove any</span></span>
      <div class="preview" data-preview aria-hidden="true">
        {#each milestones as m (m)}<i data-at={m} style:left={`${at(m)}%`}></i>{/each}
        {#if range}<i class="end" style:left="100%"></i>{/if}
      </div>
      <div class="chips">
        {#each milestones as m (m)}
          <span class="mchip num" data-milestone={m}>
            {compact(m)}
            <button type="button" aria-label={`Remove ${compact(m)}`} onclick={() => removeMilestone(m)}>×</button>
          </span>
        {:else}
          <span class="soft">{range ? "No milestones — just the finish" : "Set where you are and the target to see them"}</span>
        {/each}
      </div>
      <div class="add">
        <input
          class="field num"
          type="text"
          inputmode="decimal"
          autocomplete="off"
          aria-label="Add a milestone"
          placeholder="Add a milestone"
          disabled={!range}
          value={msText}
          {...numeric((v) => (msText = v))}
          onkeydown={(e) => {
            if (e.key !== "Enter" || e.isComposing) return;
            e.preventDefault();
            add();
          }}
        />
        <Button disabled={addable === undefined} onclick={add}>+ Add</Button>
      </div>
      {#if dropped > 0}<p class="note" role="status">{droppedNote(dropped)}</p>{/if}
    </div>

    <div class="actions">
      {#if missing && !editing}<span class="hint" aria-live="polite">{missing}</span>{/if}
      <Button onclick={onclose}>Cancel</Button>
      <Button variant="primary" type="submit" disabled={!canSubmit}>{editing ? "Save" : "Create goal"}</Button>
    </div>
  </form>
</Dialog>

<style>
  .form {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .fld {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
    font-size: 13px;
    font-weight: 500;
  }
  .soft {
    color: var(--muted-foreground);
    font-weight: 400;
  }
  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-4);
  }
  .field {
    box-sizing: border-box;
    width: 100%;
    height: 2.25rem;
    padding: 0 var(--space-3);
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
    background: var(--background);
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-15);
    font-weight: 400;
    outline: none;
  }
  .field:focus-visible {
    border-color: var(--ring);
  }
  .field:disabled {
    opacity: 0.5;
  }
  .field[aria-invalid="true"] {
    border-color: var(--pop-red-border);
  }
  .num {
    font-variant-numeric: tabular-nums;
  }
  .affix {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    cursor: text;
  }
  .affix:focus-within {
    border-color: var(--ring);
  }
  .affix input {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    outline: none;
  }
  .affix .unit {
    flex: none;
    max-width: 50%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .quiet {
    display: inline-flex;
    align-self: flex-start;
    align-items: center;
    gap: var(--space-1);
    margin-left: calc(-1 * var(--space-1));
    padding: var(--space-1);
    border: 0;
    border-radius: var(--radius-control);
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    cursor: var(--cursor-hand);
  }
  .quiet:hover {
    color: var(--foreground);
  }
  .error,
  .note {
    margin: 0;
    font-size: 13px;
  }
  .error {
    color: var(--pop-red-ink);
  }
  .note {
    color: var(--muted-foreground);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    min-height: 1.75rem;
  }
  .chip {
    height: 1.75rem;
    padding: 0 var(--space-3);
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
    background: none;
    color: var(--foreground);
    font: inherit;
    font-size: 13px;
    font-weight: 400;
    cursor: var(--cursor-hand);
  }
  .chip[aria-pressed="true"] {
    border-color: var(--foreground);
    background: var(--accent);
  }
  .hero {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding-bottom: var(--space-3);
    border-bottom: 1px solid var(--border);
  }
  .hero-text {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .title {
    width: 100%;
    padding: 0;
    border: 0;
    background: none;
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-18);
    font-weight: 600;
    outline: none;
  }
  .title::placeholder {
    color: var(--muted-foreground);
    font-weight: 500;
  }
  .summary {
    overflow: hidden;
    color: var(--secondary-foreground);
    font-size: 13px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .summary.soft {
    color: var(--muted-foreground);
  }
  .chips .date {
    width: auto;
    height: 1.75rem;
    font-size: 13px;
  }
  .add {
    display: flex;
    gap: var(--space-2);
  }
  .swatches {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    align-items: center;
    min-height: 2.25rem;
  }
  .swatch {
    width: 1.5rem;
    height: 1.5rem;
    padding: 0;
    border: 2px solid transparent;
    border-radius: var(--radius-control);
    cursor: var(--cursor-hand);
  }
  .swatch[aria-pressed="true"] {
    border-color: var(--foreground);
    outline: 2px solid var(--background);
    outline-offset: -4px;
  }
  .preview {
    position: relative;
    height: 0.5rem;
    border-radius: var(--radius-control);
    background: var(--muted);
  }
  .preview i {
    position: absolute;
    top: 50%;
    width: 0.625rem;
    height: 0.625rem;
    border: 2px solid var(--muted-foreground);
    border-radius: var(--radius-control);
    background: var(--card);
    transform: translate(-50%, -50%);
  }
  .preview .end {
    border-color: var(--foreground);
  }
  .mchip {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    height: 1.75rem;
    padding: 0 var(--space-2) 0 var(--space-3);
    border-radius: var(--radius-control);
    background: var(--muted);
    font-size: 13px;
    font-weight: 500;
  }
  .mchip button {
    padding: 0 var(--space-1);
    border: 0;
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    cursor: var(--cursor-hand);
  }
  .actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-2);
  }
  .hint {
    margin-inline-end: auto;
    color: var(--muted-foreground);
    font-size: 13px;
  }
</style>
