<script lang="ts">
  import { rainTile, snowTile, type Tile } from './fall';
  import { pauseOffScreen } from './pause';
  import type { SceneWeather } from './weather';

  /**
   * Rain, snow and lightning over any scene. Every layer is one picture moved by the compositor: nothing is drawn again
   * while it falls.
   */
  let { weather, night, rain, snow = '#ffffff', pace = 1 }: { weather: SceneWeather; night: number; /** The colour of the drops, `#rrggbb`; else what reads on the sky of the hour. */ rain?: string; snow?: string; /** How many times longer a fall takes: under water it sinks. */ pace?: number } = $props();

  const isDark = $derived(night > 0.15);
  const drops = $derived(rain ?? (isDark ? '#dce6ff' : '#4f6b8c'));
  const RAIN = [
    { seed: 3, count: 74, far: true, seconds: 0.95 },
    { seed: 8, count: 36, far: false, seconds: 0.62 }
  ];
  const SNOW = $derived([
    { tile: snowTile(4, 80, 1.7, snow), seconds: 17, sway: 7 },
    { tile: snowTile(6, 40, 2.8, snow), seconds: 12, sway: 5.5 },
    { tile: snowTile(9, 15, 4.2, snow), seconds: 8.5, sway: 4.3 }
  ]);
  const size = ({ image, width, height }: Tile, seconds: number): string => `background-image:${image};background-size:${width}px ${height}px;--tile:${height}px;animation-duration:${seconds}s`;
</script>

{#if weather.rain > 0.01 || weather.snow > 0.01}
  <div class="falling" aria-hidden="true" {@attach pauseOffScreen}>
    {#if weather.rain > 0.01}
      <div class="slant" style:opacity={Math.min(1, weather.rain * 1.1)}>
        {#each RAIN as { seed, count, far, seconds } (seed)}<div class="layer" style={size(rainTile(seed, count, far, drops), seconds * pace)}></div>{/each}
      </div>
    {/if}
    {#if weather.snow > 0.01}
      <div class="slant upright" style:opacity={weather.snow}>
        {#each SNOW as { tile, seconds, sway } (seconds)}<div class="swaying" style:animation-duration="{sway * pace}s"><div class="layer" style={size(tile, seconds * pace)}></div></div>{/each}
      </div>
    {/if}
    {#if weather.thunder > 0.5}<div class="flash"></div>{/if}
  </div>
{/if}

<style>
  .falling,
  .flash {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
  }
  /* Wider than the picture, so that no corner is dry when it leans. */
  .slant {
    position: absolute;
    inset: -20% -12%;
    transform: rotate(7deg);
  }
  .upright {
    inset: 0 -40px;
    transform: none;
  }
  .swaying {
    position: absolute;
    inset: 0;
    animation: sway ease-in-out infinite alternate;
  }
  .layer {
    position: absolute;
    inset: calc(-1 * var(--tile)) 0 0;
    will-change: transform;
    animation: fall linear infinite;
  }
  /* Two soft beats and a long rest. */
  .flash {
    background: #eaf0ff;
    opacity: 0;
    animation: flash 13s linear infinite;
  }
  @keyframes fall {
    to {
      transform: translateY(var(--tile));
    }
  }
  @keyframes sway {
    from {
      transform: translateX(-16px);
    }
    to {
      transform: translateX(16px);
    }
  }
  @keyframes flash {
    0%,
    61%,
    68%,
    100% {
      opacity: 0;
    }
    62% {
      opacity: 0.34;
    }
    63.5% {
      opacity: 0.08;
    }
    65% {
      opacity: 0.24;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .layer,
    .swaying,
    .flash {
      animation: none;
    }
  }
</style>
