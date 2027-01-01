<script lang="ts">
  import { t as tr } from "../../core/i18n";
  import type { Goal, GoalCheckin, Task } from "../../core/pb/todopia/sync/v1/entities_pb";
  import { isoOfEpochDay, wallClock } from "../../core/time";
  import { formatCompact, progress } from "../../model/goal-math";
  import { completedMs, dayMonth, monthYear } from "./page";
  import { planMark, roadPoint, roadStops, valueOnDay } from "./road";

  interface PlacedStep {
    task: Task;
    x: number;
    y: number;
    dateLabel: string;
    valueLabel: string;
  }

  // The road (goals spec §6.2): one rising line from the start to the target's flag (with the deadline's month), its
  // left end under the page's title, nothing drawn around it (owner 2026-12-15: no sky, sun or ranges) but a wash of the
  // goal's colour under it, strong under the walked part. The walked part is the line in the goal's colour, the rest
  // dashed. The milestones are camps, rings on the line (`data-stop` the value, `data-passed`), the plan a dashed
  // beacon (`data-plan`, hidden within 1.5 % of the user), the user the marker (`data-marker`, `data-value`,
  // `data-progress`; the theme's mascot over its point on a short stem, or a dot), with a pill of the compact value
  // only while it travels (`from`); a stop passed since `from` (a travel's start) pops. The goal's done steps are
  // stones: each sits where the goal's value stood on the day it was done (the latest check-in on or before it; several
  // at one value fan out), always on the walked part. A stone is a pointer shortcut to its step (hover lights it and
  // its row in the steps, a click opens it); the keyboard reaches the same steps in the steps list, so the stones stay
  // out of the tab order and the picture stays one image.
  let {
    goal,
    value,
    from,
    plan,
    mascot,
    locale,
    doneSteps = [],
    checkins = [],
    zone = "UTC",
    highlightedId,
    onhover,
    onopen,
  }: {
    goal: Goal;
    value: number;
    from?: number;
    plan?: number;
    mascot?: string;
    locale: string;
    /** Completed tasks linked to this goal, chronological oldest first. */
    doneSteps?: Task[];
    /** Goal check-ins by date (anchors each completed task to the goal's state when it was finished). */
    checkins?: GoalCheckin[];
    zone?: string;
    highlightedId?: string;
    onhover?: (id: string | undefined) => void;
    onopen?: (id: string) => void;
  } = $props();

  const uid = $props.id();
  const MAX_DONE_STONES = 24;

  const TRAIL =
    "M 62 224 C 128 219.9, 174 200.9, 242 195.4 C 304 190.7, 344 198.2, 408 183.2 C 476 166.9, 524 149.2, 594 150.6 C 664 151.9, 712 131.5, 780 126.1 C 824 122.7, 854 120.6, 876 116.6";
  // The ground under the trail: a soft wash of the goal's colour that fades out downward and at the edges.
  const UNDER = `${TRAIL} L 948 157.4 L 1000 184.6 L 1000 236 L 0 236 L 0 228 Z`;

  let path = $state<SVGPathElement>();
  const length = $derived(path?.getTotalLength() ?? 0);
  const at = (f: number) => (path ? roadPoint(path, f) : { x: 62, y: 224 });

  const p = $derived(Math.min(1, Math.max(0, progress(goal, value))));
  const stops = $derived(roadStops(goal, value));
  const nextStopValue = $derived(stops.find((s) => !s.passed)?.value);
  const fromAt = $derived(from === undefined ? undefined : progress(goal, from));
  const planAt = $derived(planMark(goal, value, plan));
  const me = $derived(at(p));
  const start = $derived(at(0));
  /** Step aside from the summit flagpole as the climber arrives so both the mascot and flag stay clear. */
  const mascotDx = $derived(-18 * Math.min(1, Math.max(0, (p - 0.94) / 0.05)));
  const label = $derived(formatCompact(value, goal.prefix, locale));
  const deadline = $derived(goal.deadline === "" ? "" : monthYear(goal.deadline));

  const pillWidth = $derived(Math.max(36, 18 + label.length * 8.4));
  const pillDx = $derived.by(() => {
    const half = pillWidth / 2;
    if (me.x - half < 60) return 60 - (me.x - half);
    if (p > 0.9) return -28;
    if (me.x + half > 988) return 988 - (me.x + half);
    return 0;
  });

  function taskCompletedIso(t: Task): string {
    if (t.completedAt === undefined) return "";
    return isoOfEpochDay(wallClock(completedMs(t.completedAt), zone).day);
  }

  function truncate(text: string, max: number): string {
    const clean = text.trim();
    return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
  }

  /** Nudge a stone just past a milestone tent center so it stays visible and clickable right beside the camp. */
  function dodgeStops(f: number, stopFracs: number[], minF: number, maxF: number): number {
    let out = f;
    for (const sf of stopFracs) {
      const diff = out - sf;
      if (Math.abs(diff) < 0.017) {
        out = sf + (diff >= 0 ? 0.019 : -0.019);
      }
    }
    return Math.min(maxF, Math.max(minF, out));
  }

  /** The goal's value on the day a step was done; a step without its completion stamp yet (just done here) is now's. */
  const valueOnDate = (iso: string) => (iso === "" ? value : valueOnDay(goal, checkins, iso));

  const visibleDone = $derived(doneSteps.slice(-MAX_DONE_STONES));

  const placedSteps = $derived.by((): PlacedStep[] => {
    if (!path) return [];
    const milestoneFracs = stops.filter((s) => !s.finish).map((s) => s.at);
    const out: PlacedStep[] = [];

    // 1. Done steps anchored to the goal's metric progress at completion.
    // Tasks completed at the exact same progress cluster tightly around their true anchor so every stone stays legible.
    const clusters: { anchor: number; items: { task: Task; iso: string; val: number }[] }[] = [];
    for (const t of visibleDone) {
      const iso = taskCompletedIso(t);
      const val = valueOnDate(iso);
      const anchor = Math.min(0.97, Math.max(0.015, progress(goal, val)));
      const hit = clusters.find((c) => Math.abs(c.anchor - anchor) < 0.014);
      if (hit) hit.items.push({ task: t, iso, val });
      else clusters.push({ anchor, items: [{ task: t, iso, val }] });
    }

    const SPREAD = 0.03;
    for (const c of clusters) {
      const n = c.items.length;
      c.items.forEach((item, idx) => {
        // A stone belongs to the walked part: a cluster that would reach the marker (steps done at today's value) trails
        // back from it instead, evenly, so none sits under the mascot or ahead of it on the unwalked line.
        const reach = c.anchor + ((n - 1) / 2) * SPREAD;
        const trailing = p > 0.05 && reach > p - 0.04;
        const offset = c.anchor < 0.04 ? idx * SPREAD : (idx - (n - 1) / 2) * SPREAD;
        const rawF = trailing ? Math.max(0.018, p - 0.045 - (n - 1 - idx) * SPREAD) : Math.min(0.975, Math.max(0.018, c.anchor + offset));
        const f = dodgeStops(rawF, milestoneFracs, 0.018, 0.975);
        const pt = at(f);
        out.push({
          task: item.task,
          x: pt.x,
          y: pt.y,
          dateLabel: item.iso ? dayMonth(item.iso) : "",
          valueLabel: formatCompact(item.val, goal.prefix, locale),
        });
      });
    }

    return out;
  });

  const activeStep = $derived(highlightedId === undefined ? undefined : placedSteps.find((s) => s.task.id === highlightedId));

  function calloutGeometry(step: PlacedStep) {
    const meta = [step.valueLabel, step.dateLabel].filter(Boolean).join(" · ");
    const text = `✓ ${truncate(step.task.title, 24)}${meta ? ` · ${meta}` : ""}`;
    const width = Math.max(72, Math.min(280, 22 + text.length * 6.7));
    const cx = Math.min(986 - width / 2, Math.max(60 + width / 2, step.x));
    // Always float above the stone so it never hides the dot or milestone labels below the curve;
    // when near the mascot, lift clear of the mascot's head (`.ridge` has `overflow: visible`).
    const nearMascot = mascot !== undefined && Math.abs(step.x - (me.x + mascotDx)) < 58 && Math.abs(step.y - me.y) < 42;
    const cy = nearMascot ? Math.min(step.y - 30, me.y - 54) : step.y - 30;
    return { text, width, cx, cy };
  }
