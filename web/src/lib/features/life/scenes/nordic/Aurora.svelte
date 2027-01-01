<script lang="ts">
  import { seeded } from "../../../../life/domain/misc";

  /** The northern light: curtains of thin upright rays that hang along a winding line and drift. */
  const id = $props.id();

  interface Ray {
    x: number;
    top: number;
    height: number;
    width: number;
    opacity: number;
  }
  const random = seeded(23);
  const n = (value: number) => Math.round(value * 10) / 10;
  /** `foot`: where the curtain ends, `high`: how far its rays reach up. */
  function curtain(from: number, to: number, count: number, foot: (share: number) => number, high: number, strong: number): Ray[] {
    const step = (to - from) / count;
    return Array.from({ length: count }, (_, i) => {
      const share = i / (count - 1);
      const folds = 0.5 + 0.28 * Math.sin(share * 9 + from) + 0.22 * Math.sin(share * 23 + 2);
      const height = high * (0.62 + folds * 0.5 + random() * 0.22);
      return { x: n(from + i * step + (random() - 0.5) * step), top: n(foot(share) - height), height: n(height), width: n(step * (5 + random() * 5)), opacity: n(strong * (0.24 + folds * 0.76) * Math.sin(Math.PI * Math.min(1, Math.max(0.03, share * 1.02))) ** 0.6 * 100) / 100 };
    });
  }
  const CURTAINS = [
    { rays: curtain(820, 1450, 40, (s) => 150 - 46 * s + 20 * Math.sin(s * 7), 200, 0.4), seconds: 47, colour: "violet" },
    { rays: curtain(590, 1290, 62, (s) => 246 - 96 * s + 24 * Math.sin(s * 6 + 1), 230, 0.5), seconds: 37, colour: "green" },
    { rays: curtain(930, 1460, 34, (s) => 214 - 60 * s + 16 * Math.sin(s * 8 + 3), 150, 0.42), seconds: 29, colour: "green" },
  ];
</script>

<defs>
  <!-- Bright close to its foot, long and faint upwards, soft on both sides -->
  <radialGradient id="{id}-green" cx=".5" cy=".5" r=".5" fx=".5" fy=".9">
    <stop stop-color="#b4f7cc" stop-opacity=".62" />
    <stop offset=".14" stop-color="#74e4a8" stop-opacity=".46" />
    <stop offset=".45" stop-color="#4fbfa0" stop-opacity=".2" />
    <stop offset=".75" stop-color="#6d7fd0" stop-opacity=".07" />
    <stop offset="1" stop-color="#7a6fd0" stop-opacity="0" />
  </radialGradient>
  <radialGradient id="{id}-violet" cx=".5" cy=".5" r=".5" fx=".5" fy=".9">
    <stop stop-color="#7fe0c0" stop-opacity=".46" />
    <stop offset=".2" stop-color="#6fb4c8" stop-opacity=".3" />
    <stop offset=".6" stop-color="#8f74d0" stop-opacity=".16" />
    <stop offset="1" stop-color="#a86fc4" stop-opacity="0" />
  </radialGradient>
</defs>
{#each CURTAINS as { rays, seconds, colour }, i (i)}
  <g class="nn-drift" style:animation-duration="{seconds}s" style:animation-delay="{-i * 13}s">
    {#each [0, 1, 2] as third (third)}
      <!-- Every third ray brightens at a time of its own. -->
      <g class="nn-shimmer" style:animation-duration="{seconds * 0.23 + third * 2.3}s" style:animation-delay="{-third * 4.1 - i}s">
        {#each rays as { x, top, height, width, opacity }, k (k)}{#if k % 3 === third}<rect {x} y={top} {width} {height} fill="url(#{id}-{colour})" {opacity} />{/if}{/each}
      </g>
    {/each}
  </g>
{/each}

<style>
  .nn-drift {
    animation: nn-drift 37s ease-in-out infinite alternate;
  }
  .nn-shimmer {
    animation: nn-shimmer 9s ease-in-out infinite alternate;
  }
  :global([data-resting]) :is(.nn-drift, .nn-shimmer) {
    animation-play-state: paused;
  }
  @keyframes nn-drift {
    0% {
      transform: translateX(-34px) skewX(3deg);
      opacity: 0.62;
    }
    45% {
      opacity: 1;
    }
    70% {
      opacity: 0.74;
    }
    100% {
      transform: translateX(38px) skewX(-5deg);
      opacity: 0.92;
    }
  }
  @keyframes nn-shimmer {
    from {
      opacity: 0.62;
    }
    to {
      opacity: 1;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .nn-drift,
    .nn-shimmer {
      animation: none;
    }
  }
</style>
