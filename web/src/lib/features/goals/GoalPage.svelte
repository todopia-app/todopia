<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { Commands } from "../../commands";
  import { TaskStatus, type Task } from "../../core/pb/todopia/sync/v1/entities_pb";
  import { deviceZone, epochDayOfIso } from "../../core/time";
  import { liveGoal } from "../../model/goal";
  import { readRows } from "../../model/goal-edit";
  import { crossed, formatCompact, formatFull, goalNumbers, progress } from "../../model/goal-math";
  import { hueOf } from "../../model/list";
  import { pinnedGoalIds, preferences } from "../../model/settings";
  import type { DragItem } from "../../model/drop";
  import type { Search } from "../../search";
  import type { SyncEngine } from "../../sync";
  import { Icon } from "../../ui";
  import { themeMascotIconUrl } from "../../ui/themes/catalog";
  import { CommandMenu, type DropZones } from "../../widgets";
  import Celebration from "./Celebration.svelte";
  import { prepareJoy, type Joy } from "./joy";
  import History from "./History.svelte";
  import LogPopover from "./LogPopover.svelte";
  import Numbers from "./Numbers.svelte";
  import { dayMonth, logHint, monthYear, numberCards, percentLabel, recentMomentum, signed, statusText } from "./page";
  import { roadStops } from "./road";
  import Road from "./Road.svelte";
  import Steps from "./Steps.svelte";

  // The goal page (goals spec §6.2-§6.5) in the calendar's area, mounted by `GoalHost` while its goal is live: one hero
  // card (a bar with the title, the status, the start, Edit and ⋯; the current value with its percent and Log
  // progress; the road, a climb up a ridge with the goal's steps as stones; the three numbers as a strip) above the
  // history and the steps. Logging (the popover, `goal.log`) moves the road's marker from the old value to the new one
  // (~1.1 s, ease-out; none under reduced motion) while the page's numbers already show the committed store; passing a
  // milestone or the target then celebrates the furthest one passed. The settings come from `preferences(engine,
  // userId)`: the mascot (the theme's icon, or a dot), the celebrations, the completion sound (`fanfare`, the shell's).
  // A stone and a step's row light together on hover (`hoveredTaskId`).
  let {
    engine,
    commands,
    search,
    zones,
    goalId,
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
  const mascot = $derived(prefs.mascot ? themeMascotIconUrl(theme, prefs.appIcon) : undefined);
  const todayDay = $derived(epochDayOfIso(today) ?? 0);
  const isPinned = $derived(userId !== undefined && pinnedGoalIds(engine.settingsOf(userId)).includes(goalId));
  let hoveredTaskId = $state<string | undefined>(undefined);
  let historyOpen = $state(false);
  const lastLog = $derived.by(() => {
    const last = rows.at(-1);
    if (goal === undefined || last === undefined) return undefined;
    const before = rows.at(-2)?.value ?? goal.startValue;
    return `${dayMonth(last.date)} · ${formatFull(last.value, goal.prefix, locale)} · ${signed(last.value - before, goal.prefix, locale)}`;
  });

  // The road's stones: every done step of the goal, oldest first (by completion).
  const doneSteps = $derived.by(() => {
    const done: Task[] = [];
    for (const t of engine.tasks.values()) {
      if (t.goalId === goalId && t.deletedAt === undefined && t.status === TaskStatus.DONE) done.push(t);
    }
    const at = (t: Task) => (t.completedAt === undefined ? Infinity : Number(t.completedAt.seconds));
    done.sort((a, b) => at(a) - at(b) || (a.id < b.id ? -1 : 1));
    return done;
  });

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
    if (endJoy || !prefs.mascot || !prefs.celebrations || reducedMotion()) return;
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
      heading: reached ? "Goal reached" : "Milestone reached",
      value: formatFull(stop, g.prefix, locale),
      detail: reached ? g.title : `${formatFull(Math.abs(g.targetValue - stop), g.prefix, locale)} to go · ${Math.round(progress(g, stop) * 100)}% of the way`,
      motion: motion && prefs.celebrations,
    };
    if (prefs.completionSound !== "off") fanfare?.();
  }

  const since = $derived(rows.at(-1)?.date ?? goal?.startDate ?? today);
  const status = $derived(numbers === undefined ? undefined : statusText(numbers));
  const tone = $derived(numbers === undefined ? "calm" : numbers.reached || numbers.status.kind === "ahead" || numbers.status.kind === "on-track" ? "good" : "calm");
  const hue = $derived(hueOf(goal?.color ?? ""));
  const cards = $derived(goal && numbers ? numberCards(goal, numbers, locale) : []);
</script>

