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
  // SPIKE (branch spike/goals-mountain): Hero Stage + Ridge with three balanced header compositions (A: Left Stack,
  // B: Title Above Card, C: Two-Tier Card).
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

  // SPIKE: Hero Stage header variants + progress preview scrubber.
  type HeroHeader = "left-stack" | "title-above" | "two-tier";
  const HEADERS: [HeroHeader, string][] = [
    ["left-stack", "A · Left stack"],
    ["title-above", "B · Title above"],
    ["two-tier", "C · Two-tier"],
  ];
  function initialHeader(): HeroHeader {
    try {
      const saved = localStorage.getItem("tp.xp.heroHeader");
      if (HEADERS.some(([k]) => k === saved)) return saved as HeroHeader;
    } catch {
      // Ignore storage access failures in private browsing.
    }
    return "left-stack";
  }
  let headerKind = $state<HeroHeader>(initialHeader());
  function setHeaderKind(v: HeroHeader) {
    headerKind = v;
    try {
      localStorage.setItem("tp.xp.heroHeader", v);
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
    <!-- Top bar aligned cleanly with the content column -->
    <div class="topbar col">
      <button type="button" class="back" aria-label="Back to calendar" onclick={() => commands.run("goal.close")}>← Calendar</button>

      <!-- SPIKE: Hero header switcher + preview scrubber -->
      <div class="xp-controls">
        <div class="xp" role="tablist" aria-label="Hero header variants">
          {#each HEADERS as [v, name] (v)}
            <button type="button" role="tab" aria-selected={headerKind === v} class:on={headerKind === v} onclick={() => setHeaderKind(v)}>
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

      {#if headerKind !== "two-tier"}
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
      {:else}
        <div class="topbar-spacer" aria-hidden="true"></div>
      {/if}
    </div>

    <div class="col">
      {#if headerKind === "left-stack"}
        <!-- VARIANT A · LEFT STACK: title + expressive figure stacked cleanly on the left; CTA alone on the right -->
        <div class="hero-card">
          <header class="ha-head">
            <div class="ha-left">
              <div class="title-row">
                <span class="dot" aria-hidden="true"></span>
                <h1 id="goal-page-title" class="title">{goal.title}</h1>
                {#if status}<span class="status" data-tone={tone} role="status" aria-label="Status">{status}</span>{/if}
              </div>
              <div class="ha-metric-row">
                <span class="now-lg" data-current>{formatFull(shown, goal.prefix, locale)}</span>
                <span class="of-md">of {formatFull(goal.targetValue, goal.prefix, locale)}{goal.unit ? ` ${goal.unit}` : ""}</span>
                <span class="pct-pill">{pct}%</span>
                <span class="sep" aria-hidden="true">·</span>
                <span class="sub">{startedLine}</span>
              </div>
            </div>
            <div class="ha-right">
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

      {:else if headerKind === "title-above"}
        <!-- VARIANT B · TITLE ABOVE: page title + meta + CTA on canvas above; hero card opens with symmetric progress header -->
        <header class="hb-page-head">
          <div class="hb-id">
            <div class="title-row">
              <span class="dot" aria-hidden="true"></span>
              <h1 id="goal-page-title" class="title hb-title">{goal.title}</h1>
              {#if status}<span class="status" data-tone={tone} role="status" aria-label="Status">{status}</span>{/if}
            </div>
            <p class="sub">{startedLine}</p>
          </div>
          <div class="hb-actions">
            <button type="button" class="log" bind:this={logButton} aria-keyshortcuts="L" onclick={() => (logOpen = !logOpen)}>
              <span aria-hidden="true">+</span> Log progress <kbd aria-hidden="true">L</kbd>
            </button>
          </div>
        </header>

        <div class="hero-card">
          <div class="hb-card-bar">
            <p class="hb-figure">
              <span class="now-md" data-current>{formatFull(shown, goal.prefix, locale)}</span>
              <span class="of-md">of {formatFull(goal.targetValue, goal.prefix, locale)}{goal.unit ? ` ${goal.unit}` : ""}</span>
            </p>
            <span class="hb-pct">{pct}%</span>
          </div>

          <div class="hero-visual">
            <RoadMountainRidge {goal} value={shown} from={travel?.from} plan={numbers.plan} {mascot} {locale} />
          </div>

          <Numbers {cards} variant="strip" />
        </div>

      {:else}
        <!-- VARIANT C · TWO-TIER CARD: slim identity + Edit/menu bar on top; balanced metric left + Log CTA right below -->
        <div class="hero-card">
          <header class="hc-head">
            <div class="hc-top">
              <div class="hc-id">
                <span class="dot" aria-hidden="true"></span>
                <h1 id="goal-page-title" class="title hc-title">{goal.title}</h1>
                {#if status}<span class="status" data-tone={tone} role="status" aria-label="Status">{status}</span>{/if}
                <span class="sep" aria-hidden="true">·</span>
                <span class="sub hc-meta">{startedLine}</span>
              </div>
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
            </div>

            <div class="hc-bottom">
              <div class="hc-figure">
                <span class="now-lg" data-current>{formatFull(shown, goal.prefix, locale)}</span>
                <span class="of-md">of {formatFull(goal.targetValue, goal.prefix, locale)}{goal.unit ? ` ${goal.unit}` : ""}</span>
                <span class="pct-pill">{pct}%</span>
              </div>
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
      {/if}

      <div class="cols">
        <History {goal} {rows} {numbers} {today} {locale} {commands} />
        <Steps {engine} {commands} {goalId} today={todayDay} weekStart={prefs.weekStart} {zone} />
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
    margin-bottom: 0.875rem;
  }
  .topbar-right {
    display: flex;
    align-items: center;
    gap: 0.25rem;
  }
  .topbar-spacer {
    width: 4.5rem;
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

  /* Spike controls */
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
    width: 0.5625rem;
    height: 0.5625rem;
    border-radius: 999px;
    background: var(--goal-ink);
    flex: none;
  }
  .title {
    margin: 0;
    font-size: 18px;
    font-weight: 600;
    letter-spacing: -0.01em;
    line-height: 1.25;
  }
  .sub {
    color: var(--muted-foreground);
    font-size: 13px;
  }
  .now-lg {
    font-size: 36px;
    font-weight: 650;
    letter-spacing: -0.025em;
    line-height: 1;
    font-variant-numeric: tabular-nums;
  }
  .now-md {
    font-size: 30px;
    font-weight: 650;
    letter-spacing: -0.02em;
    line-height: 1;
    font-variant-numeric: tabular-nums;
  }
  .of-md {
    font-size: 15.5px;
    color: var(--muted-foreground);
    font-variant-numeric: tabular-nums;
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
    height: 1.4375rem;
    padding: 0 0.5625rem;
    border: 1px solid var(--pop-amber-border);
    border-radius: var(--radius-control);
    background: var(--pop-amber-surface);
    color: var(--pop-amber-ink);
    font-size: 12px;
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

  /* Unified Hero Card */
  .hero-card {
    border-radius: var(--radius-card);
    background: var(--card);
    box-shadow: var(--shadow);
    overflow: hidden;
  }
  .hero-visual {
    padding: 0.125rem 0.75rem 0.375rem;
  }

  /* =========================================================================
     VARIANT A · LEFT STACK
     ========================================================================= */
  .ha-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 1rem;
    padding: 1.25rem 1.375rem 0.875rem;
  }
  .ha-left {
    min-width: 0;
  }
  .ha-metric-row {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.5rem;
    margin-top: 0.5rem;
  }
  .sep {
    color: var(--muted-foreground);
    opacity: 0.55;
    font-size: 13px;
  }
  .ha-right {
    display: flex;
    align-items: center;
    padding-bottom: 2px;
  }

  /* =========================================================================
     VARIANT B · TITLE ABOVE CARD
     ========================================================================= */
  .hb-page-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 1rem;
    margin-bottom: 0.875rem;
  }
  .hb-id .sub {
    margin-top: 4px;
  }
  .hb-title {
    font-size: 24px;
    font-weight: 650;
    letter-spacing: -0.015em;
  }
  .hb-actions {
    display: flex;
    align-items: center;
  }
  .hb-card-bar {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 1rem;
    padding: 1.125rem 1.375rem 0.5rem;
  }
  .hb-figure {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.5rem;
  }
  .hb-pct {
    font-size: 22px;
    font-weight: 650;
    letter-spacing: -0.02em;
    color: var(--goal-ink);
    font-variant-numeric: tabular-nums;
  }

  /* =========================================================================
     VARIANT C · TWO-TIER CARD
     ========================================================================= */
  .hc-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.75rem 1rem 0.75rem 1.375rem;
    border-bottom: 1px solid var(--border);
  }
  .hc-id {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }
  .hc-title {
    font-size: 16px;
    font-weight: 600;
  }
  .hc-meta {
    font-size: 12.5px;
  }
  .hc-bottom {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 1rem 1.375rem 0.625rem;
  }
  .hc-figure {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.5rem;
  }

  /* Bottom columns */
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
    .topbar-spacer {
      display: none;
    }
  }
</style>
