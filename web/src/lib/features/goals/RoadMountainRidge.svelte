<script lang="ts">
  import type { Goal } from "../../core/pb/todopia/sync/v1/entities_pb";
  import { formatCompact, progress } from "../../model/goal-math";
  import { monthYear } from "./page";
  import { planMark, roadPoint, roadStops } from "./road";

  // Variant 1 (Ridge): panoramic left-to-right alpine traverse. Uses the full 4:1 card width so every horizontal step
  // is also visible elevation gain; faceted sunlit/shadowed peaks, dynamic sky/sun light, atmospheric valley mist, and
  // base camps with clear contrast halos.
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

  // Monotonic left-to-right climb along the foreground ridge, ending at the summit (876, 66) with 124 px of headroom on
  // the right for the flag, target value and deadline.
  const TRAIL =
    "M 62 224 C 128 218, 174 190, 242 182 C 304 175, 344 186, 408 164 C 476 140, 524 114, 594 116 C 664 118, 712 88, 780 80 C 824 75, 854 72, 876 66";

  // Foreground mountain silhouette following the exact climb ridge, descending on the right flank to the frame edge.
  const FORE_MASS = `${TRAIL} L 948 126 L 1000 166 L 1000 236 L 0 236 L 0 228 Z`;

  // Shaded right-facing facets carved onto the foreground ridge peaks for crisp 3D alpine depth.
  const FORE_SHADE_MAIN = "M 876 66 L 892 114 L 916 154 L 944 236 L 1000 236 L 1000 166 L 948 126 Z";
  const FORE_SHADE_MID = "M 594 116 L 618 156 L 656 196 L 688 236 L 636 236 L 604 182 Z";
  const FORE_SHADE_LOW = "M 242 182 L 266 208 L 298 236 L 262 236 Z";

  // Summit snowcap split into sunlit left face and shaded right face, hugging both slopes cleanly.
  const SNOW_LIT = "M 876 66 L 818 76 L 838 92 L 854 84 L 868 96 L 882 88 Z";
  const SNOW_SHADE = "M 876 66 L 882 88 L 896 96 L 912 88 L 932 112 L 914 96 Z";

  // Distant layered mountain ranges for panoramic atmospheric depth.
  const FAR_RANGE =
    "M 0 236 L 0 184 L 98 136 L 172 164 L 288 104 L 386 152 L 502 84 L 618 138 L 742 64 L 840 122 L 938 82 L 1000 126 L 1000 236 Z";
  const MID_RANGE =
    "M 0 236 L 0 202 L 138 152 L 236 186 L 352 128 L 468 170 L 580 102 L 692 148 L 802 92 L 908 148 L 1000 120 L 1000 236 Z";
  const MID_SHADE =
    "M 352 128 L 380 170 L 424 236 L 468 170 Z M 580 102 L 616 154 L 664 236 L 692 148 Z M 802 92 L 842 148 L 884 236 L 908 148 Z";

  // Decorative alpine stars (dark mode, low progress) and subtle clouds (high progress / light mode).
  const STARS = [
    { x: 92, y: 34, r: 1.3 },
    { x: 186, y: 24, r: 1.1 },
    { x: 312, y: 42, r: 1.4 },
    { x: 438, y: 26, r: 1.0 },
    { x: 562, y: 36, r: 1.3 },
    { x: 676, y: 22, r: 1.2 },
    { x: 774, y: 38, r: 1.0 },
  ];

  let path = $state<SVGPathElement>();
  const length = $derived(path?.getTotalLength() ?? 0);
  const at = (f: number) => (path ? roadPoint(path, f) : { x: 62, y: 224 });

  const p = $derived(Math.min(1, Math.max(0, progress(goal, value))));
  const stops = $derived(roadStops(goal, value));
  const fromAt = $derived(from === undefined ? undefined : progress(goal, from));
  const planAt = $derived(planMark(goal, value, plan));
  const me = $derived(at(p));
  const start = $derived(at(0));
  const label = $derived(formatCompact(value, goal.prefix, locale));
  const deadline = $derived(goal.deadline === "" ? "" : monthYear(goal.deadline));

  // The sun rises along a warm arc across the sky as progress climbs from 0 to 1.
  const sun = $derived({
    x: 132 + 210 * p,
    y: 162 - 110 * Math.sin(p * 1.15),
  });

  // Keep the value pill comfortably inside the SVG bounds near start (0%) and summit (100%).
  const pillWidth = $derived(Math.max(36, 18 + label.length * 8.4));
  const pillDx = $derived.by(() => {
    const half = pillWidth / 2;
    if (me.x - half < 12) return 12 - (me.x - half);
    if (p > 0.9) return -28;
    if (me.x + half > 988) return 988 - (me.x + half);
    return 0;
  });
