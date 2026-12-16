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
  import { Button, Dialog, Icon, IconButton, Popover } from "../../ui";
  import { GoalRing } from "../../widgets";
  import { addMilestone, addMonths, droppedNote, fitMilestones, splitUnit } from "./dialog";
  import { editableValue, parseValue } from "./page";

  // Feather icons kept in the lazy `goals` chunk so they never bloat the shell's icon table.
  const HASH = '<line x1="4" y1="9" x2="20" y2="9"></line><line x1="4" y1="15" x2="20" y2="15"></line><line x1="10" y1="3" x2="8" y2="21"></line><line x1="16" y1="3" x2="14" y2="21"></line>';
  const FLAG = '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"></path><line x1="4" y1="22" x2="4" y2="15"></line>';
  const CLOCK = '<circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline>';

  // The create / edit dialog (goals spec §6.4), the `goals` chunk's: `app`'s shell mounts it for `ui.goalDialog` (the
  // sidebar's `+`, `⌘K` "New goal…", "Edit goal…") without the page being open. Create runs `goal.create` (one undo
  // step) with an id made here, then pins that goal when none is pinned and opens it (after the step's lazy chunk when
  // the run waits for it); a refused run keeps the dialog open. Edit runs `goal.edit` with only the fields that changed.
  // Minimal Linear-style layout with zero height jumping: headerless hero, core equation row (`Now → Target` on create,
  // `Started on · Value then · Target` on edit), a property pill bar where each pill opens a floating `ui/Popover`
  // (Unit, Deadline, Milestones, Started earlier?), and a docked footer pairing 14 px colour dots with Cancel / Submit.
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

  const uid = $props.id();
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

  type Panel = "unit" | "deadline" | "milestones" | "start";
  let panel = $state<Panel | null>(null);
  const pillEls: Partial<Record<Panel, HTMLButtonElement>> = $state({});

  let titleText = $state(goal?.title ?? "");
  let nowText = $state("");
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

  // Only treat Create as "started earlier" once the user actually enters a start date or value, so peeking at the popover never blocks submit.
  const startSet = $derived(!editing && (startDate !== today || startText.trim() !== ""));
  const startActive = $derived(editing || startSet);

  const num = (t: string) => parseValue(t, prefix, locale);
  const nowValue = $derived(num(nowText));
  const targetValue = $derived(num(targetText));
  // A growing goal counts from zero unless "Started earlier?" says otherwise (owner 2026-12-14: "500 of 1,000" is half
  // way, not a new start); its "now" becomes the first check-in. A goal that goes down starts where the user is now.
  const fromZero = $derived(!editing && !startActive && nowValue !== undefined && targetValue !== undefined && nowValue > 0 && roundValue(targetValue) > roundValue(nowValue));
  const startValue = $derived(startActive ? num(startText) : fromZero ? 0 : nowValue);
  const startDay = $derived(startActive ? startDate : today);
  const range = $derived(
    startValue !== undefined && targetValue !== undefined && roundValue(startValue) !== roundValue(targetValue) ? { start: startValue, target: targetValue } : undefined,
  );

  // The latest start: today, or a goal's own start when another zone made it "tomorrow" (the server allows today + 1),
  // so its Edit is never blocked by the date it already has; and never after the earliest check-in.
  const latestStart = goal !== undefined && goal.startDate > today ? goal.startDate : today;
  const earliest = $derived(goal === undefined ? undefined : engine.checkinsOf(goal.id).map((c) => c.date).sort()[0]);
  const startMax = $derived(earliest !== undefined && earliest < latestStart ? earliest : latestStart);
  const startError = $derived(
    !startActive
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

  const panelAnchor = $derived(panel ? (pillEls[panel] ?? null) : null);
  const LABELS: Record<Panel, string> = { unit: "Unit", deadline: "Deadline", milestones: "Milestones", start: "Started earlier" };

  function togglePanel(next: Panel) {
    panel = panel === next ? null : next;
  }

  function closePanel() {
    panel = null;
  }

  // Esc while a pill popover is open closes only that popover, before bubbling to Dialog's own Esc handler.
  function onRootKeydown(e: KeyboardEvent) {
    if (panel === null || e.key !== "Escape" || e.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    panel = null;
  }

  function pickUnit(u: (typeof UNITS)[number]) {
    if (unit === u.unit && prefix === u.prefix) {
      unit = "";
      prefix = "";
    } else {
      unit = u.unit;
      prefix = u.prefix;
    }
    panel = null;
  }

  function pickDeadline(iso: string) {
    deadline = deadline === iso ? "" : iso;
    panel = null;
  }

  function resetStart() {
    startDate = today;
    startText = "";
    panel = null;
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
    const ran = commands.run("goal.create", { id, fields, ...(startActive || fromZero ? { firstCheckin: { date: today, value: nowValue } } : {}) });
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
  const unitDisplay = $derived(unitText().trim());
</script>

{#snippet amount(value: string, set: (v: string) => void, placeholder: string)}
  <span class="field affix">
    {#if prefix}<span class="soft" aria-hidden="true">{prefix}</span>{/if}
    <input class="num" type="text" inputmode="decimal" autocomplete="off" {placeholder} {value} {...numeric(set)} />
    {#if unit.trim()}<span class="soft unit" aria-hidden="true">{unit.trim()}</span>{/if}
  </span>
{/snippet}

{#snippet startFields(compact: boolean)}
  <label class="fld">
    <span>Started on</span>
    <input class="field" class:compact type="date" max={startMax} bind:value={startDate} aria-invalid={startError !== undefined} />
  </label>
  <label class="fld">
    <span>Value then</span>
    <input class="field num" class:compact type="text" inputmode="decimal" autocomplete="off" placeholder="0" value={startText} {...numeric((v) => (startText = v))} />
  </label>
{/snippet}

{#snippet pill(key: Panel, text: string, set: boolean, icon: { name: "calendar" } | { paths: string })}
  <button
    bind:this={pillEls[key]}
    class="pill"
    class:set
    type="button"
    aria-haspopup="dialog"
    aria-expanded={panel === key}
    onclick={() => togglePanel(key)}
  >
    <span class="pill-ico" aria-hidden="true">{#if "name" in icon}<Icon name={icon.name} size={13} />{:else}<Icon paths={icon.paths} size={13} />{/if}</span>
    <span>{text}</span>
    <span class="pill-chev" aria-hidden="true"><Icon name="chevron-down" size={11} /></span>
  </button>
{/snippet}

<Dialog labelledby="{uid}-title" size="md" padding="none" {onclose}>
  <div onkeydowncapture={onRootKeydown}>
  <form
    class="form"
    style:--goal-ink="var(--pop-{color}-ink)"
    onsubmit={(e) => {
      e.preventDefault();
      submit();
    }}
  >
    <span id="{uid}-title" class="sr-only">{editing ? "Edit goal" : "New goal"}</span>

    <div class="hero">
      <GoalRing progress={heroProgress} {color} size={32} />
      <div class="hero-text">
        <!-- svelte-ignore a11y_autofocus -->
        <input class="title" type="text" maxlength="200" autocomplete="off" aria-label="What do you want to reach?" placeholder="What do you want to reach?" autofocus={!editing} bind:value={titleText} />
        <span class="summary num" class:soft={summary === undefined}>{summary ?? (missing && !editing ? missing : "Where you are → where you want to be")}</span>
      </div>
      <span class="close"><IconButton label="Close" onclick={onclose}><Icon name="x" size={15} /></IconButton></span>
    </div>

    <div class="body">
      {#if editing}
        <div class="equation edit">
          {@render startFields(false)}
          <label class="fld">
            <span>Target</span>
            {@render amount(targetText, (v) => (targetText = v), "10,000")}
          </label>
        </div>
      {:else}
        <div class="equation">
          <label class="fld">
            <span>Where you are now</span>
            {@render amount(nowText, (v) => (nowText = v), "0")}
          </label>
          <span class="arrow" aria-hidden="true">→</span>
          <label class="fld">
            <span>Target</span>
            {@render amount(targetText, (v) => (targetText = v), "10,000")}
          </label>
        </div>
      {/if}

      <div class="pills" role="group" aria-label="Goal options">
        {@render pill("unit", unitDisplay || "Unit", unitDisplay !== "", { paths: HASH })}
        {@render pill("deadline", deadline && deadlineError === undefined ? dateLabel(deadline) : "Deadline", deadline !== "", { name: "calendar" })}
        {@render pill("milestones", milestones.length > 0 ? `${milestones.length} ${milestones.length === 1 ? "milestone" : "milestones"}` : "Milestones", milestones.length > 0, { paths: FLAG })}
        {#if !editing}
          {@render pill("start", startSet && /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? `Since ${dateLabel(startDate)}` : "Started earlier?", startSet, { paths: CLOCK })}
        {/if}
      </div>

      {#if startError}<p class="error" role="alert">{startError}</p>{/if}
      {#if deadlineError}<p class="error" role="alert">{deadlineError}</p>{/if}
      {#if dropped > 0}<p class="note" role="status">{droppedNote(dropped)}</p>{/if}
    </div>

    <div class="foot">
      <div class="swatches" role="group" aria-label="Colour">
        {#each HUES as h (h)}
          <button class="swatch" type="button" aria-label={h} aria-pressed={color === h} onclick={() => (color = h)} style:background={`var(--pop-${h}-ink)`}></button>
        {/each}
      </div>
      <div class="actions">
        <Button variant="ghost" onclick={onclose}>Cancel</Button>
        <button class="submit-btn" type="submit" disabled={!canSubmit}>{editing ? "Save" : "Create goal"}</button>
      </div>
    </div>
  </form>

  {#if panel !== null && panelAnchor}
    <Popover anchor={panelAnchor} open label={LABELS[panel]} placement="bottom-start" onclose={closePanel} returnFocus={() => panelAnchor ?? null}>
      <div class="pop" class:pop-wide={panel === "milestones"} tabindex="-1">
        {#if panel === "unit"}
          <div class="menu">
            {#each UNITS as u (u.label)}
              {@const on = unit === u.unit && prefix === u.prefix}
              <button class="menu-row" class:on type="button" aria-pressed={on} onclick={() => pickUnit(u)}>
                <span>{u.label}</span>
                {#if on}<Icon name="check" size={13} />{/if}
              </button>
            {/each}
          </div>
          <div class="pop-sep">
            <input
              class="field compact"
              type="text"
              maxlength="26"
              autocomplete="off"
              aria-label="Unit"
              placeholder="Custom — “$ per hour”, “pages”"
              bind:value={unitText, setUnitText}
              onkeydown={(e) => {
                if (e.key !== "Enter" || e.isComposing) return;
                e.preventDefault();
                closePanel();
              }}
            />
          </div>
        {:else if panel === "deadline"}
          <div class="menu">
            {#each QUICK as q (q.months)}
              {@const d = addMonths(today, q.months)}
              {@const on = deadline === d}
              <button class="menu-row" class:on type="button" aria-pressed={on} onclick={() => pickDeadline(d)}>
                <span>{q.label}</span>
                <span class="menu-meta num">{dateLabel(d)}</span>
              </button>
            {/each}
          </div>
          <div class="pop-sep pop-row">
            <input class="field compact date" type="date" aria-label="Deadline" bind:value={deadline} aria-invalid={deadlineError !== undefined} />
            {#if deadline}
              <button class="clear" type="button" onclick={() => { deadline = ""; closePanel(); }}>Clear</button>
            {/if}
          </div>
        {:else if panel === "milestones"}
          <div class="pop-pad">
            {#if range}
              <div class="preview" data-preview aria-hidden="true">
                {#each milestones as m (m)}<i data-at={m} style:left={`${at(m)}%`}></i>{/each}
                <i class="end" style:left="100%"></i>
              </div>
            {/if}
            <div class="chips">
              {#each milestones as m (m)}
                <span class="mchip num" data-milestone={m}>
                  {compact(m)}
                  <button type="button" aria-label={`Remove ${compact(m)}`} onclick={() => removeMilestone(m)}>×</button>
                </span>
              {:else}
                <span class="soft small">{range ? "No milestones — just the finish" : "Enter where you are and a target first"}</span>
              {/each}
            </div>
            <div class="add">
              <input
                class="field compact num"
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
          </div>
        {:else if panel === "start"}
          <div class="pop-pad">
            {@render startFields(true)}
            {#if startSet}
              <button class="clear" type="button" onclick={resetStart}>Reset to today</button>
            {/if}
          </div>
        {/if}
      </div>
    </Popover>
  {/if}
  </div>
</Dialog>

<style>
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .form {
    display: flex;
    flex-direction: column;
  }
  .hero {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 1rem 1rem 0.875rem 1.25rem;
    border-bottom: 1px solid color-mix(in oklch, var(--border) 55%, transparent);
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
    font-size: 1.0625rem;
    font-weight: 600;
    letter-spacing: -0.02em;
    outline: none;
  }
  .title::placeholder {
    color: color-mix(in oklch, var(--muted-foreground) 72%, transparent);
    font-weight: 500;
  }
  .summary {
    overflow: hidden;
    color: var(--secondary-foreground);
    font-size: var(--text-12);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .summary.soft {
    color: color-mix(in oklch, var(--muted-foreground) 78%, transparent);
  }
  .close {
    display: inline-flex;
    flex: none;
    align-self: flex-start;
    margin: -0.25rem -0.25rem 0 0;
  }
  .close :global(.icon-btn:not(:hover)) {
    opacity: 0.65;
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 0.875rem;
    padding: 1rem 1.25rem;
  }
  .equation {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: end;
    gap: 0.625rem;
  }
  .equation.edit {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .arrow {
    display: flex;
    align-items: center;
    height: 2.25rem;
    color: color-mix(in oklch, var(--muted-foreground) 55%, transparent);
    font-size: var(--text-13);
    user-select: none;
  }
  .fld {
    display: flex;
    flex-direction: column;
    gap: 0.3125rem;
    min-width: 0;
    color: color-mix(in oklch, var(--muted-foreground) 85%, transparent);
    font-size: var(--text-11);
    font-weight: 500;
  }
  .soft {
    color: var(--muted-foreground);
    font-weight: 400;
  }
  .small {
    font-size: var(--text-12);
  }
  .field {
    box-sizing: border-box;
    width: 100%;
    height: 2.25rem;
    padding: 0 0.6875rem;
    border: 1px solid color-mix(in oklch, var(--border) 92%, transparent);
    border-radius: var(--radius-control);
    background: var(--background);
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-14);
    font-weight: 400;
    outline: none;
    transition: border-color 120ms var(--ease-out), box-shadow 120ms var(--ease-out);
  }
  .field.compact {
    height: 2rem;
    font-size: var(--text-13);
  }
  .field:focus-visible,
  .affix:focus-within {
    border-color: color-mix(in oklab, var(--goal-ink, var(--ring)) 55%, var(--border));
    box-shadow: 0 0 0 3px color-mix(in oklab, var(--goal-ink, var(--ring)) 14%, transparent);
  }
  .field:disabled {
    opacity: 0.45;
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
    max-width: 48%;
    overflow: hidden;
    font-size: var(--text-12);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* Linear-style property pill bar: each pill opens a floating popover so the modal never jumps. */
  .pills {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.375rem;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 0.3125rem;
    height: 1.75rem;
    padding: 0 0.5rem 0 0.5625rem;
    border: 1px solid color-mix(in oklch, var(--border) 68%, transparent);
    border-radius: var(--radius-control);
    background: color-mix(in oklch, var(--foreground) 3%, transparent);
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-12);
    font-weight: 500;
    cursor: var(--cursor-hand);
  }
  .pill-ico {
    display: inline-flex;
    color: color-mix(in oklch, var(--muted-foreground) 75%, transparent);
  }
  .pill-chev {
    display: inline-flex;
    color: color-mix(in oklch, var(--muted-foreground) 55%, transparent);
  }
  .pill.set {
    border-color: color-mix(in oklch, var(--foreground) 16%, transparent);
    color: var(--foreground);
  }
  .pill[aria-expanded="true"] {
    border-color: color-mix(in oklch, var(--foreground) 22%, transparent);
    background: var(--accent);
    color: var(--accent-foreground);
  }
  @media (hover: hover) and (pointer: fine) {
    .pill:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  /* Floating popovers for each property pill. */
  .pop {
    width: 15rem;
    outline: none;
  }
  .pop-wide {
    width: 18rem;
  }
  .menu {
    display: flex;
    flex-direction: column;
    padding: 0.25rem;
  }
  .menu-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    height: 2rem;
    padding: 0 0.5rem;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--popover-foreground);
    font: inherit;
    font-size: var(--text-13);
    text-align: left;
    cursor: var(--cursor-hand);
  }
  .menu-row.on {
    font-weight: 500;
  }
  .menu-meta {
    color: var(--muted-foreground);
    font-size: var(--text-11);
  }
  @media (hover: hover) and (pointer: fine) {
    .menu-row:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  .pop-sep {
    padding: 0.5rem;
    border-top: 1px solid color-mix(in oklch, var(--border) 55%, transparent);
  }
  .pop-row {
    display: flex;
    align-items: center;
    gap: 0.375rem;
  }
  .pop-row .date {
    flex: 1;
    min-width: 0;
  }
  .pop-pad {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
    padding: 0.75rem;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.375rem;
  }
  .clear {
    align-self: flex-start;
    padding: 0 0.375rem;
    border: 0;
    border-radius: var(--radius-control);
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-12);
    cursor: var(--cursor-hand);
  }
  @media (hover: hover) and (pointer: fine) {
    .clear:hover {
      color: var(--foreground);
    }
  }
  .preview {
    position: relative;
    height: 0.25rem;
    margin: 0.25rem 0;
    border-radius: var(--radius-control);
    background: color-mix(in oklch, var(--foreground) 12%, transparent);
  }
  .preview i {
    position: absolute;
    top: 50%;
    width: 0.5rem;
    height: 0.5rem;
    border: 1.5px solid var(--muted-foreground);
    border-radius: 50%;
    background: var(--popover);
    transform: translate(-50%, -50%);
  }
  .preview .end {
    border-color: var(--foreground);
  }
  .mchip {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    height: 1.625rem;
    padding: 0 0.3125rem 0 0.5625rem;
    border-radius: var(--radius-control);
    background: var(--muted);
    color: var(--foreground);
    font-size: var(--text-12);
    font-weight: 500;
  }
  .mchip button {
    padding: 0 0.25rem;
    border: 0;
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    cursor: var(--cursor-hand);
  }
  .add {
    display: flex;
    gap: var(--space-2);
  }
  .error,
  .note {
    margin: 0;
    font-size: var(--text-12);
  }
  .error {
    color: var(--pop-red-ink);
  }
  .note {
    color: var(--muted-foreground);
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: 0.75rem 1.25rem;
    border-top: 1px solid color-mix(in oklch, var(--border) 55%, transparent);
  }
  .swatches {
    display: flex;
    align-items: center;
    gap: 0.4375rem;
  }
  .swatch {
    width: 0.875rem;
    height: 0.875rem;
    padding: 0;
    border: 0;
    border-radius: 50%;
    cursor: var(--cursor-hand);
  }
  .swatch[aria-pressed="true"] {
    box-shadow:
      0 0 0 2px var(--card),
      0 0 0 3.5px var(--foreground);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin-left: auto;
  }
  .submit-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 2rem;
    padding: 0 0.875rem;
    border: 0;
    border-radius: var(--radius-control);
    background: var(--card);
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-13);
    font-weight: 500;
    cursor: var(--cursor-hand);
    box-shadow:
      inset 0 0 0 1px color-mix(in oklch, var(--border) 82%, transparent),
      var(--shadow-xs);
  }
  .submit-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }
  @media (hover: hover) and (pointer: fine) {
    .submit-btn:not(:disabled):hover {
      background: var(--accent);
      color: var(--accent-foreground);
      box-shadow:
        inset 0 0 0 1px color-mix(in oklch, var(--border) 95%, transparent),
        var(--shadow-sm);
    }
  }
  @media (max-width: 480px) {
    .equation.edit {
      grid-template-columns: 1fr;
    }
  }
</style>
