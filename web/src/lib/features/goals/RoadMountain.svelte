<script lang="ts">
  import type { Goal } from "../../core/pb/todopia/sync/v1/entities_pb";
  import { formatCompact, progress } from "../../model/goal-math";
  import { monthYear } from "./page";
  import { roadPoint, roadStops } from "./road";

  // PROTOTYPE (stand only): the road as a climb. A trail winds up a mountain to the target's flag on the peak; the
  // milestones are camps on the slope; the sun rises with the progress.
  let { goal, value, mascot, locale }: { goal: Goal; value: number; mascot?: string; locale: string } = $props();

  const TRAIL = "M 330 244 C 440 244, 560 236, 640 222 S 700 196, 600 188 S 380 176, 400 160 S 620 140, 620 124 S 470 108, 490 92 S 590 72, 572 58 S 552 42, 560 30";
  const PEAK = "M 40 252 L 300 140 L 360 158 L 560 28 L 700 108 L 760 96 L 960 252 Z";
  const SNOW = "M 560 28 L 516 57 L 532 54 L 546 64 L 562 52 L 578 62 L 598 53 Z";
  const BACK = "M 0 252 L 170 150 L 270 196 L 420 120 L 520 190 L 800 80 L 1000 200 L 1000 252 Z";

  let path = $state<SVGPathElement>();
  const length = $derived(path?.getTotalLength() ?? 0);
  const at = (f: number) => (path ? roadPoint(path, f) : { x: 0, y: 0 });
  const p = $derived(progress(goal, value));
  const stops = $derived(roadStops(goal, value));
  const me = $derived(at(p));
  const start = $derived(at(0));
  const label = $derived(formatCompact(value, goal.prefix, locale));
  // The sun: under the far ridge at the start, high in the sky at the target.
  const sun = $derived({ x: 170, y: 190 - 140 * Math.min(1, Math.max(0, p)) });
</script>

<svg class="mountain" viewBox="0 0 1000 260" role="img" aria-label="The climb to {formatCompact(goal.targetValue, goal.prefix, locale)}">
  <defs>
    <radialGradient id="mountain-glow">
      <stop offset="0%" stop-color="var(--pop-amber-ink)" stop-opacity="0.28" />
      <stop offset="100%" stop-color="var(--pop-amber-ink)" stop-opacity="0" />
    </radialGradient>
    <clipPath id="mountain-sky"><rect x="0" y="0" width="1000" height="252" /></clipPath>
  </defs>
  <g clip-path="url(#mountain-sky)">
    <circle cx={sun.x} cy={sun.y} r="90" fill="url(#mountain-glow)" />
    <circle class="sun" cx={sun.x} cy={sun.y} r="26" />
    <path class="back" d={BACK} />
  </g>
  <path class="peak" d={PEAK} />
  <path class="snow" d={SNOW} />
  <line class="ground" x1="0" y1="252" x2="1000" y2="252" />

  <path class="bed" d={TRAIL} />
  <path class="done" d={TRAIL} bind:this={path} stroke-dasharray="{length * p} {length}" />

  <g class="start">
    <circle cx={start.x} cy={start.y} r="5" />
    <text class="cap" x={start.x} y={start.y + 22} text-anchor="start">{monthYear(goal.startDate)}</text>
  </g>

  {#each stops as s (s.value)}
    {@const q = at(s.at)}
    {#if s.finish}
      <g class="flag-at" class:passed={s.passed} transform="translate({q.x} {q.y})">
        <line class="pole" x1="0" y1="0" x2="0" y2="-38" />
        <path class="flag" d="M 1 -38 L 24 -31 L 1 -24 Z" />
      </g>
      <text class="value" x={q.x + 30} y={q.y - 30} text-anchor="start">{formatCompact(s.value, goal.prefix, locale)}</text>
    {:else}
      <g class="camp" class:passed={s.passed} transform="translate({q.x} {q.y})">
        <path class="tent" d="M -11 2 L 0 -15 L 11 2 Z" />
        <path class="door" d="M -3 2 L 0 -5 L 3 2" />
      </g>
      {#if Math.hypot(q.x - me.x, q.y - me.y) > 40}<text class="value small" x={q.x + 20} y={q.y + 1} text-anchor="start">{formatCompact(s.value, goal.prefix, locale)}</text>{/if}
    {/if}
  {/each}

  <g class="me" transform="translate({me.x} {me.y})">
    {#if mascot}
      <image href={mascot} x="-17" y="-36" width="34" height="34" />
    {:else}
      <circle class="dot" cy="-12" r="9" />
    {/if}
    <g transform="translate(0 -48)">
      <rect x={-(8 + label.length * 4)} y="-12" width={16 + label.length * 8} height="21" rx="10.5" />
      <text class="pill" y="3">{label}</text>
    </g>
  </g>
</svg>

<style>
  .mountain {
    display: block;
    width: 100%;
    height: auto;
    overflow: visible;
    font-variant-numeric: tabular-nums;
  }
  .sun {
    fill: color-mix(in oklab, var(--pop-amber-ink) 70%, var(--card));
  }
  .back {
    fill: color-mix(in oklab, var(--muted) 55%, var(--card));
  }
  .peak {
    fill: color-mix(in oklab, var(--goal-ink) 14%, var(--muted));
  }
  .snow {
    fill: color-mix(in oklab, var(--foreground) 80%, var(--card));
  }
  .ground {
    stroke: var(--border);
    stroke-width: 1;
  }
  .bed {
    fill: none;
    stroke: color-mix(in oklab, var(--foreground) 14%, transparent);
    stroke-width: 7;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .done {
    fill: none;
    stroke: var(--goal-ink);
    stroke-width: 9;
    stroke-linecap: round;
    stroke-linejoin: round;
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
  .small {
    font-size: 13px;
  }
  .cap {
    font-size: 12px;
    fill: var(--muted-foreground);
  }
  .tent {
    fill: var(--card);
    stroke: var(--foreground);
    stroke-width: 2;
    stroke-linejoin: round;
  }
  .door {
    fill: none;
    stroke: var(--foreground);
    stroke-width: 1.5;
  }
  .passed .tent {
    fill: var(--goal-ink);
    stroke: var(--goal-ink);
  }
  .passed .door {
    stroke: var(--card);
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
  .dot {
    fill: var(--goal-ink);
    stroke: var(--card);
    stroke-width: 3;
  }
  .me image {
    filter: drop-shadow(0 4px 8px oklch(0 0 0 / 0.25));
  }
  .me rect {
    fill: var(--primary);
  }
  .pill {
    fill: var(--primary-foreground);
    font-size: 13px;
    font-weight: 650;
  }
</style>
