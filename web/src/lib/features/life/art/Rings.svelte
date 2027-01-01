<script lang="ts">
  /** Rings that drops make on a scene's water, or on a puddle. Drawn inside its picture. */
  let { at, rain, colour = '#ffffff' }: { /** x, y and how many times larger. */ at: readonly (readonly [x: number, y: number, size?: number])[]; rain: number; colour?: string } = $props();
</script>

{#if rain > 0.05}
  <g opacity={rain} fill="none" stroke={colour} stroke-width="1.4" pointer-events="none">
    {#each at as [x, y, size = 1], i (i)}<ellipse class="drop-ring" cx={x} cy={y} rx={13 * size} ry={3.6 * size} style:animation-delay="{-((i * 0.83) % 2.2)}s" />{/each}
  </g>
{/if}

<style>
  .drop-ring {
    transform-box: fill-box;
    transform-origin: center;
    animation: spread 2.2s ease-out infinite;
  }
  @keyframes spread {
    from {
      transform: scale(0.1);
      opacity: 0.9;
    }
    80%,
    to {
      transform: scale(1);
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .drop-ring {
      animation: none;
      opacity: 0.4;
    }
  }
</style>
