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
  import { themeMascotIconUrl } from "../../ui/themes/catalog";
  import Celebration from "./Celebration.svelte";
  import History from "./History.svelte";
  import LogPopover from "./LogPopover.svelte";
  import Numbers from "./Numbers.svelte";
  import { fullDate, logHint, numberCards, statusText } from "./page";
  import Road from "./Road.svelte";
  // SPIKE (branch spike/goals-mountain): mountain visualization variants.
  import RoadMountain from "./RoadMountain.svelte";
  import RoadMountainRidge from "./RoadMountainRidge.svelte";
  import RoadMountainSwitchback from "./RoadMountainSwitchback.svelte";
  import RoadMountainTopo from "./RoadMountainTopo.svelte";
  import Steps from "./Steps.svelte";

  // The goal page (goals spec §6.2-§6.5) in the calendar's area, mounted by `GoalHost` while its goal is live: the
  // header (title, start, the current value, the status, Log progress), the road, the three numbers, the history and
  // the steps. Logging (the popover, `goal.log`) moves the road's marker from the old value to the new one (~1.1 s,
  // ease-out; none under reduced motion) while the page's numbers already show the committed store; passing a
  // milestone or the target then celebrates the furthest one passed. The settings come from `preferences(engine,
  // userId)`: the mascot (the theme's icon, or a dot), the celebrations, the completion sound (`fanfare`, the shell's).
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

  // SPIKE (branch spike/goals-mountain): variant switcher and optional progress scrubber.
  type RoadKind = "ridge" | "topo" | "switchback" | "mountain-v0" | "now";
  const ROAD_KINDS: [RoadKind, string][] = [
    ["ridge", "Ridge"],
    ["topo", "Topo"],
    ["switchback", "Switchback"],
    ["mountain-v0", "Mountain v0"],
    ["now", "Current"],
  ];
  function initialRoadKind(): RoadKind {
    try {
      const saved = localStorage.getItem("tp.xp.mountain");
      if (ROAD_KINDS.some(([k]) => k === saved)) return saved as RoadKind;
    } catch {
      // Ignore storage access failures in private browsing.
    }
    return "ridge";
  }
  let roadKind = $state<RoadKind>(initialRoadKind());
  function setRoadKind(v: RoadKind) {
    roadKind = v;
    try {
      localStorage.setItem("tp.xp.mountain", v);
    } catch {
      // Ignore storage access failures in private browsing.
    }
  }
  // Optional 0..100 preview scrubber override; undefined uses the live goal value.
  let previewPct = $state<number | undefined>(undefined);

  // A travel along the road after a log: the value it shows now and where it started; undefined at rest.
  let travel = $state<{ from: number; value: number }>();
  const shown = $derived.by(() => {
    if (previewPct !== undefined && goal !== undefined) {
      return goal.startValue + (goal.targetValue - goal.startValue) * (previewPct / 100);
    }
    return travel?.value ?? numbers?.current ?? 0;
  });
  let celebration = $state<{ heading: string; value: string; detail: string; motion: boolean }>();
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  });

  let logOpen = $state(false);
  let logButton = $state<HTMLButtonElement>();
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
</script>

