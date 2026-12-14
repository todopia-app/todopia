<script lang="ts">
  import type { Goal } from "../../core/pb/todopia/sync/v1/entities_pb";
  import { formatCompact, progress } from "../../model/goal-math";
  import { monthYear } from "./page";
  import { planMark, ROAD_D, ROAD_VIEWBOX, roadPoint, roadStops } from "./road";

  // The road (goals spec §6.2): the bed, the dashed rest and the done part in the goal's colour (`--goal-ink`, set by
  // the page); the start with its month; the milestones (passed: filled, with a check; `data-stop` the value,
  // `data-passed`); the target as a flag with the deadline; the plan's dashed ring (`data-plan`, hidden within 1.5 % of
  // the user); the user (`data-marker`, `data-value`, `data-progress`): the theme's flat mascot, or a dot with the
  // mascot off, with a pill of the compact value. `value` is what the road shows (the page's travel moves it); the
  // marker moves by its transform. A stop passed since `from` (a travel's start) pops.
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
    /** The value a travel started at; undefined at rest. */
    from?: number;
    /** The plan's value today (deadline only). */
    plan?: number;
    /** The theme's icon URL; undefined draws a dot in the goal's colour. */
    mascot?: string;
    locale: string;
  } = $props();

  let path = $state<SVGPathElement>();
  const length = $derived(path?.getTotalLength() ?? 0);
  const at = (f: number) => (path ? roadPoint(path, f) : { x: 0, y: 0 });

  const p = $derived(progress(goal, value));
  const stops = $derived(roadStops(goal, value));
  const fromAt = $derived(from === undefined ? undefined : progress(goal, from));
  const planAt = $derived(planMark(goal, value, plan));
  const me = $derived(at(p));
  const label = $derived(formatCompact(value, goal.prefix, locale));
  const start = $derived(at(0));
  const deadline = $derived(goal.deadline === "" ? "" : `${monthYear(goal.deadline)}`);
</script>

<svg class="road" viewBox={ROAD_VIEWBOX} role="img" aria-label="The road to {formatCompact(goal.targetValue, goal.prefix, locale)}">
  <path class="bed" d={ROAD_D} />
  <path class="rest" d={ROAD_D} />
  <path class="done" d={ROAD_D} bind:this={path} stroke-dasharray="{length * p} {length}" />

  <g class="start">
    <circle cx={start.x} cy={start.y} r="6" />
    <text class="cap" x={start.x} y={start.y + 32}>{monthYear(goal.startDate)}</text>
  </g>

  {#each stops as s (s.value)}
    {@const q = at(s.at)}
    <g class="stop" class:passed={s.passed} class:pop={fromAt !== undefined && s.passed && s.at > fromAt} data-stop={s.value} data-passed={s.passed || undefined}>
      {#if s.finish}
        <g transform="translate({q.x} {q.y})">
          <line class="pole" x1="0" y1="0" x2="0" y2="-42" />
          <path class="flag" d="M 1 -42 L 26 -34 L 1 -26 Z" />
          <circle class="foot" r="7" />
        </g>
        <text class="value" x={q.x + 14} y={q.y - 50}>{formatCompact(s.value, goal.prefix, locale)}</text>
        {#if deadline}<text class="cap" x={q.x + 14} y={q.y + 26}>{deadline}</text>{/if}
      {:else}
        <circle class="ring" cx={q.x} cy={q.y} r="11" />
        {#if s.passed}<path class="check" d="M {q.x - 4.5} {q.y} l 3 3 l 6 -6.5" />{/if}
        <!-- Under the marker its own pill says the value: a second label there would repeat it. -->
        {#if Math.hypot(q.x - me.x, q.y - me.y) > 48}<text class="value" x={q.x} y={q.y + 36}>{formatCompact(s.value, goal.prefix, locale)}</text>{/if}
      {/if}
    </g>
  {/each}

  {#if planAt !== undefined && plan !== undefined}
    {@const q = at(planAt)}
    <g class="plan" data-plan>
      <circle cx={q.x} cy={q.y} r="7" />
      <text class="cap" x={q.x} y={q.y + 30}>plan: {formatCompact(plan, goal.prefix, locale)}</text>
    </g>
  {/if}

  <g class="me" transform="translate({me.x} {me.y})" data-marker data-value={value} data-progress={p}>
    <g class="bob">
      {#if mascot}
        <image data-mascot="icon" href={mascot} x="-22" y="-44" width="44" height="44" />
      {:else}
        <circle data-mascot="dot" cy="-14" r="11" />
      {/if}
      <g class="pill" transform="translate(0 -58)">
        <rect x={-(9 + label.length * 4.5)} y="-14" width={18 + label.length * 9} height="24" rx="12" />
        <text y="3">{label}</text>
      </g>
    </g>
  </g>
</svg>

<style>
  .road {
    display: block;
    width: 100%;
    height: auto;
    overflow: visible;
    font-variant-numeric: tabular-nums;
  }
  .bed {
    fill: none;
    stroke: var(--muted);
    stroke-width: 18;
    stroke-linecap: round;
  }
  .rest {
    fill: none;
    stroke: var(--border);
    stroke-width: 3;
    stroke-dasharray: 2 12;
    stroke-linecap: round;
  }
  .done {
    fill: none;
    stroke: var(--goal-ink);
    stroke-width: 18;
    stroke-linecap: round;
  }
  .start circle {
    fill: var(--goal-ink);
  }
  text {
    fill: var(--foreground);
    text-anchor: middle;
  }
  .value {
    font-size: 15px;
    font-weight: 600;
  }
  .cap {
    font-size: 12px;
    fill: var(--muted-foreground);
  }
  .ring {
    fill: var(--card);
    stroke: var(--border);
    stroke-width: 3;
  }
  .passed .ring {
    fill: var(--goal-ink);
    stroke: var(--goal-ink);
  }
  .check {
    fill: none;
    stroke: var(--card);
    stroke-width: 2.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .pole {
    stroke: var(--foreground);
    stroke-width: 2.5;
    stroke-linecap: round;
  }
  .flag {
    fill: var(--card);
    stroke: var(--foreground);
    stroke-width: 2;
    stroke-linejoin: round;
  }
  .passed .flag {
    fill: var(--goal-ink);
  }
  .foot {
    fill: var(--card);
    stroke: var(--foreground);
    stroke-width: 2.5;
  }
  .stop:has(.flag) .value {
    text-anchor: start;
  }
  .stop:has(.flag) .cap {
    text-anchor: start;
  }
  .pop {
    animation: pop 0.6s var(--ease-out);
    transform-box: fill-box;
    transform-origin: center;
  }
  @keyframes pop {
    40% {
      transform: scale(1.5);
    }
  }
  .plan circle {
    fill: var(--card);
    stroke: var(--muted-foreground);
    stroke-width: 2;
    stroke-dasharray: 3 3;
  }
  [data-mascot="icon"] {
    filter: drop-shadow(0 4px 8px oklch(0 0 0 / 0.25));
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
  .pill rect {
    fill: var(--primary);
  }
  .pill text {
    fill: var(--primary-foreground);
    font-size: 14px;
    font-weight: 650;
  }
  @media (prefers-reduced-motion: reduce) {
    .pop,
    .bob {
      animation: none;
    }
  }
</style>