</script>

<svg
  class="ridge"
  viewBox="58 78 942 164"
  role="img"
  aria-label={tr("Road to {value}", { value: formatCompact(goal.targetValue, goal.prefix, locale) })}
>
  <defs>
    <linearGradient id="{uid}-edges" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="white" stop-opacity="1" />
      <stop offset="91%" stop-color="white" stop-opacity="1" />
      <stop offset="100%" stop-color="white" stop-opacity="0" />
    </linearGradient>
    <linearGradient id="{uid}-floor" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="black" stop-opacity="0" />
      <stop offset="100%" stop-color="black" stop-opacity="1" />
    </linearGradient>
    <mask id="{uid}-fade" maskUnits="userSpaceOnUse" x="0" y="0" width="1000" height="240">
      <rect x="0" y="0" width="1000" height="240" fill="url(#{uid}-edges)" />
      <rect x="0" y="204" width="1000" height="36" fill="url(#{uid}-floor)" />
    </mask>
    <linearGradient id="{uid}-walked-edge" gradientUnits="userSpaceOnUse" x1={me.x - 24} y1="0" x2={me.x + 12} y2="0">
      <stop offset="0%" stop-color="white" stop-opacity="1" />
      <stop offset="100%" stop-color="white" stop-opacity="0" />
    </linearGradient>
    <mask id="{uid}-walked" maskUnits="userSpaceOnUse" x="0" y="0" width="1000" height="240">
      {#if p >= 1}
        <rect x="0" y="0" width="1000" height="240" fill="white" />
      {:else if p > 0}
        <rect x="62" y="0" width="938" height="240" fill="url(#{uid}-walked-edge)" />
      {/if}
    </mask>
    <linearGradient id="{uid}-under" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" class="under-top" />
      <stop offset="100%" class="under-bottom" />
    </linearGradient>
    <linearGradient id="{uid}-walked-under" gradientUnits="userSpaceOnUse" x1="0" y1={Math.min(me.y - 10, 175)} x2="0" y2="236">
      <stop offset="0%" class="walked-top" />
      <stop offset="60%" class="walked-mid" />
      <stop offset="100%" class="under-bottom" />
    </linearGradient>
  </defs>

  <!-- The wash: a clear goal-tinted glow under what is walked, a whisper-quiet silhouette under what is left. -->
  <g mask="url(#{uid}-fade)">
    <path class="ahead-wash" d={UNDER} fill="url(#{uid}-under)" />
    <g mask="url(#{uid}-walked)">
      <path d={UNDER} fill="url(#{uid}-walked-under)" />
    </g>
  </g>

  <!-- Trail -->
  <path class="rest" d={TRAIL} />
  <path class="done" d={TRAIL} bind:this={path} stroke-dasharray="{length * p} {length}" />

  <!-- Start camp + quiet steps summary when steps exist -->
  <g class="start">
    <circle cx={start.x} cy={start.y} r="3" />
  </g>

  <!-- Plan pace beacon -->
  {#if planAt !== undefined && plan !== undefined}
    {@const q = at(planAt)}
    {@const nearStart = q.x < 120}
    <g class="plan" data-plan>
      <line class="plan-stem" x1={q.x} y1={q.y - 6.5} x2={q.x} y2={q.y - 22} />
      <circle cx={q.x} cy={q.y} r="5" />
      <text class="cap halo" class:anchor-start={nearStart} x={nearStart ? q.x - 4 : q.x} y={q.y - 27}>
        {tr("plan: {value}", { value: formatCompact(plan, goal.prefix, locale) })}
      </text>
    </g>
  {/if}

  <!-- Milestones as alpine camps & summit flag -->
  {#each stops as s (s.value)}
    {@const q = at(s.at)}
    {@const isNext = s.value === nextStopValue}
    <g
      class="stop"
      class:passed={s.passed}
      class:next={isNext}
      class:pop={fromAt !== undefined && s.passed && s.at > fromAt}
      data-stop={s.value}
      data-passed={s.passed || undefined}
    >
      {#if s.finish}
        <g transform="translate({q.x} {q.y})">
          <line class="pole" x1="0" y1="0" x2="0" y2="-30" />
          <path class="flag" d="M 0.75 -30 L 18 -25 L 0.75 -20 Z" />
          <circle class="foot" r="3.5" />
        </g>
        <text class="value halo anchor-start" x={q.x + 24} y={q.y - 21}>
          {formatCompact(s.value, goal.prefix, locale)}
        </text>
        {#if deadline}
          <text class="cap halo anchor-start" x={q.x + 24} y={q.y - 6}>{deadline}</text>
        {/if}
      {:else}
        <g class="camp" transform="translate({q.x} {q.y})">
          <circle class="camp-dot" r="4.5" />
        </g>
        {#if from === undefined || Math.hypot(q.x - me.x, q.y - me.y) > 42}
          <text class="value small halo" x={q.x} y={q.y + 22}>{formatCompact(s.value, goal.prefix, locale)}</text>
        {/if}
      {/if}
    </g>
  {/each}

  <!-- State-anchored stepping stones on the ridge -->
  {#if placedSteps.length > 0}
    <g class="steps-layer">
      {#each placedSteps as st (st.task.id)}
        {@const active = highlightedId === st.task.id}
        <!-- A pointer shortcut: the steps list is the keyboard's way to the same step (see the header). -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <g
          class="step-marker"
          class:active
          data-step-marker={st.task.id}
          data-step-done
          transform="translate({st.x} {st.y})"
          onmouseenter={() => onhover?.(st.task.id)}
          onmouseleave={() => onhover?.(undefined)}
          onclick={() => onopen?.(st.task.id)}
        >
          <circle class="hit" r="11" />
          {#if active}
            <circle class="step-halo" r="9.5" />
          {/if}
          <circle class="stone-done" r={active ? 3.5 : 2} />
        </g>
      {/each}
    </g>
  {/if}

  <!-- Climber (mascot or dot) + value pill -->
  <g class="me" transform="translate({me.x} {me.y})" data-marker data-value={value} data-progress={p}>
    {#if mascot}
      <!-- The mascot floats over its point on the line, on a short stem (stepping aside from the summit flagpole at 100%). -->
      <line class="stem" x1={mascotDx} y1={mascotDx < -6 ? 0 : -4} x2={mascotDx} y2="-9" />
      {#if p < 1}<circle class="point" r="3" />{/if}
    {/if}
    <g class="bob">
      {#if mascot}
        <image data-mascot="icon" href={mascot} x={-11.5 + mascotDx} y="-32" width="23" height="23" />
      {:else}
        <circle data-mascot="dot" r="5" />
      {/if}
      {#if from !== undefined}
        <g class="pill" transform="translate({pillDx} -48)">
          <rect x={-pillWidth / 2} y="-12" width={pillWidth} height="22" rx="11" />
          <text y="3">{label}</text>
        </g>
      {/if}
    </g>
  </g>

  <!-- Active hover/focus tooltip -->
  {#if activeStep}
    {@const g = calloutGeometry(activeStep)}
    <g class="callout active" pointer-events="none">
      <line class="callout-stem" x1={activeStep.x} y1={activeStep.y - 7} x2={activeStep.x} y2={g.cy + 13} />
      <rect x={g.cx - g.width / 2} y={g.cy - 13} width={g.width} height="25" rx="7" />
      <text x={g.cx} y={g.cy + 3.5}>{g.text}</text>
    </g>
  {/if}
</svg>

<style>
  .ridge {
    display: block;
    width: 100%;
    height: auto;
    overflow: visible;
    font-variant-numeric: tabular-nums;
  }

  .under-top {
    stop-color: color-mix(in oklab, var(--foreground) 7%, transparent);
  }
  .walked-top {
    stop-color: color-mix(in oklab, var(--goal-ink) 32%, transparent);
  }
  .walked-mid {
    stop-color: color-mix(in oklab, var(--goal-ink) 12%, transparent);
  }
  .under-bottom {
    stop-color: transparent;
  }

  .rest {
    fill: none;
    stroke: color-mix(in oklab, var(--foreground) 26%, transparent);
    stroke-width: 1.5;
    stroke-dasharray: 3 6;
    stroke-linecap: round;
  }
  path.done {
    fill: none;
    stroke: var(--goal-ink);
    stroke-width: 2;
    stroke-linecap: round;
  }

  .start circle {
    fill: var(--goal-ink);
  }

  text {
    fill: var(--foreground);
    text-anchor: middle;
  }
  .anchor-start {
    text-anchor: start;
  }
  .halo {
    paint-order: stroke;
    stroke: var(--background);
    stroke-width: 4px;
    stroke-linejoin: round;
  }
  .value {
    font-size: 13px;
    font-weight: 600;
  }
  .small {
    font-size: 12px;
    font-weight: 500;
    fill: var(--muted-foreground);
  }
  .cap {
    font-size: 12px;
    fill: var(--muted-foreground);
  }

  .camp-dot {
    fill: var(--background);
    stroke: color-mix(in oklab, var(--foreground) 45%, var(--background));
    stroke-width: 1.5;
  }
  .passed .camp-dot {
    fill: var(--goal-ink);
    stroke: var(--background);
  }
  .passed .small {
    fill: var(--foreground);
  }
  .next .camp-dot {
    stroke: var(--goal-ink);
  }
  .pole {
    stroke: var(--foreground);
    stroke-width: 1.5;
    stroke-linecap: round;
  }
  .flag {
    fill: var(--background);
    stroke: var(--foreground);
    stroke-width: 1.5;
    stroke-linejoin: round;
  }
  .passed .flag {
    fill: var(--goal-ink);
    stroke: var(--goal-ink);
  }
  .foot {
    fill: var(--background);
    stroke: var(--foreground);
    stroke-width: 1.5;
  }
  .passed .foot {
    fill: var(--goal-ink);
    stroke: var(--card);
  }

  .plan-stem {
    stroke: var(--muted-foreground);
    stroke-width: 1;
    stroke-dasharray: 2 3;
    opacity: 0.55;
  }
  .plan circle {
    fill: var(--background);
    stroke: color-mix(in oklab, var(--muted-foreground) 72%, transparent);
    stroke-width: 1.35;
    stroke-dasharray: 2.5 2;
  }

  .step-marker {
    cursor: var(--cursor-hand);
  }
  .hit {
    fill: transparent;
    stroke: none;
  }
  .step-halo {
    fill: var(--goal-ink);
    opacity: 0.28;
  }
  .stone-done {
    fill: var(--goal-ink);
    stroke: var(--background);
    stroke-width: 1;
  }
  .step-marker.active .stone-done {
    fill: var(--foreground);
  }
  .callout-stem {
    stroke: var(--border);
    stroke-width: 1.25;
  }
  .callout rect {
    fill: var(--popover);
    stroke: color-mix(in oklab, var(--goal-ink) 38%, var(--border));
    stroke-width: 1;
    filter: drop-shadow(0 3px 8px oklch(0 0 0 / 0.22));
  }
  .callout text {
    fill: var(--popover-foreground);
    font-size: 12px;
    font-weight: 500;
  }

  .stem {
    stroke: color-mix(in oklab, var(--foreground) 45%, transparent);
    stroke-width: 1;
    stroke-linecap: round;
  }
  .point {
    fill: var(--goal-ink);
    stroke: var(--background);
    stroke-width: 1.5;
  }
  [data-mascot="icon"] {
    filter: saturate(0.78);
  }
  [data-mascot="dot"] {
    fill: var(--goal-ink);
    stroke: var(--background);
    stroke-width: 1.5;
  }
  .bob {
    animation: bob 2.6s ease-in-out infinite;
  }
  @keyframes bob {
    50% {
      transform: translateY(-3px);
    }
  }
  .pop {
    animation: pop 0.6s var(--ease-out);
    transform-box: fill-box;
    transform-origin: center;
  }
  @keyframes pop {
    40% {
      transform: scale(1.4);
    }
  }

  .pill rect {
    fill: var(--primary);
  }
  .pill text {
    fill: var(--primary-foreground);
    font-size: 13px;
    font-weight: 600;
  }

  @media (prefers-reduced-motion: reduce) {
    .pop,
    .bob {
      animation: none;
    }
  }
</style>
