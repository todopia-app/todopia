<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { Commands } from "../../commands";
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
  import { fullDate, logHint, numberCards, statusText } from "./page";
  import RoadMountainRidge from "./RoadMountainRidge.svelte";
  import Steps from "./Steps.svelte";

  // The goal page (goals spec §6.2-§6.5) in the calendar's area, mounted by `GoalHost` while its goal is live.
  // SPIKE (branch spike/goals-mountain): three full-page layout explorations built around the Ridge mountain visual
  // (Hero Stage, Editorial, Workspace) plus Current for direct A/B comparison.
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

  // SPIKE (branch spike/goals-mountain): page layout switcher + optional progress preview scrubber.
  type PageLayout = "hero" | "editorial" | "workspace" | "current";
  const LAYOUTS: [PageLayout, string][] = [
    ["hero", "Hero Stage"],
    ["editorial", "Editorial"],
    ["workspace", "Workspace"],
    ["current", "Current"],
  ];
  function initialLayout(): PageLayout {
    try {
      const saved = localStorage.getItem("tp.xp.goalLayout");
      if (LAYOUTS.some(([k]) => k === saved)) return saved as PageLayout;
    } catch {
      // Ignore storage access failures in private browsing.
    }
    return "hero";
  }
  let layout = $state<PageLayout>(initialLayout());
  function setLayout(v: PageLayout) {
    layout = v;
    try {
      localStorage.setItem("tp.xp.goalLayout", v);
    } catch {
      // Ignore storage access failures in private browsing.
    }
  }
  let previewPct = $state<number | undefined>(undefined);

  // A travel along the road after a log: the value it shows now and where it started; undefined at rest.
  let travel = $state<{ from: number; value: number }>();
  const shown = $derived.by(() => {
    if (previewPct !== undefined && goal !== undefined) {
      return goal.startValue + (goal.targetValue - goal.startValue) * (previewPct / 100);
    }
    return travel?.value ?? numbers?.current ?? 0;
  });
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
    previewPct = undefined;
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
</script>

