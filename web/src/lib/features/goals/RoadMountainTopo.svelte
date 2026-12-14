<script lang="ts">
  import type { Goal } from "../../core/pb/todopia/sync/v1/entities_pb";
  import { formatCompact, progress } from "../../model/goal-math";
  import { monthYear } from "./page";
  import { planMark, roadPoint, roadStops } from "./road";

  // Variant 2 (Topo): Swiss topographic elevation profile. Linear-minimal instrumentation: altitude grid lines,
  // topographic contour rings etched inside the mountain relief, vertical drop lines for current progress and plan
  // pace, and diamond altitude waypoints.
  let {
    goal,
    value,
    from,
    plan,
    mascot,
    locale,
  }: {
    goal: Goal;
    value: number;
    from?: number;
    plan?: number;
    mascot?: string;
    locale: string;
  } = $props();

  const uid = $props.id();

  // Elevation profile climbing from base (56, 224) to summit (876, 56).
  const PROFILE =
    "M 56 224 C 138 222, 186 198, 256 184 C 322 171, 366 178, 434 154 C 504 129, 558 106, 632 108 C 702 110, 746 78, 808 68 C 842 62, 862 60, 876 56";

  // Closed mountain relief silhouette extending right of the summit to the right margin.
  const RELIEF = `${PROFILE} L 932 126 L 968 184 L 984 224 L 56 224 Z`;

  // Topographic contour lines nested inside the mountain relief (clipped to RELIEF).
  const CONTOURS = [
    "M 110 232 C 210 218, 286 202, 376 194 C 470 186, 562 150, 670 144 C 774 138, 842 104, 906 106 C 950 108, 976 164, 996 228",
    "M 218 232 C 322 216, 408 206, 502 184 C 594 162, 672 162, 760 140 C 832 122, 876 116, 926 146 C 958 166, 976 200, 990 232",
    "M 346 232 C 446 218, 526 202, 616 186 C 706 170, 774 164, 842 146 C 888 134, 922 156, 956 232",
    "M 498 232 C 588 214, 668 204, 746 188 C 814 174, 864 166, 904 192 C 924 204, 936 220, 944 232",
    "M 664 232 C 736 216, 796 204, 846 196 C 878 191, 900 206, 916 232",
    "M 768 104 C 814 90, 856 80, 886 84 C 908 88, 924 114, 940 148",
  ];

  const GRID_LEVELS = [
    { y: 56, pct: "100%" },
    { y: 98, pct: "75%" },
    { y: 140, pct: "50%" },
    { y: 182, pct: "25%" },
  ];

  let path = $state<SVGPathElement>();
  const length = $derived(path?.getTotalLength() ?? 0);
  const at = (f: number) => (path ? roadPoint(path, f) : { x: 56, y: 224 });

  const p = $derived(Math.min(1, Math.max(0, progress(goal, value))));
  const stops = $derived(roadStops(goal, value));
  const fromAt = $derived(from === undefined ? undefined : progress(goal, from));
  const planAt = $derived(planMark(goal, value, plan));
  const me = $derived(at(p));
  const start = $derived(at(0));
  const label = $derived(formatCompact(value, goal.prefix, locale));
  const deadline = $derived(goal.deadline === "" ? "" : monthYear(goal.deadline));

  const pillWidth = $derived(Math.max(36, 18 + label.length * 8.4));
  const pillDx = $derived.by(() => {
    const half = pillWidth / 2;
    if (me.x - half < 14) return 14 - (me.x - half);
    if (p > 0.9) return -28;
    if (me.x + half > 986) return 986 - (me.x + half);
    return 0;
  });
</script>

<svg
  class="topo"
  viewBox="0 0 1000 264"
  role="img"
  aria-label="Topographic elevation climb to {formatCompact(goal.targetValue, goal.prefix, locale)}"
