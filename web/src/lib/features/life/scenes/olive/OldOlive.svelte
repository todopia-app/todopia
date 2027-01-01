<script lang="ts">
  import { CROWNS, SPRAYS, TRUNK } from "./ancient";

  /** The ancient tree on the right, in the colours of the hour. `through` is the light that falls through its hollow. */
  let { through }: { through: string } = $props();
</script>

{#snippet crown(i: number)}
  {@const { mass, lit, shade, leaves, light, silver } = CROWNS[i]!}
  <g class="ol-bough" style:--wait="{i * -1.7}s">
    <path d={mass} fill="var(--mass)" />
    <path d={shade} fill="var(--shade)" />
    <path d={lit} fill="var(--leaf)" opacity=".55" />
    <path d={leaves} fill="var(--leaf)" />
    <path d={light} fill="var(--light)" />
    <path class="ol-gust" d={silver} fill="var(--silver)" />
  </g>
{/snippet}

{@render crown(0)}
<path d={TRUNK.core} fill="var(--barkD)" />
{#each TRUNK.strands as { body, light, shade, furrows, ridges, isShaded }, i (i)}
  <path d={body} fill={isShaded ? "color-mix(in srgb, var(--bark), var(--barkD) 26%)" : "var(--bark)"} />
  <path d={shade} fill="var(--barkD)" opacity=".5" />
  <path d={light} fill="var(--barkL)" opacity={isShaded ? 0.34 : 0.6} />
  <path d={ridges} fill="var(--barkL)" opacity={isShaded ? 0.5 : 0.85} />
  <path d={furrows} fill="var(--barkD)" opacity=".8" />
{/each}
<!-- The hollow -->
<path d="M1238 470C1222 452 1216 428 1220 404C1223 388 1230 380 1230 362C1230 346 1240 336 1248 346C1256 358 1250 372 1257 388C1270 416 1262 452 1238 470Z" fill="var(--barkD)" />
<path d="M1239 424C1233 414 1232 402 1235 392C1238 383 1240 376 1242 366C1246 372 1246 382 1249 392C1251 404 1248 416 1239 424Z" fill={through} opacity=".9" />
<path d="M1238 472C1212 458 1206 430 1210 402C1213 382 1224 378 1225 360C1226 342 1238 332 1247 341C1238 342 1236 354 1234 366C1231 382 1222 388 1221 406C1219 430 1224 454 1238 472Z" fill="var(--barkL)" opacity=".8" />
{@render crown(1)}
{@render crown(2)}
{@render crown(3)}
{#each SPRAYS as { x, y, twig, leaves, light, olives } (x)}
  <g class="ol-spray" style:--wait="{(x % 7) * -1.3}s" style:transform-origin="{x}px {y}px">
    <path d={twig} fill="none" stroke="var(--bark)" stroke-width="2.4" stroke-linecap="round" />
    <path d={leaves} fill="var(--leaf)" />
    {#each olives as one (one.y)}<ellipse cx={one.x} cy={one.y} rx="5" ry="6.6" fill="#54405c" /><ellipse cx={one.x - 1.6} cy={one.y - 2} rx="1.3" ry="2.1" fill="#fff" opacity=".45" />{/each}
    <path d={light} fill="var(--light)" />
  </g>
{/each}

<style>
  .ol-bough {
    transform-origin: 1240px 220px;
    animation: ol-bough 7.3s ease-in-out var(--wait) infinite alternate;
  }
  .ol-gust {
    animation: ol-gust 9.1s ease-in-out var(--wait) infinite;
  }
  .ol-spray {
    animation: ol-spray 4.7s ease-in-out var(--wait) infinite alternate;
  }
  @keyframes ol-bough {
    from {
      transform: rotate(-0.4deg);
    }
    to {
      transform: rotate(0.5deg);
    }
  }
  /* The wind turns the leaves over: for a moment their silver undersides show. */
  @keyframes ol-gust {
    0%,
    46%,
    100% {
      opacity: 0.35;
    }
    62%,
    72% {
      opacity: 1;
    }
  }
  @keyframes ol-spray {
    from {
      transform: rotate(-2deg);
    }
    to {
      transform: rotate(4deg);
    }
  }
  :global([data-resting]) :is(.ol-bough, .ol-spray, .ol-gust) {
    animation-play-state: paused;
  }
  @media (prefers-reduced-motion: reduce) {
    .ol-bough,
    .ol-spray,
    .ol-gust {
      animation: none;
    }
  }
</style>