</script>

<svg
  class="ridge"
  viewBox="0 0 1000 264"
  role="img"
  aria-label="Alpine ridge climb to {formatCompact(goal.targetValue, goal.prefix, locale)}"
>
  <defs>
    <clipPath id="{uid}-frame">
      <rect x="0" y="4" width="1000" height="232" rx="12" />
    </clipPath>
    <linearGradient id="{uid}-sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" class="sky-top" />
      <stop offset="68%" class="sky-mid" />
      <stop offset="100%" class="sky-horizon" />
    </linearGradient>
    <radialGradient id="{uid}-sun-glow">
      <stop offset="0%" stop-color="var(--pop-amber-ink)" stop-opacity="0.34" />
      <stop offset="48%" stop-color="var(--pop-amber-ink)" stop-opacity="0.1" />
      <stop offset="100%" stop-color="var(--pop-amber-ink)" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="{uid}-mist" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="var(--card)" stop-opacity="0" />
      <stop offset="100%" stop-color="var(--card)" stop-opacity="0.55" />
    </linearGradient>
  </defs>

  <g clip-path="url(#{uid}-frame)">
    <!-- Sky dome -->
    <rect x="0" y="4" width="1000" height="232" fill="url(#{uid}-sky)" />

    <!-- Subtle stars that fade gently as the sun rises -->
    <g class="stars" opacity={Math.max(0.08, 0.55 * (1 - p * 0.75))}>
      {#each STARS as st, i (i)}
        <circle cx={st.x} cy={st.y} r={st.r} />
      {/each}
    </g>

    <!-- Soft high clouds -->
    <g class="clouds" opacity={0.18 + 0.14 * p}>
      <path d="M 390 62 H 458 A 9 9 0 0 0 448 48 A 14 14 0 0 0 422 45 A 10 10 0 0 0 402 52 A 7 7 0 0 0 390 62 Z" />
      <path d="M 654 44 H 710 A 7 7 0 0 0 702 34 A 11 11 0 0 0 680 32 A 8 8 0 0 0 654 44 Z" />
    </g>

    <!-- Rising sun + atmospheric halo -->
    <circle cx={sun.x} cy={sun.y} r="108" fill="url(#{uid}-sun-glow)" />
    <circle class="sun-ring" cx={sun.x} cy={sun.y} r="28" />
    <circle class="sun" cx={sun.x} cy={sun.y} r="20" />

    <!-- Far mountain range -->
    <path class="far" d={FAR_RANGE} />

    <!-- Mid mountain range with shaded slopes -->
    <path class="mid" d={MID_RANGE} />
    <path class="mid-shade" d={MID_SHADE} />

    <!-- Atmospheric valley mist separating mid range from the climb ridge -->
    <rect x="0" y="132" width="1000" height="104" fill="url(#{uid}-mist)" />

    <!-- Foreground climb mountain + faceted slopes -->
    <path class="fore" d={FORE_MASS} />
    <path class="fore-shade" d={FORE_SHADE_MAIN} />
    <path class="fore-shade" d={FORE_SHADE_MID} />
    <path class="fore-shade" d={FORE_SHADE_LOW} />

    <!-- Faceted summit snowcap -->
    <path class="snow-lit" d={SNOW_LIT} />
    <path class="snow-shade" d={SNOW_SHADE} />

    <!-- Tiny base-camp pines for alpine scale -->
    <g class="pines">
      <path d="M 22 236 L 28 214 L 34 236 Z" />
      <path d="M 35 236 L 40 220 L 45 236 Z" />
      <path d="M 94 236 L 99 221 L 104 236 Z" />
      <path d="M 106 236 L 110 225 L 114 236 Z" />
      <path d="M 956 236 L 962 216 L 968 236 Z" />
      <path d="M 970 236 L 975 222 L 980 236 Z" />
    </g>
  </g>

  <!-- Crisp baseline -->
  <line class="ground" x1="12" y1="236" x2="988" y2="236" />

  <!-- Trail: unclimbed dashed route, climbed glow, climbed crisp ridge line -->
  <path class="bed" d={TRAIL} />
  <path class="rest" d={TRAIL} />
  <path class="done-glow" d={TRAIL} stroke-dasharray="{length * p} {length}" />
  <path class="done" d={TRAIL} bind:this={path} stroke-dasharray="{length * p} {length}" />

  <!-- Start camp -->
  <g class="start">
    <circle cx={start.x} cy={start.y} r="5" />
    <text class="cap anchor-start" x={start.x} y="254">{monthYear(goal.startDate)}</text>
  </g>

  <!-- Plan pace beacon (deadline goals): sits cleanly above the ridge so it never collides with start date -->
  {#if planAt !== undefined && plan !== undefined}
    {@const q = at(planAt)}
    {@const nearStart = q.x < 120}
    <g class="plan" data-plan>
      <line class="plan-stem" x1={q.x} y1={q.y - 8} x2={q.x} y2={q.y - 24} />
      <circle cx={q.x} cy={q.y} r="7" />
      <text class="cap halo" class:anchor-start={nearStart} x={nearStart ? q.x - 4 : q.x} y={q.y - 30}>
        plan: {formatCompact(plan, goal.prefix, locale)}
      </text>
    </g>
  {/if}

  <!-- Milestones as alpine camps & summit flag -->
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
          <line class="pole" x1="0" y1="0" x2="0" y2="-40" />
          <path class="flag" d="M 1 -40 L 26 -33 L 1 -25 Z" />
          <circle class="foot" r="5" />
        </g>
        <text class="value summit-val halo anchor-start" x={q.x + 32} y={q.y - 28}>
          {formatCompact(s.value, goal.prefix, locale)}
        </text>
        {#if deadline}
          <text class="cap summit-cap halo anchor-start" x={q.x + 32} y={q.y - 13}>{deadline}</text>
        {/if}
      {:else}
        <g class="camp" transform="translate({q.x} {q.y})">
          <path class="tent-lit" d="M -10 2 L 0 -13 L 0 2 Z" />
          <path class="tent-shade" d="M 0 -13 L 10 2 L 0 2 Z" />
          <path class="tent-outline" d="M -10 2 L 0 -13 L 10 2 Z" />
          <path class="door" d="M -2.5 2 L 0 -4.5 L 2.5 2" />
        </g>
        {#if Math.hypot(q.x - me.x, q.y - me.y) > 42}
          <text class="value small halo" x={q.x} y={q.y + 22}>{formatCompact(s.value, goal.prefix, locale)}</text>
        {/if}
      {/if}
    </g>
  {/each}

  <!-- Climber (mascot or precision dot) + clamped value pill -->
  <g class="me" transform="translate({me.x} {me.y})" data-marker data-value={value} data-progress={p}>
    <ellipse class="shadow" cx="0" cy="2" rx="13" ry="3.5" />
    <g class="bob">
      {#if mascot}
        <image data-mascot="icon" href={mascot} x="-18" y="-36" width="36" height="36" />
      {:else}
        <circle data-mascot="dot" cy="-10" r="9" />
      {/if}
      <g class="pill" transform="translate({pillDx} -50)">
        <rect x={-pillWidth / 2} y="-12" width={pillWidth} height="22" rx="11" />
        <text y="3">{label}</text>
      </g>
    </g>
  </g>
</svg>

<style>
  .ridge {
    display: block;
    width: 100%;
    height: auto;
    overflow: visible;
    font-variant-numeric: tabular-nums;
  }

  /* Sky adapts cleanly across all light and dark themes via color-scheme + theme tokens */
  .sky-top {
    stop-color: light-dark(
      color-mix(in oklab, var(--goal-ink) 6%, var(--muted)),
      color-mix(in oklab, var(--background) 78%, var(--card))
    );
  }
  .sky-mid {
    stop-color: light-dark(
      color-mix(in oklab, var(--pop-amber-surface) 38%, var(--card)),
      color-mix(in oklab, var(--card) 92%, var(--background))
    );
  }
  .sky-horizon {
    stop-color: light-dark(
      color-mix(in oklab, var(--pop-amber-surface) 60%, var(--card)),
      color-mix(in oklab, var(--pop-amber-ink) 12%, var(--card))
    );
  }

  .stars circle {
    fill: light-dark(transparent, var(--foreground));
  }
  .clouds path {
    fill: light-dark(var(--card), var(--foreground));
  }

  .sun-ring {
    fill: color-mix(in oklab, var(--pop-amber-ink) 22%, transparent);
  }
  .sun {
    fill: light-dark(
      color-mix(in oklab, var(--pop-amber-ink) 65%, var(--pop-amber-surface)),
      color-mix(in oklab, var(--pop-amber-ink) 80%, var(--foreground))
    );
  }

  /* Layered atmospheric mountain palette */
  .far {
    fill: light-dark(
      color-mix(in oklab, var(--foreground) 8%, var(--card)),
      color-mix(in oklab, var(--foreground) 7%, var(--card))
    );
  }
  .mid {
    fill: light-dark(
      color-mix(in oklab, var(--foreground) 14%, var(--card)),
      color-mix(in oklab, var(--foreground) 12%, var(--card))
    );
  }
  .mid-shade {
    fill: light-dark(
      color-mix(in oklab, var(--foreground) 20%, var(--card)),
      color-mix(in oklab, var(--background) 52%, var(--card))
    );
  }
  .fore {
    fill: light-dark(
      color-mix(in oklab, var(--goal-ink) 14%, var(--muted)),
      color-mix(in oklab, var(--goal-ink) 14%, var(--muted))
    );
  }
  .fore-shade {
    fill: light-dark(
      color-mix(in oklab, var(--foreground) 14%, var(--muted)),
      color-mix(in oklab, var(--background) 62%, var(--muted))
    );
    opacity: 0.72;
  }

  /* Snowcap stays bright snow in BOTH light and dark themes */
  .snow-lit {
    fill: light-dark(
      color-mix(in oklab, white 92%, var(--card)),
      color-mix(in oklab, var(--foreground) 86%, var(--card))
    );
  }
  .snow-shade {
    fill: light-dark(
      color-mix(in oklab, var(--border) 55%, white),
      color-mix(in oklab, var(--foreground) 58%, var(--card))
    );
  }

  .pines path {
    fill: light-dark(
      color-mix(in oklab, var(--foreground) 26%, var(--muted)),
      color-mix(in oklab, var(--background) 70%, var(--muted))
    );
  }

  .ground {
    stroke: var(--border);
    stroke-width: 1;
  }

  .bed {
    fill: none;
    stroke: color-mix(in oklab, var(--card) 55%, transparent);
    stroke-width: 9;
    stroke-linecap: round;
  }
  .rest {
    fill: none;
    stroke: color-mix(in oklab, var(--foreground) 28%, transparent);
    stroke-width: 2.5;
    stroke-dasharray: 4 7;
    stroke-linecap: round;
  }
  .done-glow {
    fill: none;
    stroke: var(--goal-ink);
    stroke-width: 13;
    stroke-linecap: round;
    opacity: 0.22;
  }
  .done {
    fill: none;
    stroke: var(--goal-ink);
    stroke-width: 5.5;
    stroke-linecap: round;
  }

  .start circle {
    fill: var(--goal-ink);
    stroke: var(--card);
    stroke-width: 2;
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
  }
  .cap {
    font-size: 11.5px;
    fill: var(--muted-foreground);
  }
  .summit-cap {
    font-size: 11.5px;
  }

  /* Two-tone faceted camp tents */
  .tent-lit {
    fill: var(--card);
  }
  .tent-shade {
    fill: var(--muted);
  }
  .tent-outline {
    fill: none;
    stroke: var(--foreground);
    stroke-width: 1.75;
    stroke-linejoin: round;
  }
  .door {
    fill: none;
    stroke: var(--foreground);
    stroke-width: 1.4;
    stroke-linecap: round;
  }
  .passed .tent-lit {
    fill: var(--goal-ink);
  }
  .passed .tent-shade {
    fill: color-mix(in oklab, var(--goal-ink) 78%, var(--background));
  }
  .passed .tent-outline {
    stroke: var(--goal-ink);
  }
  .passed .door {
    stroke: var(--card);
  }

  .pole {
    stroke: var(--foreground);
    stroke-width: 2.25;
    stroke-linecap: round;
  }
  .flag {
    fill: var(--card);
    stroke: var(--foreground);
    stroke-width: 1.8;
    stroke-linejoin: round;
  }
  .passed .flag {
    fill: var(--goal-ink);
    stroke: var(--goal-ink);
  }
  .foot {
    fill: var(--card);
    stroke: var(--foreground);
    stroke-width: 2;
  }
  .passed .foot {
    fill: var(--goal-ink);
    stroke: var(--card);
  }

  .plan-stem {
    stroke: var(--muted-foreground);
    stroke-width: 1.25;
    stroke-dasharray: 3 3;
    opacity: 0.65;
  }
  .plan circle {
    fill: var(--card);
    stroke: var(--muted-foreground);
    stroke-width: 2;
    stroke-dasharray: 3 2.5;
  }

  .shadow {
    fill: oklch(0 0 0 / 0.24);
  }
  [data-mascot="icon"] {
    filter: drop-shadow(0 3px 6px oklch(0 0 0 / 0.25));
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
    font-weight: 650;
  }

  @media (prefers-reduced-motion: reduce) {
    .pop,
    .bob {
      animation: none;
    }
  }
</style>
