<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { t as tr } from "../../core/i18n";
  import { site } from "../../core/site";
  import type { Commands } from "../../commands";
  import { TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
  import { deviceZone, epochDayOfIso } from "../../core/time";
  import { isLifeArea } from "../../life/pages";
  import { countSteps, isBySteps, liveGoal } from "../../model/goal";
  import { readRows } from "../../model/goal-edit";
  import { crossed, formatCompact, formatFull, goalNumbers, progress } from "../../model/goal-math";
  import { hueOf } from "../../model/list";
  import { pinnedGoalIds, preferences } from "../../model/settings";
  import { completedMs } from "../../model/tasks";
  import type { DragItem } from "../../model/drop";
  import type { Search } from "../../search";
  import type { SyncEngine } from "../../sync";
  import { Icon } from "../../ui";
  import { themeMascotIconUrl } from "../../ui/themes/catalog";
  import { CommandMenu, type DropZones } from "../../widgets";
  import { areaName } from "./areas";
  import Celebration from "./Celebration.svelte";
  import GoalIcon from "./GoalIcon.svelte";
  import { prepareJoy, type Joy } from "./joy";
  import History from "./History.svelte";
  import LogPopover from "./LogPopover.svelte";
  import Numbers from "./Numbers.svelte";
  import { dayMonth, fullDate, logHint, numberCards, percentLabel, recentMomentum, signed, statusText } from "./page";
  import { roadStops } from "./road";
  import Road from "./Road.svelte";
  import Steps from "./Steps.svelte";

  // A goal's page (goals spec §6.2-§6.5, ADR 0100), mounted by `GoalHost` while its goal is live, in two places: among the life
  // pages (`/app/goals/<id>`, in their dress: `.pp`), and in the calendar's area beside the sidebar, where tasks are dragged
  // into the steps (`beside`: its cards are the app's own). On top the name, the life area, the deadline and the reason. By a
  // number: the value, the road, the steps and the history; by its steps: the ring and the whole list. Logging (the
  // popover, `goal.log`) moves the road's marker from the old value to the new one (~1.1 s, ease-out; none under reduced
  // motion) while the page's numbers already show the committed store; passing a milestone or the target then celebrates
  // the furthest one passed. The settings come from `preferences(engine, userId)`: the mascot (the theme's icon, or a dot),
  // the celebrations, the completion sound (`fanfare`, the shell's). A stone and a step's row light together on hover.
  let {
    engine,
    commands,
    search,
    zones,
    goalId,
    beside = true,
    today,
    userId,
    theme = "light",
    fanfare,
    fanfareSoon,
    onlog,
  }: {
    engine: SyncEngine;
    commands: Commands;
    /** The app's task search, for the steps' field. */
    search?: Search;
    /** The app's drop zones, for the steps' drags. */
    zones?: DropZones<DragItem>;
    goalId: string;
    /** In the calendar's area, beside the sidebar; else among the life pages. */
    beside?: boolean;
    /** The device's today, `YYYY-MM-DD` (the page's numbers are as of it). */
    today: string;
    /** The signed-in user, whose settings the page follows. */
    userId?: string;
    /** The theme on screen (its icon is the road's mascot). */
    theme?: string;
    /** Plays the milestone fanfare in the completion sound's voice (the shell's sound chunk). */
    fanfare?: () => void;
    /** Makes it ready (the audio device opens), while the number is typed. */
    fanfareSoon?: () => void;
    /** Called once at mount with the page's Log progress opener: `ui.logProgress` reaches the page through it. */
    onlog: (open: () => void) => void;
  } = $props();

  const TRAVEL_MS = 1100;
  const AFTER_TRAVEL_MS = 250;
  const locale = typeof navigator === "undefined" ? "en" : navigator.language;
  const zone = deviceZone();

  const goal = $derived(liveGoal(engine, goalId));
  const rows = $derived(readRows(engine.checkinsOf(goalId)));
  const numbers = $derived(goal === undefined ? undefined : goalNumbers(goal, rows, today));
  const prefs = $derived(preferences(engine, userId));
  const mascot = $derived(prefs.mascot && !site.mark ? themeMascotIconUrl(theme, prefs.appIcon) : undefined);
  const todayDay = $derived(epochDayOfIso(today) ?? 0);
  const isPinned = $derived(userId !== undefined && pinnedGoalIds(engine.settingsOf(userId)).includes(goalId));
  let hoveredTaskId = $state<string | undefined>(undefined);
  let historyOpen = $state(false);
  const recent = $derived(rows.map((row, i) => ({ row, delta: row.value - (rows[i - 1]?.value ?? goal?.startValue ?? 0) })).slice(-4).reverse());

  // The road's stones: every done step of the goal, oldest first (by completion).
  const doneSteps = $derived(
    engine
      .stepsOf(goalId)
      .filter((t) => t.status === TaskStatus.DONE)
      .sort((a, b) => (completedMs(a) === completedMs(b) ? 0 : completedMs(a) - completedMs(b)) || (a.id < b.id ? -1 : 1)),
  );
  const bySteps = $derived(goal !== undefined && isBySteps(goal));
  const counted = $derived(countSteps(engine, goalId));
  const share = $derived(counted.all === 0 ? 0 : counted.done / counted.all);
  const RING = 2 * Math.PI * 24;

  // A travel along the road after a log: the value it shows now and where it started; undefined at rest.
  let travel = $state<{ from: number; value: number }>();
  const shown = $derived(travel?.value ?? numbers?.current ?? 0);
  const camps = $derived(goal === undefined ? [] : roadStops(goal, shown));
  const nextCampIdx = $derived(camps.findIndex((s) => !s.passed));
  const momentum = $derived(goal === undefined ? undefined : recentMomentum(goal, rows, today, locale));

  let celebration = $state<{ heading: string; value: string; detail: string; motion: boolean }>();
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  });

  // The 3D mascot of the celebration: made ready while the number is typed, gone with the card (or with the page).
  let joy = $state.raw<Joy>();
  let endJoy: (() => void) | undefined;
  function readyJoy() {
    if (endJoy || site.mark || !prefs.mascot || !prefs.celebrations || reducedMotion()) return;
    endJoy = prepareJoy(theme, prefs.mascotLighting, (j) => (joy = j));
  }
  function dropJoy() {
    endJoy?.();
    endJoy = undefined;
    joy = undefined;
  }
  onDestroy(dropJoy);

  let logOpen = $state(false);
  // After the popover's own frames: each of the two can hold one.
  const SOON_MS = 350;
  $effect(() => {
    if (!logOpen) return;
    const soon = setTimeout(() => {
      if (prefs.completionSound !== "off") fanfareSoon?.();
      readyJoy();
    }, SOON_MS);
    return () => clearTimeout(soon);
  });
  let logButton = $state<HTMLButtonElement>();
  let moreAnchor = $state<HTMLButtonElement>();
  let moreOpen = $state(false);
  untrack(() => onlog(() => (logOpen = true)));

  const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  // The popover closes once the log ran (also after the step's lazy chunk lands): a refused one (the paywall) keeps it
  // open with the typed value.
  function save(value: number) {
    // A log during a travel starts from where the marker is, not from the store's value.
    const from = travel?.value ?? numbers?.current;
    if (from === undefined) return;
    const logged = () => {
      logOpen = false;
      arrive(from, numbers?.current ?? value);
    };
    const ran = commands.run("goal.log", { goalId, value });
    if (ran === "ran") logged();
    else if (ran instanceof Promise) void ran.then((o) => o.ok && logged());
  }

  /** The marker's travel from `from` to `to`, then the celebration of the furthest stop passed, if any. */
  function arrive(from: number, to: number) {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    travel = undefined;
    // A new log closes a card still open from the last one (a lower value must not leave "Milestone reached" up).
    celebration = undefined;
    const g = goal;
    if (g === undefined) return;
    const stop = crossed(g, from, to).at(-1);
    if (stop === undefined) dropJoy();
    const still = reducedMotion();
    if (still || from === to) {
      if (stop !== undefined) celebrate(stop, !still);
      return;
    }
    // The marker stays at `from` until the first frame (no frame shows the store's value before the travel).
    travel = { from, value: from };
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / TRAVEL_MS);
      if (t < 1) {
        travel = { from, value: from + (to - from) * (1 - (1 - t) ** 3) };
        frame = requestAnimationFrame(step);
        return;
      }
      travel = undefined;
      if (stop !== undefined) timer = setTimeout(() => celebrate(stop, true), AFTER_TRAVEL_MS);
    };
    frame = requestAnimationFrame(step);
  }

  function celebrate(stop: number, motion: boolean) {
    const g = goal;
    if (g === undefined) return;
    const reached = stop === g.targetValue;
    celebration = {
      heading: reached ? tr("Goal reached") : tr("Milestone reached"),
      value: formatFull(stop, g.prefix, locale),
      detail: reached ? g.title : `${tr("{value} to go", { value: formatFull(Math.abs(g.targetValue - stop), g.prefix, locale) })} · ${tr("{percent} of the way", { percent: percentLabel(progress(g, stop)) })}`,
      motion: motion && prefs.celebrations,
    };
    if (prefs.completionSound !== "off") fanfare?.();
  }

  const since = $derived(rows.at(-1)?.date ?? goal?.startDate ?? today);
  const status = $derived(numbers === undefined ? undefined : statusText(numbers));
  const hue = $derived(hueOf(goal?.color ?? ""));
  const cards = $derived(goal && numbers ? numberCards(goal, numbers, locale) : []);