{#if goal && numbers}
  <section class="goal-page" aria-labelledby="goal-page-title" style:--goal-ink="var(--pop-{hue}-ink)" style:--goal-surface="var(--pop-{hue}-surface)">
    <button type="button" class="back" aria-label="Back to calendar" onclick={() => commands.run("goal.close")}>← Calendar</button>
    <header class="head">
      <div class="where">
        <h1 id="goal-page-title" class="title">{goal.title}</h1>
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

    <div class="road-panel">
      <!-- SPIKE (branch spike/goals-mountain): variant switcher + preview progress scrubber. -->
      <div class="xp-bar">
        <div class="xp" role="tablist" aria-label="Mountain visualization variants">
          {#each ROAD_KINDS as [v, name] (v)}
            <button type="button" role="tab" aria-selected={roadKind === v} class:on={roadKind === v} onclick={() => setRoadKind(v)}>
              {name}
            </button>
          {/each}
        </div>
        <div class="xp-preview">
          <label class="xp-scrub">
            <span>Preview</span>
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              value={previewPct ?? Math.round(progress(goal, shown) * 100)}
              oninput={(e) => (previewPct = Number(e.currentTarget.value))}
            />
            <span class="xp-pct">{previewPct ?? Math.round(progress(goal, shown) * 100)}%</span>
          </label>
          {#if previewPct !== undefined}
            <button type="button" class="xp-reset" onclick={() => (previewPct = undefined)}>Live</button>
          {/if}
        </div>
      </div>

      {#if roadKind === "ridge"}
        <RoadMountainRidge {goal} value={shown} from={travel?.from} plan={numbers.plan} {mascot} {locale} />
      {:else if roadKind === "topo"}
        <RoadMountainTopo {goal} value={shown} from={travel?.from} plan={numbers.plan} {mascot} {locale} />
      {:else if roadKind === "switchback"}
        <RoadMountainSwitchback {goal} value={shown} from={travel?.from} plan={numbers.plan} {mascot} {locale} />
      {:else if roadKind === "mountain-v0"}
        <RoadMountain {goal} value={shown} {mascot} {locale} />
      {:else}
        <Road {goal} value={shown} from={travel?.from} plan={numbers.plan} {mascot} {locale} />
      {/if}
    </div>

    <div class="numbers-row"><Numbers cards={numberCards(goal, numbers, locale)} /></div>

    <div class="cols">
      <History {goal} {rows} {numbers} {today} {locale} {commands} />
      <Steps {engine} {commands} {goalId} today={todayDay} weekStart={prefs.weekStart} {zone} />
    </div>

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
    padding: var(--space-2) 1.75rem 3.75rem;
    background: var(--background);
    color: var(--foreground);
  }
  /* The page's column: each row is the page's own element (a child component's root would not match a scoped rule). */
  .head,
  .road-panel,
  .numbers-row,
  .cols {
    max-width: 62.5rem;
    margin-inline: auto;
  }
  .back {
    padding: var(--space-1) var(--space-2);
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
  p {
    margin: 0;
  }
  .title {
    margin: 0 0 var(--space-1);
    font-size: 26px;
    font-weight: 650;
    letter-spacing: -0.01em;
  }
  .sub,
  .of {
    color: var(--muted-foreground);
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
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    margin-bottom: 6px;
  }
  .status {
    display: inline-flex;
    align-items: center;
    height: 1.75rem;
    padding: 0 var(--space-3);
    border: 1px solid var(--pop-amber-border);
    border-radius: var(--radius-control);
    background: var(--pop-amber-surface);
    color: var(--pop-amber-ink);
    font-size: 14px;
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
    font-weight: 550;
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
  .road-panel {
    position: relative;
    margin-top: 1.25rem;
    padding: 0.625rem 0.625rem 0.375rem;
    border-radius: var(--radius-card);
    background: var(--card);
    box-shadow: var(--shadow);
  }
  .xp-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin-bottom: 0.375rem;
  }
  .xp {
    display: flex;
    flex-wrap: wrap;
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
  .xp-preview {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 12px;
    color: var(--muted-foreground);
  }
  .xp-scrub {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    font-variant-numeric: tabular-nums;
  }
  .xp-scrub input[type="range"] {
    width: 6rem;
    accent-color: var(--goal-ink);
  }
  .xp-pct {
    min-width: 2.25rem;
    text-align: right;
  }
  .xp-reset {
    padding: 2px 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: transparent;
    color: var(--foreground);
    font: inherit;
    font-size: 11px;
    cursor: pointer;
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
  @media (max-width: 767px) {
    .goal-page {
      padding-inline: var(--space-4);
    }
    .cols {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
