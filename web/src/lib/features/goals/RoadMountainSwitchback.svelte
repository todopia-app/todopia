<script lang="ts">
  import type { Goal } from "../../core/pb/todopia/sync/v1/entities_pb";
  import { formatCompact, progress } from "../../model/goal-math";
  import { monthYear } from "./page";
  import { planMark, roadPoint, roadStops } from "./road";

  // Variant 3 (Switchback): elevated craft evolution of the centered mountain peak. Keeps the iconic switchback trail,
  // base camps, rising sun, snowcap and summit flag, while fixing headroom/clipping, adding 3D sunlit/shadowed mountain
  // facets, alpine treeline, valley mist, light-safe snow, readable camp halos, and full plan/deadline/pop parity.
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

  // Strictly climbing switchbacks from lower-left foothill (238, 230) up to the peak summit (540, 66).
  // Every segment visibly gains elevation; the bends narrow naturally toward the peak for perspective.
  const TRAIL =
    "M 238 230 C 360 222, 558 214, 650 198 C 706 188, 676 172, 586 168 C 460 162, 386 154, 418 138 C 452 122, 598 122, 606 106 C 612 94, 490 92, 498 81 C 504 74, 548 73, 540 66";

  // Far panoramic horizon range spanning the full width (eliminates dead side wings).
  const FAR_LEFT = "M 0 236 L 0 176 L 106 122 L 194 162 L 296 106 L 414 176 L 414 236 Z";
  const FAR_RIGHT = "M 610 236 L 610 168 L 728 96 L 826 146 L 916 112 L 1000 162 L 1000 236 Z";

  // Mid flanking shoulders with sunlit left + shaded right facets.
  const SHOULDER_LEFT_LIT = "M 22 236 L 204 128 L 236 184 L 222 236 Z";
  const SHOULDER_LEFT_SHADE = "M 204 128 L 328 202 L 328 236 L 222 236 L 236 184 Z";
  const SHOULDER_RIGHT_LIT = "M 692 236 L 784 118 L 802 178 L 792 236 Z";
  const SHOULDER_RIGHT_SHADE = "M 784 118 L 966 236 L 792 236 L 802 178 Z";

  // Hero central mountain (summit at 540, 64) split along a rugged ridge spine into sunlit and shaded faces.
  const HERO_LIT = "M 142 236 L 318 158 L 378 140 L 540 64 L 520 124 L 548 178 L 526 236 Z";
  const HERO_SHADE = "M 540 64 L 696 140 L 748 158 L 912 236 L 526 236 L 548 178 L 520 124 Z";

  // Faceted snowcap aligned with the hero ridge split (bright snow in both dark and light themes).
  const SNOW_LIT = "M 540 64 L 484 96 L 502 93 L 516 104 L 528 94 L 524 108 Z";
  const SNOW_SHADE = "M 540 64 L 524 108 L 546 95 L 562 106 L 578 96 L 596 95 Z";

  const STARS = [
    { x: 84, y: 36, r: 1.2 },
    { x: 168, y: 24, r: 1.1 },
    { x: 298, y: 32, r: 1.3 },
    { x: 422, y: 26, r: 1.0 },
    { x: 678, y: 28, r: 1.2 },
    { x: 794, y: 40, r: 1.3 },
    { x: 912, y: 26, r: 1.1 },
  ];

  let path = $state<SVGPathElement>();
  const length = $derived(path?.getTotalLength() ?? 0);
  const at = (f: number) => (path ? roadPoint(path, f) : { x: 248, y: 232 });

  const p = $derived(Math.min(1, Math.max(0, progress(goal, value))));
  const stops = $derived(roadStops(goal, value));
  const fromAt = $derived(from === undefined ? undefined : progress(goal, from));
  const planAt = $derived(planMark(goal, value, plan));
  const me = $derived(at(p));
  const start = $derived(at(0));
  const label = $derived(formatCompact(value, goal.prefix, locale));
  const deadline = $derived(goal.deadline === "" ? "" : monthYear(goal.deadline));

  // Sun arcs from behind the left shoulder into the upper sky as progress climbs.
  const sun = $derived({
    x: 132 + 120 * p,
    y: 168 - 110 * Math.sin(p * 1.18),
  });

  const pillWidth = $derived(Math.max(36, 18 + label.length * 8.4));
  // Near the summit, nudge the pill slightly left so it never collides with the flag & target value.
  const pillDx = $derived(p > 0.9 ? -32 : 0);