</script>

{#if goal && numbers}
  <section
    class="goal-page"
    class:beside
    aria-labelledby="goal-page-title"
    style:--goal-ink="var(--pop-{hue}-ink)"
    style:--goal-surface="var(--pop-{hue}-surface)"
  >
    <div class="goal-col">
      <button type="button" class="goal-back" onclick={() => commands.run("goal.close")}>{`← ${beside ? tr("Calendar") : tr("Goals")}`}</button>

      <header class="goal-head">
        <span class="goal-sign" aria-hidden="true"><GoalIcon area={goal.area} size={24} /></span>
        <div class="goal-who">
          {#if isLifeArea(goal.area) || goal.deadline}
            <p class="goal-meta">
              {#if isLifeArea(goal.area)}<em>{areaName(goal.area)}</em>{/if}
              {#if isLifeArea(goal.area) && goal.deadline}<span aria-hidden="true">·</span>{/if}
              {#if goal.deadline}<span>{tr("by {date}", { date: fullDate(goal.deadline) })}</span>{/if}
            </p>
          {/if}
          <h1 id="goal-page-title" class="goal-name">{goal.title}</h1>
          {#if goal.why}<p class="goal-why">{tr("“{text}”", { text: goal.why })}</p>{/if}
        </div>
        <div class="goal-does">
          {#if bySteps}
            <span class="goal-ring" role="img" aria-label={percentLabel(share)} data-percent>
              <svg width="54" height="54" viewBox="0 0 54 54" aria-hidden="true">
                <circle cx="27" cy="27" r="24" />
                {#if share > 0}<circle class="goal-arc" cx="27" cy="27" r="24" stroke-dasharray="{RING * share} {RING}" transform="rotate(-90 27 27)" />{/if}
              </svg>
              <i>{percentLabel(share)}</i>
            </span>
          {:else}
            <button type="button" class="goal-log" bind:this={logButton} aria-keyshortcuts="L" onclick={() => (logOpen = !logOpen)}>
              <span aria-hidden="true">+</span> {tr("Log progress")}
            </button>
          {/if}
          <button type="button" class="goal-dots" aria-label={tr("Goal actions")} aria-haspopup="menu" bind:this={moreAnchor} onclick={() => (moreOpen = !moreOpen)}>
            <Icon name="more-horizontal" size={16} />
          </button>
        </div>
      </header>

      {#if !bySteps}
        <section class="card">
          <div class="goal-figure">
            <span class="goal-now" data-current>{formatFull(shown, goal.prefix, locale)}</span>
            <span class="goal-of">{tr("of {target}", { target: `${formatFull(goal.targetValue, goal.prefix, locale)}${goal.unit ? ` ${goal.unit}` : ""}` })}</span>
            <span class="goal-pct" data-percent>{percentLabel(progress(goal, shown))}</span>
          </div>
          <div class="stage">
            <Road
              {goal}
              value={shown}
              from={travel?.from}
              plan={numbers.plan}
              {mascot}
              {locale}
              {doneSteps}
              checkins={rows}
              {zone}
              highlightedId={hoveredTaskId}
              onhover={(id) => (hoveredTaskId = id)}
              onopen={(id) => commands.run("task.open", { id, mode: "full" })}
            />
          </div>
          <p class="goal-next" data-next>
            {#if numbers.reached}
              <span>{tr("Summit reached")}</span>
            {:else if nextCampIdx >= 0}
              {@const c = camps[nextCampIdx]!}
              <span>
                <strong>{formatCompact(Math.abs(c.value - shown), goal.prefix, locale)}</strong>
                {c.finish ? tr("to the summit") : tr("to the {value} camp", { value: formatCompact(c.value, goal.prefix, locale) })}
              </span>
            {/if}
            {#if status && !numbers.reached}<span role="status" aria-label={tr("Status")}>{status}</span>{/if}
            {#if momentum}<span class="goal-momentum">{momentum}</span>{/if}
          </p>
        </section>
      {/if}

      <div class="goal-pair" class:alone={bySteps}>
        <div class="card tinted">
          <Steps
            {engine}
            {commands}
            {search}
            {zones}
            {goalId}
            today={todayDay}
            {zone}
            everyDone={bySteps}
            count={counted.all === 0 ? undefined : tr("{n} of {all}", { n: counted.done, all: counted.all })}
            highlightedId={hoveredTaskId}
            onhover={(id) => (hoveredTaskId = id)}
          />
        </div>
        {#if !bySteps}
          <div class="card">
            <button type="button" class="history-toggle" aria-expanded={historyOpen} onclick={() => (historyOpen = !historyOpen)}>
              <span class="history-name">{tr("History")}</span>
              <span class="history-chev" aria-hidden="true"><Icon name={historyOpen ? "chevron-up" : "chevron-down"} size={13} /></span>
            </button>
            {#if historyOpen}
              <div class="goal-full"><Numbers {cards} /><History {goal} {rows} {numbers} {today} {locale} {commands} /></div>
            {:else}
              {#each recent as { row, delta } (row.id)}
                <p class="goal-logged"><span>{dayMonth(row.date)}</span><b>{formatFull(row.value, goal.prefix, locale)}</b><small>{signed(delta, goal.prefix, locale)}</small></p>
              {:else}
                <p class="goal-logged quiet">{tr("Nothing logged yet")}</p>
              {/each}
            {/if}
          </div>
        {/if}
      </div>
    </div>

    {#if moreOpen && moreAnchor}
      <!-- The goal's menu: the sidebar row's commands (`CommandMenu`: titles and keys from the registry). -->
      <CommandMenu
        {commands}
        anchor={moreAnchor}
        entries={[
          { id: "goal.editDialog", args: { id: goal.id } },
          isPinned ? { id: "goal.unpin", args: { id: goal.id }, label: tr("Unpin from top bar") } : { id: "goal.pin", args: { id: goal.id }, label: tr("Pin to top bar") },
          { divider: true },
          { id: "goal.delete", args: { id: goal.id } },
        ]}
        onclose={() => (moreOpen = false)}
      />
    {/if}

    {#if logOpen}
      <LogPopover
        anchor={logButton ?? null}
        name={tr("Log progress")}
        label={tr("{title} — now", { title: goal.title })}
        initial={numbers.current}
        prefix={goal.prefix}
        unit={goal.unit}
        {locale}
        hint={(v) => logHint(goal, numbers.current, since, v, locale)}
        onsave={save}
        onclose={() => {
          logOpen = false;
          dropJoy();
        }}
      />
    {/if}

    {#if celebration}
      <Celebration
        {...celebration}
        {mascot}
        joy={celebration.motion ? joy : undefined}
        onclose={() => {
          celebration = undefined;
          dropJoy();
        }}
      />
    {/if}
  </section>
{/if}

<style>
  /* Every class says whose it is: the life pages and Tailwind have a .back, a .now and a .ring of their own. */
  /* Among the life pages their own sheets dress the cards (`.pp .card`, the theme's `look`); beside the sidebar the app's
     tokens do. --accent means something else there, so the rows' hover is said here for both. */
  .goal-page {
    --accent: color-mix(in oklch, var(--foreground) 7%, transparent);
    --accent-foreground: var(--foreground);
    --heading: var(--serif, inherit);
    color: var(--foreground);
  }
  .beside {
    flex: 1;
    min-width: 0;
    overflow: auto;
    scrollbar-width: none;
    box-sizing: border-box;
    padding: 0.875rem 1.75rem 6rem;
    background: var(--background);
  }
  .beside::-webkit-scrollbar {
    display: none;
  }
  .beside .goal-col {
    max-width: 62rem;
    margin-inline: auto;
  }
  .beside .card {
    min-width: 0;
    padding: 1.125rem 1.25rem;
    border: 1px solid color-mix(in oklch, var(--border) 60%, transparent);
    border-radius: min(var(--radius-card), 1.25rem);
    background: var(--card);
  }
  p,
  h1 {
    margin: 0;
  }
  .goal-back {
    margin: 0 0 0.875rem -0.25rem;
    padding: 0.25rem 0.5rem;
    border: 0;
    border-radius: var(--radius-control);
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-13);
    cursor: var(--cursor-hand);
  }

  .goal-head {
    display: flex;
    align-items: center;
    gap: 1.125rem;
    margin: 0 0.25rem 1.375rem;
  }
  .goal-sign {
    display: grid;
    flex: none;
    place-items: center;
    width: 3.375rem;
    height: 3.375rem;
    border-radius: 1rem;
    background: color-mix(in srgb, var(--goal-ink) 16%, transparent);
    color: var(--goal-ink);
  }
  .goal-who {
    flex: 1;
    min-width: 0;
  }
  .goal-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 0 0.4375rem;
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
  .goal-meta em {
    color: color-mix(in srgb, var(--goal-ink), var(--foreground) 20%);
    font-style: normal;
  }
  .goal-name {
    margin: 0.125rem 0;
    overflow-wrap: anywhere;
    font-family: var(--heading);
    font-size: 2.125rem;
    font-weight: 400;
    line-height: 1.15;
  }
  .beside .goal-name {
    font-size: 1.625rem;
    font-weight: 600;
    letter-spacing: -0.02em;
  }
  .goal-why {
    overflow-wrap: anywhere;
    color: var(--muted-foreground);
    font-size: var(--text-14);
    font-style: italic;
  }
  .goal-does {
    display: flex;
    flex: none;
    align-items: center;
    gap: 0.5rem;
  }
  .goal-log {
    height: 2.25rem;
    padding: 0 1rem;
    border: 0;
    border-radius: var(--radius-control);
    background: var(--primary);
    color: var(--primary-foreground);
    font: inherit;
    font-size: var(--text-14);
    font-weight: 500;
    white-space: nowrap;
    cursor: var(--cursor-hand);
  }
  .goal-dots {
    display: grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    border: 0;
    border-radius: var(--radius-control);
    background: none;
    color: var(--muted-foreground);
    cursor: var(--cursor-hand);
  }
  @media (hover: hover) and (pointer: fine) {
    .goal-back:hover,
    .goal-dots:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  .goal-ring {
    position: relative;
    display: grid;
    place-items: center;
  }
  .goal-ring circle {
    fill: none;
    stroke: color-mix(in oklab, var(--goal-ink) 24%, transparent);
    stroke-width: 5;
  }
  .goal-ring .goal-arc {
    stroke: var(--goal-ink);
    stroke-linecap: round;
  }
  .goal-ring i {
    position: absolute;
    font-size: var(--text-13);
    font-style: normal;
    font-variant-numeric: tabular-nums;
  }

  .goal-figure {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.125rem 0.75rem;
    font-variant-numeric: tabular-nums;
  }
  .goal-now {
    font-family: var(--heading);
    font-size: 3.5rem;
    line-height: 1;
  }
  .beside .goal-now {
    font-weight: 600;
    letter-spacing: -0.04em;
  }
  .goal-of {
    color: var(--muted-foreground);
    font-size: 1rem;
  }
  .goal-pct {
    margin-left: auto;
    color: var(--muted-foreground);
    font-size: var(--text-14);
  }
  .stage {
    margin-top: 2.25rem;
  }
  .goal-next {
    display: flex;
    flex-wrap: wrap;
    gap: 0 1rem;
    min-height: 1.25rem;
    margin-top: 0.5rem;
    color: var(--muted-foreground);
    font-size: var(--text-13);
    font-variant-numeric: tabular-nums;
  }
  .goal-next strong {
    color: var(--foreground);
    font-weight: 600;
  }
  .goal-momentum {
    margin-left: auto;
    color: var(--goal-ink);
  }

  .goal-pair {
    display: grid;
    grid-template-columns: minmax(0, 7fr) minmax(0, 5fr);
    align-items: start;
    gap: 0.9375rem;
    margin-top: 0.9375rem;
  }
  .goal-pair.alone {
    grid-template-columns: minmax(0, 1fr);
    margin-top: 0;
  }
  .card.tinted {
    background: radial-gradient(300px 220px at 100% 0, color-mix(in srgb, var(--goal-ink), transparent 90%), transparent), var(--card);
  }
  .history-toggle {
    display: flex;
    align-items: center;
    width: 100%;
    margin-bottom: 0.5rem;
    padding: 0;
    border: 0;
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-14);
    text-align: left;
    cursor: var(--cursor-hand);
  }
  .history-name {
    color: var(--foreground);
    font-weight: 600;
  }
  .history-chev {
    display: inline-flex;
    margin-left: auto;
  }
  .goal-full {
    display: grid;
    gap: 1.5rem;
    margin-top: 1rem;
  }
  .goal-logged {
    display: flex;
    align-items: baseline;
    gap: 0.375rem;
    padding: 0.4375rem 0;
    font-size: var(--text-14);
    font-variant-numeric: tabular-nums;
  }
  .goal-logged.quiet {
    color: var(--muted-foreground);
  }
  .goal-logged b {
    margin-left: auto;
    font-weight: 600;
  }
  .goal-logged small {
    min-width: 2.5rem;
    color: var(--muted-foreground);
    font-size: var(--text-13);
    text-align: right;
  }
  @media (max-width: 767px) {
    .beside {
      padding-inline: 1rem;
    }
    .goal-head {
      flex-wrap: wrap;
      gap: 0.75rem;
      margin-inline: 0;
    }
    .goal-sign {
      width: 2.75rem;
      height: 2.75rem;
    }
    .goal-name,
    .beside .goal-name {
      font-size: 1.5rem;
    }
    .goal-head {
      align-items: flex-start;
    }
    .goal-who {
      flex-basis: 60%;
    }
    .goal-does:has(.goal-log) {
      order: 1;
      width: 100%;
    }
    .goal-does .goal-log {
      flex: 1;
    }
    .goal-now {
      font-size: 2.75rem;
    }
    .goal-pair {
      grid-template-columns: minmax(0, 1fr);
    }
    .goal-back,
    .goal-log,
    .history-toggle {
      min-height: 2.75rem;
    }
  }
</style>