{#if goal && numbers}
  <section
    class="goal-page"
    aria-labelledby="goal-page-title"
    style:--goal-ink="var(--pop-{hue}-ink)"
    style:--goal-surface="var(--pop-{hue}-surface)"
  >
    <div class="topbar col">
      <button type="button" class="back" aria-label="Back to calendar" onclick={() => commands.run("goal.close")}>← Calendar</button>
    </div>

    <div class="col">
      <!-- Only what moves a person (owner 2026-12-15): the goal, where they are, the mountain, how far the next camp is,
           what to do next. The pace, the plan's numbers and the full log stay one click away. -->
      <header class="hero">
        <div class="hero-id">
          <h1 id="goal-page-title" class="title">{goal.title}</h1>
          {#if status}<span class="status" data-tone={tone} role="status" aria-label="Status">{status}</span>{/if}
          <div class="hero-actions">
            <button type="button" class="log" bind:this={logButton} aria-keyshortcuts="L" onclick={() => (logOpen = !logOpen)}>
              <span class="log-plus" aria-hidden="true">+</span> Log progress <kbd aria-hidden="true">L</kbd>
            </button>
            <button type="button" class="ghost-btn" onclick={() => commands.run("goal.editDialog", { id: goal.id })}>Edit</button>
            <button
              type="button"
              class="icon-btn"
              aria-label="Goal actions"
              aria-haspopup="menu"
              bind:this={moreAnchor}
              onclick={() => (moreOpen = !moreOpen)}
            >
              <Icon name="more-horizontal" size={16} />
            </button>
          </div>
        </div>
        <div class="hero-bottom">
          <div class="hero-figure">
            <span class="now" data-current>{formatFull(shown, goal.prefix, locale)}</span>
            <span class="of">of {formatFull(goal.targetValue, goal.prefix, locale)}{goal.unit ? ` ${goal.unit}` : ""}</span>
            <span class="pct" data-percent>{percentLabel(progress(goal, shown))}</span>
          </div>
        </div>
      </header>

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

      <p class="next" data-next>
        {#if numbers.reached}
          <span class="reached">Summit reached</span>
        {:else if nextCampIdx >= 0}
          {@const c = camps[nextCampIdx]!}
          <strong>{formatCompact(Math.abs(c.value - shown), goal.prefix, locale)}</strong>
          {c.finish ? "to the summit" : `to the ${formatCompact(c.value, goal.prefix, locale)} camp`}
        {/if}
        <span class="meta">
          {#if momentum}<span class="momentum">{momentum}</span>{/if}
          <span>{doneSteps.length > 0 ? `${doneSteps.length} ${doneSteps.length === 1 ? "step" : "steps"} done · ` : ""}since {monthYear(goal.startDate)}</span>
        </span>
      </p>

      <Steps
        {engine}
        {commands}
        {search}
        {zones}
        {goalId}
        today={todayDay}
        {zone}
        highlightedId={hoveredTaskId}
        onhover={(id) => (hoveredTaskId = id)}
      />

      <div class="more-history">
        <button type="button" class="history-toggle" aria-expanded={historyOpen} onclick={() => (historyOpen = !historyOpen)}>
          <span class="history-name">History</span>
          {#if historyOpen}<span class="history-last">{rows.length === 1 ? "1 check-in" : `${rows.length} check-ins`}</span>{:else if lastLog}<span class="history-last">{lastLog}</span>{/if}
          <span class="history-chev" aria-hidden="true"><Icon name={historyOpen ? "chevron-up" : "chevron-down"} size={13} /></span>
        </button>
        {#if historyOpen}
          <Numbers {cards} />
          <History {goal} {rows} {numbers} {today} {locale} {commands} />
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
          isPinned ? { id: "goal.unpin", args: { id: goal.id }, label: "Unpin from top bar" } : { id: "goal.pin", args: { id: goal.id }, label: "Pin to top bar" },
          { divider: true },
          { id: "goal.delete", args: { id: goal.id } },
        ]}
        onclose={() => (moreOpen = false)}
      />
    {/if}

    {#if logOpen}
      <LogPopover
        anchor={logButton ?? null}
        name="Log progress"
        label="{goal.title} — now"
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
  /* The goal page, reduced to what moves a person (owner 2026-12-15): one narrow column, no cards, no strips. */
  .goal-page {
    flex: 1;
    min-width: 0;
    overflow: auto;
    scrollbar-width: none;
    box-sizing: border-box;
    padding: 0.875rem 1.75rem 6rem;
    background: var(--background);
    color: var(--foreground);
  }
  .goal-page::-webkit-scrollbar {
    display: none;
  }
  .col {
    max-width: 52rem;
    margin-inline: auto;
  }

  .topbar {
    display: flex;
    align-items: center;
    margin-bottom: 1rem;
  }
  .back {
    padding: 0.25rem 0.5rem;
    margin-left: -0.5rem;
    border: 0;
    border-radius: var(--radius-control);
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-12);
    font-weight: 500;
    cursor: var(--cursor-hand);
  }
  .hero-actions {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    margin-left: auto;
  }
  .ghost-btn,
  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 1.875rem;
    padding: 0 0.5625rem;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: color-mix(in oklch, var(--muted-foreground) 80%, transparent);
    font: inherit;
    font-size: var(--text-12);
    font-weight: 500;
    cursor: var(--cursor-hand);
  }
  .icon-btn {
    width: 1.875rem;
    padding: 0;
  }
  @media (hover: hover) and (pointer: fine) {
    .back:hover,
    .ghost-btn:hover,
    .icon-btn:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }

  /* The goal and where the person is: the name, its status, one big number, the one action. */
  .hero {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    margin-bottom: 0;
  }
  .hero-id {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }
  .title {
    margin: 0;
    font-size: 1.25rem;
    font-weight: 600;
    letter-spacing: -0.02em;
    line-height: 1.25;
  }
  .status {
    color: var(--pop-amber-ink);
    font-size: var(--text-12);
    font-weight: 500;
  }
  .status::before {
    margin-right: var(--space-2);
    color: var(--muted-foreground);
    content: "·";
  }
  .status[data-tone="good"] {
    color: var(--pop-green-ink);
  }
  .hero-bottom {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: var(--space-3);
  }
  .hero-figure {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.625rem;
    font-variant-numeric: tabular-nums;
  }
  .now {
    font-size: 3.5rem;
    font-weight: 600;
    letter-spacing: -0.045em;
    line-height: 0.9;
  }
  .of {
    color: var(--muted-foreground);
    font-size: var(--text-14);
  }
  .log {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    height: 1.875rem;
    padding: 0 0.75rem;
    border: 0;
    border-radius: var(--radius-control);
    background: var(--card);
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-13);
    font-weight: 500;
    white-space: nowrap;
    cursor: var(--cursor-hand);
    box-shadow:
      inset 0 0 0 1px color-mix(in oklch, var(--border) 72%, transparent),
      var(--shadow-xs);
  }
  .log-plus {
    color: var(--goal-ink);
    font-weight: 600;
  }
  @media (hover: hover) and (pointer: fine) {
    .log:hover {
      background: var(--accent);
      color: var(--accent-foreground);
      box-shadow:
        inset 0 0 0 1px color-mix(in oklch, var(--border) 95%, transparent),
        var(--shadow-sm);
    }
  }
  kbd {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-left: 0.125rem;
    color: color-mix(in oklch, var(--muted-foreground) 65%, transparent);
    font-family: var(--font-mono);
    font-size: 0.6875rem;
    font-weight: 500;
    line-height: 1;
  }

  /* The mountain: the page's one picture, edge to edge of the column, rounded, nothing around it. */
  .stage {
    margin-top: 2.75rem;
  }

  /* The next camp: the one number to chase, and today's gain beside it. */
  .next {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.375rem;
    min-height: 1.25rem;
    margin: 0.75rem 0 2rem;
    padding-bottom: 1.75rem;
    border-bottom: 1px solid color-mix(in oklch, var(--border) 38%, transparent);
    color: var(--muted-foreground);
    font-size: var(--text-13);
    font-variant-numeric: tabular-nums;
  }
  .next strong {
    color: var(--foreground);
    font-weight: 600;
  }
  .reached {
    color: var(--foreground);
    font-weight: 500;
  }
  .meta {
    display: inline-flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.75rem;
    margin-left: auto;
    font-size: var(--text-12);
  }
  .momentum {
    color: var(--goal-ink);
    font-weight: 500;
  }
  .pct {
    display: inline-flex;
    align-items: center;
    height: 1.25rem;
    padding: 0 0.4375rem;
    border-radius: var(--radius-control);
    background: color-mix(in oklch, var(--goal-ink) 12%, transparent);
    color: var(--goal-ink);
    font-size: var(--text-12);
    font-weight: 500;
  }

  /* The full log, one click away. */
  .more-history {
    display: flex;
    flex-direction: column;
    gap: 1.75rem;
    margin-top: 2.75rem;
    padding-top: 1.25rem;
    border-top: 1px solid color-mix(in oklch, var(--border) 38%, transparent);
  }
  .history-toggle {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    width: 100%;
    padding: 0.375rem 0.5rem;
    margin-inline: -0.5rem;
    box-sizing: content-box;
    border: 0;
    border-radius: var(--radius-control);
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-13);
    text-align: left;
    cursor: var(--cursor-hand);
  }
  .history-name {
    color: var(--foreground);
    font-weight: 500;
  }
  .history-last {
    font-variant-numeric: tabular-nums;
  }
  .history-chev {
    display: inline-flex;
    margin-left: auto;
  }
  @media (hover: hover) and (pointer: fine) {
    .history-toggle:hover {
      background: var(--accent);
      color: var(--foreground);
    }
  }
  @media (max-width: 767px) {
    .goal-page {
      padding-inline: 1rem;
    }
    .now {
      font-size: 2.75rem;
    }
  }
</style>