</script>

<svg
  class="switchback"
  viewBox="0 0 1000 264"
  role="img"
  aria-label="Mountain switchback climb to {formatCompact(goal.targetValue, goal.prefix, locale)}"
>
  <defs>
    <clipPath id="{uid}-frame">
      <rect x="0" y="4" width="1000" height="232" rx="12" />
    </clipPath>
    <linearGradient id="{uid}-sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" class="sky-top" />
      <stop offset="72%" class="sky-mid" />
      <stop offset="100%" class="sky-horizon" />
    </linearGradient>
    <radialGradient id="{uid}-sun-glow">
      <stop offset="0%" stop-color="var(--pop-amber-ink)" stop-opacity="0.34" />
      <stop offset="48%" stop-color="var(--pop-amber-ink)" stop-opacity="0.1" />
      <stop offset="100%" stop-color="var(--pop-amber-ink)" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="{uid}-mist" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="var(--card)" stop-opacity="0" />
      <stop offset="100%" stop-color="var(--card)" stop-opacity="0.52" />
    </linearGradient>
  </defs>

  <g clip-path="url(#{uid}-frame)">
    <!-- Sky dome -->
    <rect x="0" y="4" width="1000" height="232" fill="url(#{uid}-sky)" />

    <!-- Stars (subtle in dark themes, fade as sun climbs) -->
    <g class="stars" opacity={Math.max(0.08, 0.52 * (1 - p * 0.72))}>
      {#each STARS as st, i (i)}
        <circle cx={st.x} cy={st.y} r={st.r} />
      {/each}
    </g>

    <!-- Minimal clouds -->
    <g class="clouds" opacity={0.16 + 0.14 * p}>
      <path d="M 326 68 H 394 A 8 8 0 0 0 386 55 A 13 13 0 0 0 360 52 A 9 9 0 0 0 326 68 Z" />
      <path d="M 738 56 H 798 A 7 7 0 0 0 790 45 A 11 11 0 0 0 766 43 A 8 8 0 0 0 738 56 Z" />
    </g>

    <!-- Rising sun + soft halo -->
    <circle cx={sun.x} cy={sun.y} r="102" fill="url(#{uid}-sun-glow)" />
    <circle class="sun-ring" cx={sun.x} cy={sun.y} r="27" />
    <circle class="sun" cx={sun.x} cy={sun.y} r="19" />

    <!-- Far range -->
    <path class="far" d={FAR_LEFT} />
    <path class="far" d={FAR_RIGHT} />

    <!-- Flanking shoulder peaks -->
    <path class="shoulder-lit" d={SHOULDER_LEFT_LIT} />
    <path class="shoulder-shade" d={SHOULDER_LEFT_SHADE} />
    <path class="shoulder-lit" d={SHOULDER_RIGHT_LIT} />
    <path class="shoulder-shade" d={SHOULDER_RIGHT_SHADE} />

    <!-- Soft valley haze separating background peaks from the hero peak -->
    <rect x="0" y="138" width="1000" height="98" fill="url(#{uid}-mist)" />

    <!-- Hero central mountain with sunlit/shadowed ridge split -->
    <path class="hero-lit" d={HERO_LIT} />
    <path class="hero-shade" d={HERO_SHADE} />

    <!-- Faceted snowcap -->
    <path class="snow-lit" d={SNOW_LIT} />
    <path class="snow-shade" d={SNOW_SHADE} />

    <!-- Subtle treeline silhouettes on the outer foothills -->
    <g class="pines">
      <path d="M 48 236 L 54 214 L 60 236 Z" />
      <path d="M 62 236 L 67 220 L 72 236 Z" />
      <path d="M 118 236 L 124 216 L 130 236 Z" />
      <path d="M 132 236 L 137 222 L 142 236 Z" />
      <path d="M 156 236 L 160 224 L 164 236 Z" />
      <path d="M 852 236 L 857 221 L 862 236 Z" />
      <path d="M 884 236 L 890 214 L 896 236 Z" />
      <path d="M 898 236 L 903 220 L 908 236 Z" />
      <path d="M 936 236 L 941 218 L 946 236 Z" />
    </g>
  </g>

  <!-- Crisp baseline -->
  <line class="ground" x1="12" y1="236" x2="988" y2="236" />

  <!-- Trail: recessed bed, unclimbed dashed climbing line, climbed glow, climbed trail -->
  <path class="bed" d={TRAIL} />
  <path class="rest" d={TRAIL} />
  <path class="done-glow" d={TRAIL} stroke-dasharray="{length * p} {length}" />
  <path class="done" d={TRAIL} bind:this={path} stroke-dasharray="{length * p} {length}" />

  <!-- Trailhead -->
  <g class="start">
    <circle cx={start.x} cy={start.y} r="5" />
    <text class="cap anchor-start" x={start.x} y="254">{monthYear(goal.startDate)}</text>
  </g>

  <!-- Plan marker (deadline goals) -->
  {#if planAt !== undefined && plan !== undefined}
    {@const q = at(planAt)}
    {@const onRight = q.x >= 540}
    <g class="plan" data-plan>
      <circle cx={q.x} cy={q.y} r="6.5" />
      <text
        class="cap halo"
        class:anchor-start={onRight}
        class:anchor-end={!onRight}
        x={onRight ? q.x + 14 : q.x - 14}
        y={q.y + 4}
      >
        plan: {formatCompact(plan, goal.prefix, locale)}
      </text>
    </g>
  {/if}

  <!-- Base camps & summit flag -->
  {#each stops as s (s.value)}
    {@const q = at(s.at)}
    {@const labelRight = q.x >= 520}
    <g
      class="stop"
      class:passed={s.passed}
      class:pop={fromAt !== undefined && s.passed && s.at > fromAt}
      data-stop={s.value}
      data-passed={s.passed || undefined}
    >
      {#if s.finish}
        <g transform="translate({q.x} {q.y})">
          <line class="pole" x1="0" y1="0" x2="0" y2="-38" />
          <path class="flag" d="M 1 -38 L 25 -31 L 1 -24 Z" />
          <circle class="foot" r="4.5" />
        </g>
        <text class="value summit-val halo anchor-start" x={q.x + 32} y={q.y - 26}>
          {formatCompact(s.value, goal.prefix, locale)}
        </text>
        {#if deadline}
          <text class="cap halo anchor-start" x={q.x + 32} y={q.y - 11}>{deadline}</text>
        {/if}
      {:else}
        <g class="camp" transform="translate({q.x} {q.y - 2})">
          <path class="tent-lit" d="M -10 2 L 0 -13 L 0 2 Z" />
          <path class="tent-shade" d="M 0 -13 L 10 2 L 0 2 Z" />
          <path class="tent-outline" d="M -10 2 L 0 -13 L 10 2 Z" />
          <path class="door" d="M -2.5 2 L 0 -4.5 L 2.5 2" />
        </g>
        {#if Math.hypot(q.x - me.x, q.y - me.y) > 40}
          <text
            class="value small halo"
            class:anchor-start={labelRight}
            class:anchor-end={!labelRight}
            x={labelRight ? q.x + 17 : q.x - 17}
            y={q.y + 1}
          >
            {formatCompact(s.value, goal.prefix, locale)}
          </text>
        {/if}
      {/if}
    </g>
  {/each}

  <!-- Climber (mascot or dot) + value pill -->
  <g class="me" transform="translate({me.x} {me.y})" data-marker data-value={value} data-progress={p}>
    <ellipse class="shadow" cx="0" cy="2" rx="12" ry="3.5" />
    <g class="bob">
      {#if mascot}
        <image data-mascot="icon" href={mascot} x="-17" y="-35" width="34" height="34" />
      {:else}
        <circle data-mascot="dot" cy="-10" r="9" />
      {/if}
      <g class="pill" transform="translate({pillDx} -49)">
        <rect x={-pillWidth / 2} y="-12" width={pillWidth} height="22" rx="11" />
        <text y="3">{label}</text>
      </g>
    </g>
  </g>
</svg>

<style>
  .switchback {
    display: block;
    width: 100%;
    height: auto;
    overflow: visible;
    font-variant-numeric: tabular-nums;
  }

  .sky-top {
    stop-color: light-dark(
      color-mix(in oklab, var(--goal-ink) 6%, var(--muted)),
      color-mix(in oklab, var(--background) 80%, var(--card))
    );
  }
  .sky-mid {
    stop-color: light-dark(
      color-mix(in oklab, var(--pop-amber-surface) 35%, var(--card)),
      color-mix(in oklab, var(--card) 92%, var(--background))
    );
  }
  .sky-horizon {
    stop-color: light-dark(
      color-mix(in oklab, var(--pop-amber-surface) 58%, var(--card)),
      color-mix(in oklab, var(--pop-amber-ink) 11%, var(--card))
    );
  }

  .stars circle {
    fill: light-dark(transparent, var(--foreground));
  }
  .clouds path {
    fill: light-dark(var(--card), var(--foreground));
  }

  .sun-ring {
    fill: color-mix(in oklab, var(--pop-amber-ink) 20%, transparent);
  }
  .sun {
    fill: light-dark(
      color-mix(in oklab, var(--pop-amber-ink) 65%, var(--pop-amber-surface)),
      color-mix(in oklab, var(--pop-amber-ink) 80%, var(--foreground))
    );
  }

  /* 3D faceted mountain palette across light and dark themes */
  .far {
    fill: light-dark(
      color-mix(in oklab, var(--foreground) 7%, var(--card)),
      color-mix(in oklab, var(--foreground) 6%, var(--card))
    );
  }
  .shoulder-lit {
    fill: light-dark(
      color-mix(in oklab, var(--foreground) 12%, var(--card)),
      color-mix(in oklab, var(--foreground) 11%, var(--card))
    );
  }
  .shoulder-shade {
    fill: light-dark(
      color-mix(in oklab, var(--foreground) 17%, var(--card)),
      color-mix(in oklab, var(--background) 54%, var(--card))
    );
  }
  .hero-lit {
    fill: light-dark(
      color-mix(in oklab, var(--goal-ink) 16%, var(--muted)),
      color-mix(in oklab, var(--goal-ink) 18%, var(--muted))
    );
  }
  .hero-shade {
    fill: light-dark(
      color-mix(in oklab, var(--foreground) 16%, var(--muted)),
      color-mix(in oklab, var(--background) 60%, var(--muted))
    );
  }

  .snow-lit {
    fill: light-dark(
      color-mix(in oklab, white 92%, var(--card)),
      color-mix(in oklab, var(--foreground) 88%, var(--card))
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
      color-mix(in oklab, var(--foreground) 24%, var(--muted)),
      color-mix(in oklab, var(--background) 68%, var(--muted))
    );
  }

  .ground {
    stroke: var(--border);
    stroke-width: 1;
  }

  .bed {
    fill: none;
    stroke: color-mix(in oklab, var(--background) 38%, transparent);
    stroke-width: 9;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .rest {
    fill: none;
    stroke: color-mix(in oklab, var(--foreground) 28%, transparent);
    stroke-width: 2.5;
    stroke-dasharray: 4 7;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .done-glow {
    fill: none;
    stroke: var(--goal-ink);
    stroke-width: 13;
    stroke-linecap: round;
    stroke-linejoin: round;
    opacity: 0.22;
  }
  .done {
    fill: none;
    stroke: var(--goal-ink);
    stroke-width: 6;
    stroke-linecap: round;
    stroke-linejoin: round;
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
  }
  .cap {
    font-size: 11.5px;
    fill: var(--muted-foreground);
  }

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