>
  <defs>
    <clipPath id="{uid}-relief">
      <path d={RELIEF} />
    </clipPath>
    <clipPath id="{uid}-climbed">
      <rect x="0" y="0" width={Math.max(0, me.x)} height="224" />
    </clipPath>
    <linearGradient id="{uid}-area-done" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="var(--goal-ink)" stop-opacity="0.26" />
      <stop offset="85%" stop-color="var(--goal-ink)" stop-opacity="0.05" />
      <stop offset="100%" stop-color="var(--goal-ink)" stop-opacity="0" />
    </linearGradient>
    <linearGradient id="{uid}-area-rest" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="var(--foreground)" stop-opacity="0.06" />
      <stop offset="100%" stop-color="var(--foreground)" stop-opacity="0.01" />
    </linearGradient>
  </defs>

  <!-- Subtle elevation reference grid -->
  <g class="grid">
    {#each GRID_LEVELS as g (g.pct)}
      <line x1="48" y1={g.y} x2="944" y2={g.y} />
      <text class="tick anchor-end" x="988" y={g.y + 4}>{g.pct}</text>
    {/each}
  </g>

  <!-- Mountain relief fill (unclimbed base + climbed goal-tinted region) -->
  <path d={RELIEF} fill="url(#{uid}-area-rest)" />
  <path d={RELIEF} fill="url(#{uid}-area-done)" clip-path="url(#{uid}-climbed)" />

  <!-- Etched topographic contour lines inside the mountain relief -->
  <g clip-path="url(#{uid}-relief)">
    <g class="contours-rest">
      {#each CONTOURS as d, i (i)}
        <path {d} />
      {/each}
    </g>
    <g class="contours-done" clip-path="url(#{uid}-climbed)">
      {#each CONTOURS as d, i (i)}
        <path {d} />
      {/each}
    </g>
  </g>

  <!-- Right-side descent edge -->
  <path class="descent" d="M 876 56 L 932 126 L 968 184 L 984 224" />

  <!-- Baseline -->
  <line class="baseline" x1="48" y1="224" x2="984" y2="224" />

  <!-- Elevation profile line: dashed unclimbed + crisp climbed line -->
  <path class="rest" d={PROFILE} />
  <path class="done-glow" d={PROFILE} stroke-dasharray="{length * p} {length}" />
  <path class="done" d={PROFILE} bind:this={path} stroke-dasharray="{length * p} {length}" />

  <!-- Vertical drop line grounding the current position on the baseline -->
  <line class="me-drop" x1={me.x} y1={me.y + 4} x2={me.x} y2="224" />
  <circle class="me-foot" cx={me.x} cy="224" r="3" />

  <!-- Start coordinate -->
  <g class="start">
    <circle cx={start.x} cy={start.y} r="4.5" />
    <text class="cap anchor-start" x={start.x} y="246">{monthYear(goal.startDate)}</text>
  </g>

  <!-- Plan pace vertical rule (deadline goals) -->
  {#if planAt !== undefined && plan !== undefined}
    {@const q = at(planAt)}
    {@const nearStart = q.x < 100}
    <g class="plan" data-plan>
      <line class="plan-rule" x1={q.x} y1="42" x2={q.x} y2="224" />
      <circle cx={q.x} cy={q.y} r="6.5" />
      <text class="cap halo" class:anchor-start={nearStart} x={nearStart ? q.x - 4 : q.x} y="34">
        plan: {formatCompact(plan, goal.prefix, locale)}
      </text>
    </g>
  {/if}

  <!-- Milestones as diamond elevation waypoints + summit crown -->
  {#each stops as s (s.value)}
    {@const q = at(s.at)}
    <g
      class="stop"
      class:passed={s.passed}
      class:pop={fromAt !== undefined && s.passed && s.at > fromAt}
      data-stop={s.value}
      data-passed={s.passed || undefined}
    >
      {#if s.finish}
        <g transform="translate({q.x} {q.y})">
          <line class="pole" x1="0" y1="0" x2="0" y2="-34" />
          <path class="flag" d="M 1 -34 L 24 -27 L 1 -20 Z" />
          <polygon class="summit-tri" points="0,-6 6,5 -6,5" />
        </g>
        <text class="value summit-val halo anchor-start" x={q.x + 30} y={q.y - 23}>
          {formatCompact(s.value, goal.prefix, locale)}
        </text>
        {#if deadline}
          <text class="cap halo anchor-start" x={q.x + 30} y={q.y - 8}>{deadline}</text>
        {/if}
      {:else}
        <line class="stop-stem" x1={q.x} y1={q.y + 8} x2={q.x} y2="224" />
        <g transform="translate({q.x} {q.y})">
          <rect class="diamond" x="-6.5" y="-6.5" width="13" height="13" rx="2" transform="rotate(45)" />
          {#if s.passed}
            <path class="check" d="M -3 0.2 l 2.1 2.1 l 4.2 -4.6" />
          {/if}
        </g>
        {#if Math.hypot(q.x - me.x, q.y - me.y) > 36}
          <text class="value small" x={q.x} y="246">{formatCompact(s.value, goal.prefix, locale)}</text>
        {/if}
      {/if}
    </g>
  {/each}

  <!-- Current position: pulse beacon + mascot (or precision dot) + pill -->
  <g class="me" transform="translate({me.x} {me.y})" data-marker data-value={value} data-progress={p}>
    <circle class="beacon" r="12" />
    <circle class="node" r="5" />
    <g class="bob">
      {#if mascot}
        <image data-mascot="icon" href={mascot} x="-17" y="-42" width="34" height="34" />
      {:else}
        <circle data-mascot="dot" cy="-14" r="8" />
      {/if}
      <g class="pill" transform="translate({pillDx} -56)">
        <rect x={-pillWidth / 2} y="-12" width={pillWidth} height="22" rx="11" />
        <text y="3">{label}</text>
      </g>
    </g>
  </g>
</svg>

<style>
  .topo {
    display: block;
    width: 100%;
    height: auto;
    overflow: visible;
    font-variant-numeric: tabular-nums;
  }

  .grid line {
    stroke: var(--border);
    stroke-width: 1;
    stroke-dasharray: 2 5;
    opacity: 0.65;
  }
  .tick {
    font-size: 10.5px;
    fill: var(--muted-foreground);
    opacity: 0.65;
  }

  .contours-rest path {
    fill: none;
    stroke: var(--border);
    stroke-width: 1.1;
    opacity: 0.72;
  }
  .contours-done path {
    fill: none;
    stroke: var(--goal-ink);
    stroke-width: 1.25;
    opacity: 0.36;
  }

  .descent {
    fill: none;
    stroke: var(--border);
    stroke-width: 1.5;
    stroke-dasharray: 3 5;
    opacity: 0.7;
  }

  .baseline {
    stroke: var(--border);
    stroke-width: 1.25;
  }

  .rest {
    fill: none;
    stroke: color-mix(in oklab, var(--foreground) 24%, transparent);
    stroke-width: 2.5;
    stroke-dasharray: 5 6;
    stroke-linecap: round;
  }
  .done-glow {
    fill: none;
    stroke: var(--goal-ink);
    stroke-width: 11;
    stroke-linecap: round;
    opacity: 0.16;
  }
  .done {
    fill: none;
    stroke: var(--goal-ink);
    stroke-width: 4;
    stroke-linecap: round;
  }

  .me-drop {
    stroke: var(--goal-ink);
    stroke-width: 1.25;
    stroke-dasharray: 2 4;
    opacity: 0.6;
  }
  .me-foot {
    fill: var(--goal-ink);
  }

  .start circle {
    fill: var(--goal-ink);
    stroke: var(--card);
    stroke-width: 2;
  }

  .stop-stem {
    stroke: var(--border);
    stroke-width: 1;
    stroke-dasharray: 2 3;
  }
  .passed .stop-stem {
    stroke: color-mix(in oklab, var(--goal-ink) 45%, transparent);
  }
  .diamond {
    fill: var(--card);
    stroke: var(--muted-foreground);
    stroke-width: 2;
  }
  .passed .diamond {
    fill: var(--goal-ink);
    stroke: var(--goal-ink);
  }
  .check {
    fill: none;
    stroke: var(--card);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .pole {
    stroke: var(--foreground);
    stroke-width: 2.2;
    stroke-linecap: round;
  }
  .flag {
    fill: var(--card);
    stroke: var(--foreground);
    stroke-width: 1.75;
    stroke-linejoin: round;
  }
  .passed .flag {
    fill: var(--goal-ink);
    stroke: var(--goal-ink);
  }
  .summit-tri {
    fill: var(--card);
    stroke: var(--foreground);
    stroke-width: 2;
    stroke-linejoin: round;
  }
  .passed .summit-tri {
    fill: var(--goal-ink);
    stroke: var(--goal-ink);
  }

  .plan-rule {
    stroke: var(--muted-foreground);
    stroke-width: 1.25;
    stroke-dasharray: 4 4;
    opacity: 0.65;
  }
  .plan circle {
    fill: var(--card);
    stroke: var(--muted-foreground);
    stroke-width: 2;
    stroke-dasharray: 3 2.5;
  }

  text {
    fill: var(--foreground);
    text-anchor: middle;
  }
  .anchor-start {
    text-anchor: start;
  }
  .anchor-end {
    text-anchor: end;
  }
  .halo {
    paint-order: stroke;
    stroke: var(--card);
    stroke-width: 4px;
    stroke-linejoin: round;
  }
  .value {
    font-size: 14px;
    font-weight: 600;
  }
  .summit-val {
    font-size: 15px;
  }
  .small {
    font-size: 12.5px;
    fill: var(--muted-foreground);
  }
  .passed .small {
    fill: var(--foreground);
  }
  .cap {
    font-size: 11.5px;
    fill: var(--muted-foreground);
  }

  .beacon {
    fill: var(--goal-ink);
    opacity: 0.16;
  }
  .node {
    fill: var(--goal-ink);
    stroke: var(--card);
    stroke-width: 2.5;
  }
  [data-mascot="icon"] {
    filter: drop-shadow(0 3px 6px oklch(0 0 0 / 0.22));
  }
  [data-mascot="dot"] {
    fill: var(--goal-ink);
    stroke: var(--card);
    stroke-width: 3;
  }
  .bob {
    animation: bob 2.6s ease-in-out infinite;
  }
  @keyframes bob {
    50% {
      transform: translateY(-2.5px);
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
    font-weight: 650;
  }

  @media (prefers-reduced-motion: reduce) {
    .pop,
    .bob {
      animation: none;
    }
  }
</style>