{#if goal && numbers}
  <section
    class="goal-page"
    data-layout={layout}
    aria-labelledby="goal-page-title"
    style:--goal-ink="var(--pop-{hue}-ink)"
    style:--goal-surface="var(--pop-{hue}-surface)"
  >
    <!-- Top bar: aligned with the page column in all new layouts -->
    <div class="topbar" class:full={layout === "current"}>
      <div class="topbar-left">
        <button type="button" class="back" aria-label="Back to calendar" onclick={() => commands.run("goal.close")}>← Calendar</button>
        {#if layout === "editorial"}
          <span class="crumb-sep" aria-hidden="true">/</span>
          <span class="crumb">Goals</span>
        {/if}
      </div>

      <!-- SPIKE: layout switcher + progress preview -->
      <div class="xp-controls">
        <div class="xp" role="tablist" aria-label="Goal page layout variants">
          {#each LAYOUTS as [v, name] (v)}
            <button type="button" role="tab" aria-selected={layout === v} class:on={layout === v} onclick={() => setLayout(v)}>
              {name}
            </button>
          {/each}
        </div>
        <label class="xp-scrub">
          <input
            type="range"
            min="0"
            max="100"
            step="1"
            aria-label="Preview progress"
            value={previewPct ?? pct}
            oninput={(e) => (previewPct = Number(e.currentTarget.value))}
          />
          <span class="xp-pct">{previewPct ?? pct}%</span>
        </label>
        {#if previewPct !== undefined}
          <button type="button" class="xp-reset" onclick={() => (previewPct = undefined)}>Live</button>
        {/if}
      </div>

      {#if layout !== "current"}
        <div class="topbar-right">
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
      {/if}
    </div>

    {#if layout === "hero"}
      <!-- VARIANT 1: HERO STAGE — one cohesive scenic hero card (head + Ridge + inline telemetry strip) + calm 2-col body -->
      <div class="col">
        <div class="hero-card">
          <header class="hero-head">
            <div class="hero-id">
              <div class="title-row">
                <span class="dot" aria-hidden="true"></span>
                <h1 id="goal-page-title" class="title">{goal.title}</h1>
                {#if status}<span class="status" data-tone={tone} role="status" aria-label="Status">{status}</span>{/if}
              </div>
              <p class="sub">
                Started {fullDate(goal.startDate)}{goal.startValue !== 0 ? ` at ${formatFull(goal.startValue, goal.prefix, locale)}` : ""}{goal.deadline ? ` · deadline ${fullDate(goal.deadline)}` : ""}
              </p>
            </div>
            <div class="hero-right">
              <p class="hero-figure">
                <span class="now-md" data-current>{formatFull(shown, goal.prefix, locale)}</span>
                <span class="of-sm">of {formatFull(goal.targetValue, goal.prefix, locale)}{goal.unit ? ` ${goal.unit}` : ""}</span>
                <span class="pct-pill">{pct}%</span>
              </p>
              <button type="button" class="log" bind:this={logButton} aria-keyshortcuts="L" onclick={() => (logOpen = !logOpen)}>
                <span aria-hidden="true">+</span> Log progress <kbd aria-hidden="true">L</kbd>
              </button>
            </div>
          </header>

          <div class="hero-visual">
            <RoadMountainRidge {goal} value={shown} from={travel?.from} plan={numbers.plan} {mascot} {locale} />
          </div>

          <Numbers {cards} variant="strip" />
        </div>

        <div class="cols cols-hero">
          <History {goal} {rows} {numbers} {today} {locale} {commands} />
          <Steps {engine} {commands} {goalId} today={todayDay} weekStart={prefs.weekStart} {zone} />
        </div>
      </div>

    {:else if layout === "editorial"}
      <!-- VARIANT 2: EDITORIAL — Linear / Quiet UI open canvas with hairline dividers instead of nested cards -->
      <div class="col">
        <header class="ed-head">
          <div class="ed-left">
            <div class="title-row">
              <span class="dot" aria-hidden="true"></span>
              <h1 id="goal-page-title" class="title ed-title">{goal.title}</h1>
              {#if status}<span class="status" data-tone={tone} role="status" aria-label="Status">{status}</span>{/if}
            </div>
            <div class="ed-metric-line">
              <span class="now-lg" data-current>{formatFull(shown, goal.prefix, locale)}</span>
              <span class="of-md">of {formatFull(goal.targetValue, goal.prefix, locale)}{goal.unit ? ` ${goal.unit}` : ""}</span>
              <span class="pct-pill">{pct}%</span>
              <span class="sub ed-meta">
                · Started {fullDate(goal.startDate)}{goal.startValue !== 0 ? ` at ${formatFull(goal.startValue, goal.prefix, locale)}` : ""}{goal.deadline ? ` · due ${fullDate(goal.deadline)}` : ""}
              </span>
            </div>
          </div>
          <div class="actions">
            <button type="button" class="log" bind:this={logButton} aria-keyshortcuts="L" onclick={() => (logOpen = !logOpen)}>
              <span aria-hidden="true">+</span> Log progress <kbd aria-hidden="true">L</kbd>
            </button>
          </div>
        </header>

        <div class="ed-frame">
          <RoadMountainRidge {goal} value={shown} from={travel?.from} plan={numbers.plan} {mascot} {locale} />
        </div>

        <div class="ed-metrics">
          <Numbers {cards} variant="editorial" />
        </div>

        <div class="ed-split">
          <div class="ed-col-left">
            <Steps {engine} {commands} {goalId} today={todayDay} weekStart={prefs.weekStart} {zone} variant="flat" />
          </div>
          <div class="ed-col-right">
            <History {goal} {rows} {numbers} {today} {locale} {commands} variant="flat" />
          </div>
        </div>
      </div>

    {:else if layout === "workspace"}
      <!-- VARIANT 3: WORKSPACE — asymmetric desktop split: Journey + Steps on the left, Metrics + History rail on the right -->
      <div class="col col-wide">
        <header class="ws-head">
          <div class="ws-id">
            <div class="title-row">
              <span class="dot" aria-hidden="true"></span>
              <h1 id="goal-page-title" class="title">{goal.title}</h1>
              {#if status}<span class="status" data-tone={tone} role="status" aria-label="Status">{status}</span>{/if}
            </div>
            <p class="sub">
              Started {fullDate(goal.startDate)}{goal.startValue !== 0 ? ` at ${formatFull(goal.startValue, goal.prefix, locale)}` : ""}{goal.deadline ? ` · deadline ${fullDate(goal.deadline)}` : ""}
            </p>
          </div>
          <div class="actions">
            <button type="button" class="log" bind:this={logButton} aria-keyshortcuts="L" onclick={() => (logOpen = !logOpen)}>
              <span aria-hidden="true">+</span> Log progress <kbd aria-hidden="true">L</kbd>
            </button>
          </div>
        </header>

        <div class="ws-grid">
          <div class="ws-main">
            <div class="ws-stage">
              <div class="ws-stage-head">
                <p class="ws-figure">
                  <span class="now-md" data-current>{formatFull(shown, goal.prefix, locale)}</span>
                  <span class="of-sm">of {formatFull(goal.targetValue, goal.prefix, locale)}{goal.unit ? ` ${goal.unit}` : ""}</span>
                </p>
                <span class="pct-pill">{pct}%</span>
              </div>
              <RoadMountainRidge {goal} value={shown} from={travel?.from} plan={numbers.plan} {mascot} {locale} />
            </div>

            <Steps {engine} {commands} {goalId} today={todayDay} weekStart={prefs.weekStart} {zone} />
          </div>

          <aside class="ws-rail" aria-label="Goal summary and history">
            <Numbers {cards} variant="rail" />
            <History {goal} {rows} {numbers} {today} {locale} {commands} variant="compact" />
          </aside>
        </div>
      </div>

    {:else}
      <!-- ORIGINAL LAYOUT (for direct A/B comparison) -->
      <header class="head col">
        <div class="where">
          <h1 id="goal-page-title" class="title orig-title">{goal.title}</h1>
          <p class="sub">
            Started {fullDate(goal.startDate)}{goal.startValue !== 0 ? ` at ${formatFull(goal.startValue, goal.prefix, locale)}` : ""}{goal.deadline ? ` · deadline ${fullDate(goal.deadline)}` : ""}
          </p>
          <p class="big">
            <span class="now" data-current>{formatFull(shown, goal.prefix, locale)}</span>
            <span class="of">of {formatFull(goal.targetValue, goal.prefix, locale)}{goal.unit ? ` ${goal.unit}` : ""}</span>
          </p>
        </div>
        <div class="actions">
          {#if status}<span class="status" data-tone={tone} role="status" aria-label="Status">{status}</span>{/if}
          <button type="button" class="log" bind:this={logButton} aria-keyshortcuts="L" onclick={() => (logOpen = !logOpen)}>
            <span aria-hidden="true">+</span> Log progress <kbd aria-hidden="true">L</kbd>
          </button>
        </div>
      </header>

      <div class="road-panel col">
        <RoadMountainRidge {goal} value={shown} from={travel?.from} plan={numbers.plan} {mascot} {locale} />
      </div>

      <div class="numbers-row col"><Numbers {cards} /></div>

      <div class="cols col">
        <History {goal} {rows} {numbers} {today} {locale} {commands} />
        <Steps {engine} {commands} {goalId} today={todayDay} weekStart={prefs.weekStart} {zone} />
      </div>
    {/if}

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
  .col-wide {
    max-width: 72rem;
    margin-inline: auto;
  }
  p {
    margin: 0;
  }

  /* Aligned top bar */
  .topbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    max-width: 62.5rem;
    margin: 0 auto 1rem;
  }
  .goal-page[data-layout="workspace"] .topbar {
    max-width: 72rem;
  }
  .topbar.full {
    max-width: none;
  }
  .topbar-left,
  .topbar-right {
    display: flex;
    align-items: center;
    gap: 0.375rem;
  }
  .crumb-sep,
  .crumb {
    font-size: 13.5px;
    color: var(--muted-foreground);
  }
  .crumb-sep {
    opacity: 0.5;
  }
  .back {
    padding: var(--space-1) var(--space-2);
    margin-left: calc(var(--space-2) * -1);
    border: 0;
    border-radius: var(--radius-control);
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    font-size: 13.5px;
    cursor: var(--cursor-hand);
  }
  .back:hover {
    color: var(--foreground);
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

  /* Spike layout switcher + progress preview */
  .xp-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .xp {
    display: flex;
    gap: 2px;
    padding: 2px;
    border-radius: 8px;
    background: var(--muted);
    font-size: 12px;
  }
  .xp button {
    padding: 3px 9px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    cursor: pointer;
  }
  .xp button.on {
    background: var(--card);
    color: var(--foreground);
    box-shadow: var(--shadow-2xs);
  }
  .xp-scrub {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    font-size: 12px;
    color: var(--muted-foreground);
    font-variant-numeric: tabular-nums;
  }
  .xp-scrub input[type="range"] {
    width: 4.75rem;
    accent-color: var(--goal-ink);
  }
  .xp-pct {
    min-width: 2.1rem;
    text-align: right;
  }
  .xp-reset {
    padding: 2px 7px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: transparent;
    color: var(--foreground);
    font: inherit;
    font-size: 11px;
    cursor: pointer;
  }

  /* Shared typography & primitives */
  .title-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .dot {
    width: 0.625rem;
    height: 0.625rem;
    border-radius: 999px;
    background: var(--goal-ink);
    flex: none;
  }
  .title {
    margin: 0;
    font-size: 22px;
    font-weight: 650;
    letter-spacing: -0.015em;
    line-height: 1.2;
  }
  .sub {
    margin-top: 4px;
    color: var(--muted-foreground);
    font-size: 13px;
  }
  .pct-pill {
    display: inline-flex;
    align-items: center;
    height: 1.375rem;
    padding: 0 0.5rem;
    border-radius: 999px;
    background: var(--goal-surface);
    color: var(--goal-ink);
    font-size: 12px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .status {
    display: inline-flex;
    align-items: center;
    height: 1.5rem;
    padding: 0 0.625rem;
    border: 1px solid var(--pop-amber-border);
    border-radius: var(--radius-control);
    background: var(--pop-amber-surface);
    color: var(--pop-amber-ink);
    font-size: 12.5px;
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
    height: 2.125rem;
    padding: 0 0.875rem;
    border: 0;
    border-radius: var(--radius-control);
    background: var(--primary);
    color: var(--primary-foreground);
    font: inherit;
    font-size: 13.5px;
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
    font-size: 11px;
    opacity: 0.6;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 0.625rem;
  }

  /* =========================================================================
     VARIANT 1: HERO STAGE
     ========================================================================= */
  .hero-card {
    border-radius: var(--radius-card);
    background: var(--card);
    box-shadow: var(--shadow);
    overflow: hidden;
  }
  .hero-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 1.25rem 1.375rem 0.625rem;
  }
  .hero-id {
    min-width: 14rem;
  }
  .hero-right {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1rem;
  }
  .hero-figure {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    font-variant-numeric: tabular-nums;
  }
  .now-md {
    font-size: 34px;
    font-weight: 650;
    letter-spacing: -0.025em;
    line-height: 1;
  }
  .of-sm {
    font-size: 15px;
    color: var(--muted-foreground);
  }
  .hero-visual {
    padding: 0.25rem 0.75rem 0.375rem;
  }
  .cols-hero {
    display: grid;
    grid-template-columns: 1.25fr 1fr;
    align-items: start;
    gap: var(--space-4);
    margin-top: var(--space-4);
  }

  /* =========================================================================
     VARIANT 2: EDITORIAL (Linear / Quiet UI)
     ========================================================================= */
  .ed-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 1rem;
    margin-bottom: 1.125rem;
  }
  .ed-left {
    min-width: 16rem;
  }
  .ed-title {
    font-size: 26px;
  }
  .ed-metric-line {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.5rem;
    margin-top: 0.625rem;
    font-variant-numeric: tabular-nums;
  }
  .now-lg {
    font-size: 40px;
    font-weight: 650;
    letter-spacing: -0.03em;
    line-height: 1;
  }
  .of-md {
    font-size: 16px;
    color: var(--muted-foreground);
  }
  .ed-meta {
    margin-top: 0;
  }
  .ed-frame {
    padding: 0.5rem 0.5rem 0.25rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-card);
    background: var(--card);
  }
  .ed-metrics {
    margin-top: 1.25rem;
  }
  .ed-split {
    display: grid;
    grid-template-columns: 1.15fr 1fr;
    align-items: start;
    gap: 0;
    margin-top: 1.25rem;
  }
  .ed-col-left {
    padding-right: 1.75rem;
  }
  .ed-col-right {
    padding-left: 1.75rem;
    border-left: 1px solid var(--border);
  }

  /* =========================================================================
     VARIANT 3: WORKSPACE (Desktop Split + Inspector Rail)
     ========================================================================= */
  .ws-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    margin-bottom: 1rem;
  }
  .ws-grid {
    display: grid;
    grid-template-columns: minmax(0, 1.6fr) 21rem;
    align-items: start;
    gap: var(--space-4);
  }
  .ws-main {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-width: 0;
  }
  .ws-stage {
    padding: 1rem 0.75rem 0.375rem;
    border-radius: var(--radius-card);
    background: var(--card);
    box-shadow: var(--shadow);
  }
  .ws-stage-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0 0.5rem 0.5rem;
  }
  .ws-figure {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    font-variant-numeric: tabular-nums;
  }
  .ws-rail {
    min-width: 0;
    padding: 1rem 1.25rem 1.125rem;
    border-radius: var(--radius-card);
    background: var(--card);
    box-shadow: var(--shadow);
  }

  /* =========================================================================
     ORIGINAL LAYOUT (Current)
     ========================================================================= */
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 1.25rem;
    margin-top: var(--space-2);
  }
  .where {
    flex: 1;
    min-width: 16rem;
  }
  .orig-title {
    margin: 0 0 var(--space-1);
    font-size: 26px;
  }
  .big {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.625rem;
    margin-top: var(--space-4);
    font-variant-numeric: tabular-nums;
  }
  .now {
    font-size: 48px;
    font-weight: 650;
    letter-spacing: -0.02em;
    line-height: 1;
  }
  .of {
    font-size: 18px;
    color: var(--muted-foreground);
  }
  .road-panel {
    margin-top: 1.25rem;
    padding: 0.875rem 0.625rem 0.375rem;
    border-radius: var(--radius-card);
    background: var(--card);
    box-shadow: var(--shadow);
  }
  .numbers-row {
    margin-top: var(--space-4);
  }
  .cols {
    display: grid;
    grid-template-columns: 1.35fr 1fr;
    gap: var(--space-3);
    margin-top: var(--space-4);
  }

  @media (max-width: 960px) {
    .ws-grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  @media (max-width: 767px) {
    .goal-page {
      padding-inline: var(--space-4);
    }
    .cols,
    .cols-hero,
    .ed-split {
      grid-template-columns: minmax(0, 1fr);
    }
    .ed-col-left {
      padding-right: 0;
    }
    .ed-col-right {
      margin-top: 1.25rem;
      padding-left: 0;
      padding-top: 1.25rem;
      border-left: 0;
      border-top: 1px solid var(--border);
    }
  }
</style>
