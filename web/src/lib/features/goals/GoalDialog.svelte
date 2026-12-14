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
  import { Button, Dialog } from "../../ui";
  import { addMilestone, droppedNote, fitMilestones } from "./dialog";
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
  const startValue = $derived(startOpen ? num(startText) : nowValue);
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

  const raw = $derived(userMs ?? (range ? suggestMilestones(roundValue(range.start), roundValue(range.target)) : []));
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
    const ran = commands.run("goal.create", { id, fields, ...(startOpen ? { firstCheckin: { date: today, value: nowValue } } : {}) });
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

<Dialog title={editing ? "Edit goal" : "New goal"} size="md" {onclose}>
  <form
    class="form"
    onsubmit={(e) => {
      e.preventDefault();
      submit();
    }}
  >
    <label class="fld">
      <span>What do you want to reach?</span>
      <input class="field" type="text" maxlength="200" autocomplete="off" placeholder="e.g. Run a marathon under 4 hours" bind:value={titleText} />
    </label>

    <div class="grid">
      {#if !editing}
        <label class="fld">
          <span>Where you are now</span>
          <input class="field num" type="text" inputmode="decimal" autocomplete="off" placeholder="0" bind:value={nowText} />
        </label>
      {/if}
      <label class="fld">
        <span>Target</span>
        <input class="field num" type="text" inputmode="decimal" autocomplete="off" placeholder="10,000" bind:value={targetText} />
      </label>
    </div>

    {#if !editing}
      <button class="quiet" type="button" aria-expanded={startOpen} onclick={() => (startOpen = !startOpen)}>Started earlier?</button>
    {/if}
    {#if startOpen}
      <div class="grid">
        <label class="fld">
          <span>Started on</span>
          <input class="field" type="date" max={startMax} bind:value={startDate} aria-invalid={startError !== undefined} />
        </label>
        <label class="fld">
          <span>Value then</span>
          <input class="field num" type="text" inputmode="decimal" autocomplete="off" placeholder="0" bind:value={startText} />
        </label>
      </div>
      {#if startError}<p class="error" role="alert">{startError}</p>{/if}
    {/if}

    <div class="fld" role="group" aria-labelledby="goal-unit">
      <span id="goal-unit">Measured in</span>
      <div class="chips">
        {#each UNITS as u (u.label)}
          <button class="chip" type="button" aria-pressed={unit === u.unit && prefix === u.prefix} onclick={() => setUnit(u)}>{u.label}</button>
        {/each}
      </div>
      <div class="unit-row">
        <input class="field" type="text" maxlength="24" autocomplete="off" aria-label="Unit" placeholder="or type your own" bind:value={unit} />
        <button class="chip" type="button" aria-pressed={prefix === "$"} onclick={() => (prefix = prefix === "$" ? "" : "$")}>$</button>
      </div>
    </div>

    <div class="grid">
      <label class="fld">
        <span>By (optional)</span>
        <input class="field" type="date" bind:value={deadline} aria-invalid={deadlineError !== undefined} />
      </label>
      <div class="fld" role="group" aria-labelledby="goal-colour">
        <span id="goal-colour">Colour</span>
        <div class="swatches">
          {#each HUES as h (h)}
            <button class="swatch" type="button" aria-label={h} aria-pressed={color === h} onclick={() => (color = h)} style:background={`var(--pop-${h}-ink)`}></button>
          {/each}
        </div>
      </div>
    </div>
    {#if deadlineError}<p class="error" role="alert">{deadlineError}</p>{/if}

    <div class="fld" role="group" aria-labelledby="goal-ms">
      <span id="goal-ms">Milestones on the way <span class="soft">— suggested, remove any</span></span>
      {#if range}
        <div class="preview" data-preview aria-hidden="true">
          {#each milestones as m (m)}<i data-at={m} style:left={`${at(m)}%`}></i>{/each}
          <i class="end" style:left="100%"></i>
        </div>
        <div class="chips">
          {#each milestones as m (m)}
            <span class="mchip num" data-milestone={m}>
              {compact(m)}
              <button type="button" aria-label={`Remove ${compact(m)}`} onclick={() => removeMilestone(m)}>×</button>
            </span>
          {:else}
            <span class="soft">No milestones — just the finish</span>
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
            bind:value={msText}
            onkeydown={(e) => {
              if (e.key !== "Enter" || e.isComposing) return;
              e.preventDefault();
              add();
            }}
          />
          <Button disabled={addable === undefined} onclick={add}>+ Add</Button>
        </div>
        {#if dropped > 0}<p class="note" role="status">{droppedNote(dropped)}</p>{/if}
      {:else}
        <span class="soft">Enter where you are now and the target</span>
      {/if}
    </div>

    <div class="actions">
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
    font-weight: 600;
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
  .field[aria-invalid="true"] {
    border-color: var(--pop-red-border);
  }
  .num {
    font-variant-numeric: tabular-nums;
  }
  .quiet {
    align-self: flex-start;
    padding: 0;
    border: 0;
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    font-size: 13px;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: var(--cursor-hand);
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
    gap: var(--space-2);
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
  .unit-row,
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
    justify-content: flex-end;
    gap: var(--space-2);
  }
</style>
