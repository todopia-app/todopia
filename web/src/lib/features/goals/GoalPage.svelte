<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { Commands } from "../../commands";
  import { TaskStatus, type Task } from "../../core/pb/todopia/sync/v1/entities_pb";
  import { deviceZone, epochDayOfIso } from "../../core/time";
  import { liveGoal } from "../../model/goal";
  import { readRows } from "../../model/goal-edit";
  import { crossed, formatFull, goalNumbers, progress } from "../../model/goal-math";
  import { hueOf } from "../../model/list";
  import { preferences } from "../../model/settings";
  import type { SyncEngine } from "../../sync";
  import { Icon, Menu } from "../../ui";
  import { themeMascotIconUrl } from "../../ui/themes/catalog";
  import Celebration from "./Celebration.svelte";
  import History from "./History.svelte";
  import LogPopover from "./LogPopover.svelte";
  import Numbers from "./Numbers.svelte";
  import { fullDate, logHint, numberCards, statusText, stepsOf } from "./page";
  import RoadMountainRidge, { type StepsMode } from "./RoadMountainRidge.svelte";
  import Steps from "./Steps.svelte";

  // The goal page (goals spec §6.2-§6.5) in the calendar's area, mounted by `GoalHost` while its goal is live:
  // a unified Two-tier Hero Stage card (identity & actions bar, current value & Log progress, Ridge mountain climb,
  // hairline-divided metrics strip) above the History and Steps cards.
  let {
    engine,
    commands,
    goalId,
    today,
    userId,
    theme = "light",
    fanfare,
    onlog,
  }: {
    engine: SyncEngine;
    commands: Commands;
    goalId: string;
    /** The device's today, `YYYY-MM-DD` (the page's numbers are as of it). */
    today: string;
    /** The signed-in user, whose settings the page follows. */
    userId?: string;
    /** The theme on screen (its icon is the road's mascot). */
    theme?: string;
    /** Plays the milestone fanfare in the completion sound's voice (the shell's sound chunk). */
    fanfare?: () => void;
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
  const isPinned = $derived(userId !== undefined && engine.settingsOf(userId)?.pinnedGoalId === goalId);

  // SPIKE: compare three ways of visualizing goal tasks on the Ridge mountain.
  const STEPS_MODES: [StepsMode, string][] = [
    ["stones", "1 · Stones"],
    ["next-up", "2 · Next up"],
    ["timeline", "3 · Timeline"],
  ];
  function initialStepsMode(): StepsMode {
    try {
      const saved = localStorage.getItem("tp.xp.ridgeSteps");
      if (STEPS_MODES.some(([k]) => k === saved)) return saved as StepsMode;
    } catch {
      // Ignore storage access failures in private browsing.
    }
    return "stones";
  }
  let stepsMode = $state<StepsMode>(initialStepsMode());
  function setStepsMode(m: StepsMode) {
    stepsMode = m;
    try {
      localStorage.setItem("tp.xp.ridgeSteps", m);
    } catch {
      // Ignore storage access failures in private browsing.
    }
  }
  let hoveredTaskId = $state<string | undefined>(undefined);

  // All done tasks of this goal (chronological oldest -> newest) + open steps in Steps order.
  const mountainSteps = $derived.by(() => {
    const done: Task[] = [];
    for (const t of engine.tasks.values()) {
      if (t.goalId === goalId && t.deletedAt === undefined && t.status === TaskStatus.DONE) done.push(t);
    }
    const at = (t: Task) => (t.completedAt === undefined ? Infinity : Number(t.completedAt.seconds));
    done.sort((a, b) => at(a) - at(b) || (a.id < b.id ? -1 : 1));
    const { open } = stepsOf(engine.tasks.values(), goalId, todayDay, zone);
    return { done, open };
  });

  // A travel along the road after a log: the value it shows now and where it started; undefined at rest.
  let travel = $state<{ from: number; value: number }>();
  const shown = $derived(travel?.value ?? numbers?.current ?? 0);
  const pct = $derived(goal === undefined ? 0 : Math.round(progress(goal, shown) * 100));

  let celebration = $state<{ heading: string; value: string; detail: string; motion: boolean }>();
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  });

  let logOpen = $state(false);
  let logButton = $state<HTMLButtonElement>();
  let moreAnchor = $state<HTMLButtonElement>();
  let moreOpen = $state(false);
  untrack(() => onlog(() => (logOpen = true)));

  const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  function save(value: number) {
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

  function arrive(from: number, to: number) {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    travel = undefined;
    celebration = undefined;
    const g = goal;
    if (g === undefined) return;
    const stop = crossed(g, from, to).at(-1);
    const still = reducedMotion();
    if (still || from === to) {
      if (stop !== undefined) celebrate(stop, !still);
      return;
    }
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
      detail: reached ? g.title : `${formatFull(Math.abs(g.targetValue - stop), g.prefix, locale)} to go · ${Math.round(progress(g, stop) * 100)} % of the way`,
      motion: motion && prefs.celebrations,
    };
    if (prefs.completionSound !== "off") fanfare?.();
  }

  function onMoreSelect(id: string) {
    moreOpen = false;
    if (goal === undefined) return;
    if (id === "edit") commands.run("goal.editDialog", { id: goal.id });
    else if (id === "pin") commands.run("goal.pin", { id: isPinned ? "" : goal.id });
    else if (id === "delete") commands.run("goal.delete", { id: goal.id });
  }

  const since = $derived(rows.at(-1)?.date ?? goal?.startDate ?? today);
  const status = $derived(numbers === undefined ? undefined : statusText(numbers));
  const tone = $derived(numbers === undefined ? "calm" : numbers.reached || numbers.status.kind === "ahead" || numbers.status.kind === "on-track" ? "good" : "calm");
  const hue = $derived(hueOf(goal?.color ?? ""));
  const cards = $derived(goal && numbers ? numberCards(goal, numbers, locale) : []);
  const startedLine = $derived(
    goal === undefined
      ? ""
      : `Started ${fullDate(goal.startDate)}${goal.startValue !== 0 ? ` at ${formatFull(goal.startValue, goal.prefix, locale)}` : ""}${goal.deadline ? ` · deadline ${fullDate(goal.deadline)}` : ""}`,
  );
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
      <div class="xp" role="tablist" aria-label="Mountain task visualization variants">
        {#each STEPS_MODES as [m, label] (m)}
          <button type="button" role="tab" aria-selected={stepsMode === m} class:on={stepsMode === m} onclick={() => setStepsMode(m)}>
            {label}
          </button>
        {/each}
      </div>
    </div>

    <div class="col">
      <div class="hero-card">
        <header class="hero-head">
          <div class="hero-top">
            <div class="hero-id">
              <h1 id="goal-page-title" class="title">{goal.title}</h1>
              {#if status}<span class="status" data-tone={tone} role="status" aria-label="Status">{status}</span>{/if}
              <span class="sep" aria-hidden="true">·</span>
              <span class="sub">{startedLine}</span>
            </div>
            <div class="hero-tools">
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
              <span class="pct-pill">{pct}%</span>
            </div>
            <button type="button" class="log" bind:this={logButton} aria-keyshortcuts="L" onclick={() => (logOpen = !logOpen)}>
              <span aria-hidden="true">+</span> Log progress <kbd aria-hidden="true">L</kbd>
            </button>
          </div>
        </header>

        <div class="hero-visual">
          <RoadMountainRidge
            {goal}
            value={shown}
            from={travel?.from}
            plan={numbers.plan}
            {mascot}
            {locale}
            doneSteps={mountainSteps.done}
            openSteps={mountainSteps.open}
            checkins={rows}
            {zone}
            {stepsMode}
            highlightedId={hoveredTaskId}
            onhover={(id) => (hoveredTaskId = id)}
            onopen={(id) => commands.run("task.open", { id, mode: "full" })}
          />
        </div>

        <Numbers {cards} variant="strip" />
      </div>

      <div class="cols">
        <History {goal} {rows} {numbers} {today} {locale} {commands} />
        <Steps
          {engine}
          {commands}
          {goalId}
          today={todayDay}
          weekStart={prefs.weekStart}
          {zone}
          highlightedId={hoveredTaskId}
          onhover={(id) => (hoveredTaskId = id)}
        />
      </div>
    </div>

    {#if moreOpen && moreAnchor}
      <Menu
        anchor={moreAnchor}
        items={[
          { id: "edit", label: "Edit goal" },
          { id: "pin", label: isPinned ? "Unpin from top bar" : "Pin to top bar" },
          { id: "delete", label: "Delete goal", danger: true },
        ]}
        onselect={onMoreSelect}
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
        {locale}
        hint={(v) => logHint(goal, numbers.current, since, v, locale)}
        onsave={save}
        onclose={() => (logOpen = false)}
      />
    {/if}

    {#if celebration}
      <Celebration {...celebration} {mascot} onclose={() => (celebration = undefined)} />
    {/if}
  </section>
{/if}

<style>
  .goal-page {
    flex: 1;
    min-width: 0;
    overflow: auto;
    box-sizing: border-box;
    padding: var(--space-3) 1.75rem 3.5rem;
    background: var(--background);
    color: var(--foreground);
  }
  .col {
    max-width: 62.5rem;
    margin-inline: auto;
  }

  .topbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    margin-bottom: var(--space-3);
  }
  .xp {
    display: flex;
    gap: 2px;
    padding: 2px;
    border-radius: 8px;
    background: var(--muted);
    font-size: 13px;
  }
  .xp button {
    padding: 3px 10px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    cursor: var(--cursor-hand);
  }
  .xp button.on {
    background: var(--card);
    color: var(--foreground);
    box-shadow: var(--shadow-2xs);
  }
  .back {
    padding: var(--space-1) var(--space-2);
    margin-left: calc(var(--space-2) * -1);
    border: 0;
    border-radius: var(--radius-control);
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-15);
    cursor: var(--cursor-hand);
  }
  .back:hover {
    color: var(--foreground);
  }

  .hero-card {
    border-radius: var(--radius-card);
    background: var(--card);
    box-shadow: var(--shadow);
    overflow: hidden;
  }
  .hero-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: 0.75rem 1rem 0.75rem 1.375rem;
    border-bottom: 1px solid var(--border);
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
    font-size: var(--text-15);
    font-weight: 600;
    letter-spacing: -0.01em;
    line-height: 1.3;
  }
  .sep {
    color: var(--muted-foreground);
    opacity: 0.55;
    font-size: 13px;
  }
  .sub {
    color: var(--muted-foreground);
    font-size: 13px;
  }
  .hero-tools {
    display: flex;
    align-items: center;
    gap: var(--space-1);
  }
  .ghost-btn,
  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 1.875rem;
    padding: 0 0.625rem;
    border: 1px solid transparent;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    font-size: 13px;
    cursor: var(--cursor-hand);
  }
  .icon-btn {
    width: 1.875rem;
    padding: 0;
  }
  .ghost-btn:hover,
  .icon-btn:hover {
    background: var(--secondary);
    color: var(--foreground);
  }

  .hero-bottom {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    padding: 1rem 1.375rem 0.625rem;
  }
  .hero-figure {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-2);
    font-variant-numeric: tabular-nums;
  }
  .now {
    font-size: 36px;
    font-weight: 650;
    letter-spacing: -0.025em;
    line-height: 1;
  }
  .of {
    font-size: var(--text-15);
    color: var(--muted-foreground);
  }
  .pct-pill {
    display: inline-flex;
    align-items: center;
    height: 1.375rem;
    padding: 0 var(--space-2);
    border-radius: 999px;
    background: var(--goal-surface);
    color: var(--goal-ink);
    font-size: 13px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .status {
    display: inline-flex;
    align-items: center;
    height: 1.5rem;
    padding: 0 var(--space-2);
    border: 1px solid var(--pop-amber-border);
    border-radius: var(--radius-control);
    background: var(--pop-amber-surface);
    color: var(--pop-amber-ink);
    font-size: 13px;
    font-weight: 500;
  }
  .status[data-tone="good"] {
    border-color: var(--pop-green-border);
    background: var(--pop-green-surface);
    color: var(--pop-green-ink);
  }
  .log {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    height: 2.25rem;
    padding: 0 var(--space-4);
    border: 0;
    border-radius: var(--radius-control);
    background: var(--primary);
    color: var(--primary-foreground);
    font: inherit;
    font-size: var(--text-15);
    font-weight: 550;
    white-space: nowrap;
    cursor: var(--cursor-hand);
  }
  .log:hover {
    opacity: 0.9;
  }
  kbd {
    padding: 0 4px;
    border: 1px solid currentColor;
    border-radius: 5px;
    font: inherit;
    font-size: 12px;
    opacity: 0.6;
  }

  .hero-visual {
    padding: 0.125rem 0.75rem 0.375rem;
  }

  .cols {
    display: grid;
    grid-template-columns: 1.25fr 1fr;
    align-items: start;
    gap: var(--space-4);
    margin-top: var(--space-4);
  }
  @media (max-width: 767px) {
    .goal-page {
      padding-inline: var(--space-4);
    }
    .cols {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
