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
  import type { DragItem } from "../../model/drop";
  import type { Search } from "../../search";
  import type { SyncEngine } from "../../sync";
  import { Icon } from "../../ui";
  import { themeMascotIconUrl } from "../../ui/themes/catalog";
  import { CommandMenu, type DropZones } from "../../widgets";
  import Celebration from "./Celebration.svelte";
  import History from "./History.svelte";
  import LogPopover from "./LogPopover.svelte";
  import Numbers from "./Numbers.svelte";
  import { fullDate, logHint, numberCards, statusText, stepsOf } from "./page";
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
  let hoveredTaskId = $state<string | undefined>(undefined);

  // The road's stones: every done step of the goal, oldest first (by completion), and the open ones in the steps' order.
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
      detail: reached ? g.title : `${formatFull(Math.abs(g.targetValue - stop), g.prefix, locale)} to go · ${Math.round(progress(g, stop) * 100)} % of the way`,
      motion: motion && prefs.celebrations,
    };
    if (prefs.completionSound !== "off") fanfare?.();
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
          <Road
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
            highlightedId={hoveredTaskId}
            onhover={(id) => (hoveredTaskId = id)}
            onopen={(id) => commands.run("task.open", { id, mode: "full" })}
          />
        </div>

        <Numbers {cards} />
      </div>

      <div class="cols">
        <History {goal} {rows} {numbers} {today} {locale} {commands} />
        <Steps
          {engine}
          {commands}
          {search}
          {zones}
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
      <!-- The goal's menu: the sidebar row's commands (`CommandMenu`: titles and keys from the registry). -->
      <CommandMenu
        {commands}
        anchor={moreAnchor}
        entries={[
          { id: "goal.editDialog", args: { id: goal.id } },
          isPinned ? { id: "goal.pin", args: { id: "" }, label: "Unpin from top bar" } : { id: "goal.pin", args: { id: goal.id }, label: "Pin to top bar" },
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
    scrollbar-width: none;
    box-sizing: border-box;
    padding: 0.875rem 1.75rem 3rem;
    background: var(--background);
    color: var(--foreground);
  }
  .goal-page::-webkit-scrollbar {
    display: none;
  }
  .col {
    max-width: 62.5rem;
    margin-inline: auto;
  }

  .topbar {
    display: flex;
    align-items: center;
    margin-bottom: var(--space-3);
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
  @media (hover: hover) and (pointer: fine) {
    .back:hover {
      background: var(--accent);
      color: var(--foreground);
    }
  }

  .hero-card {
    border: 1px solid color-mix(in oklch, var(--border) 48%, transparent);
    border-radius: min(var(--radius-card), 0.75rem);
    background: color-mix(in oklch, var(--card) 75%, var(--background));
    overflow: hidden;
  }
  .hero-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: 0.625rem 0.875rem 0.625rem 1.25rem;
    border-bottom: 1px solid color-mix(in oklch, var(--border) 45%, transparent);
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
    font-size: var(--text-14);
    font-weight: 600;
    letter-spacing: -0.015em;
    line-height: 1.3;
  }
  .sep {
    color: var(--muted-foreground);
    opacity: 0.45;
    font-size: var(--text-12);
  }
  .sub {
    color: color-mix(in oklch, var(--muted-foreground) 80%, transparent);
    font-size: var(--text-12);
  }
  .hero-tools {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .ghost-btn,
  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 1.75rem;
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
    width: 1.75rem;
    padding: 0;
  }
  @media (hover: hover) and (pointer: fine) {
    .ghost-btn:hover,
    .icon-btn:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }

  .hero-bottom {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    padding: 1.125rem 1.25rem 0.75rem;
  }
  .hero-figure {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-2);
    font-variant-numeric: tabular-nums;
  }
  .now {
    font-size: 2rem;
    font-weight: 600;
    letter-spacing: -0.03em;
    line-height: 1;
  }
  .of {
    font-size: var(--text-14);
    color: var(--muted-foreground);
  }
  .pct-pill {
    display: inline-flex;
    align-items: center;
    height: 1.25rem;
    padding: 0 0.4375rem;
    border-radius: var(--radius-control);
    background: var(--goal-surface);
    color: var(--goal-ink);
    font-size: var(--text-12);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .status {
    display: inline-flex;
    align-items: center;
    height: 1.375rem;
    padding: 0 var(--space-2);
    border: 1px solid var(--pop-amber-border);
    border-radius: var(--radius-control);
    background: var(--pop-amber-surface);
    color: var(--pop-amber-ink);
    font-size: var(--text-12);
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
    gap: 0.4375rem;
    height: 2rem;
    padding: 0 0.75rem;
    border: 0;
    border-radius: var(--radius-control);
    background: var(--primary);
    color: var(--primary-foreground);
    font: inherit;
    font-size: var(--text-13);
    font-weight: 500;
    white-space: nowrap;
    cursor: var(--cursor-hand);
  }
  @media (hover: hover) and (pointer: fine) {
    .log:hover {
      opacity: 0.9;
    }
  }
  kbd {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 1.125rem;
    height: 1.125rem;
    padding: 0 0.25rem;
    border-radius: 4px;
    background: color-mix(in oklch, currentColor 14%, transparent);
    font-family: var(--font-mono);
    font-size: 0.625rem;
    line-height: 1;
    opacity: 0.75;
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
