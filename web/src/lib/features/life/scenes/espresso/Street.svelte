<script lang="ts">
  import type { SceneWeather } from '../../art/weather';
  import { cityAt } from './hours';
  import { END, GLOWS, HOUSES, LIGHTS, SHOPS } from './street';

  /** The street behind the glass, out of focus: masses, one opening between them, and discs of light on a wet road. */
  let { hour, id, sun, now }: { hour: number; id: string; /** How strong the sun stands at the end of the street. */ sun: number; now: SceneWeather } = $props();
  /** Under clouds the street puts its lights on early. */
  const city = $derived(Math.min(1, cityAt(hour) + now.cover * 0.3));
  /** In the morning the sun comes over the roofs on the right, in the evening it stands in the street. */
  const sunX = $derived(hour < 12 ? 1052 : END.x);
  const sunY = $derived(hour < 12 ? 268 - (hour - 6) * 12 : 222 + (hour - 14.6) * 13);
  /** An edge out of focus: the shape again, wider and thinner. */
  const BLUR = Array.from({ length: 9 }, (_, i) => 4 + i * 5);
</script>

{#snippet soft(d: string, fill: string, edge = BLUR)}
  <g fill="none" stroke={fill} stroke-linejoin="round">
    {#each edge as width (width)}<path {d} stroke-width={width} opacity=".18" />{/each}
  </g>
  <path {d} {fill} />
{/snippet}

<defs>
  <linearGradient id="{id}-sky" x2="0" y2="1"><stop stop-color="var(--s1)" /><stop offset=".52" stop-color="var(--s2)" /><stop offset=".8" stop-color="var(--s3)" /></linearGradient>
  <radialGradient id="{id}-open"><stop stop-color="var(--glow)" stop-opacity=".95" /><stop offset=".3" stop-color="var(--glow)" stop-opacity=".5" /><stop offset="1" stop-color="var(--glow)" stop-opacity="0" /></radialGradient>
  <radialGradient id="{id}-sun"><stop stop-color="#fff8e4" /><stop offset=".62" stop-color="#fff0c8" stop-opacity=".95" /><stop offset="1" stop-color="#ffe0a0" stop-opacity="0" /></radialGradient>
  <linearGradient id="{id}-fog" x2="0" y2="1"><stop stop-color="var(--s2)" stop-opacity=".5" /><stop offset=".66" stop-color="var(--s3)" stop-opacity=".82" /><stop offset="1" stop-color="var(--s3)" stop-opacity=".5" /></linearGradient>
  {#each Object.entries(GLOWS) as [name, colour] (name)}
    <!-- A lens draws a point of light as a disc with a brighter rim. -->
    <radialGradient id="{id}-{name}"><stop stop-color={colour} stop-opacity=".62" /><stop offset=".8" stop-color={colour} stop-opacity=".7" /><stop offset=".92" stop-color={colour} stop-opacity=".92" /><stop offset="1" stop-color={colour} stop-opacity="0" /></radialGradient>
    <radialGradient id="{id}-{name}-wet"><stop stop-color={colour} stop-opacity=".7" /><stop offset="1" stop-color={colour} stop-opacity="0" /></radialGradient>
  {/each}
</defs>

<rect width="1440" height="400" fill="url(#{id}-sky)" />
<ellipse cx={END.x} cy="276" rx="330" ry="116" fill="url(#{id}-open)" />
{#if sun > 0}
  <g opacity={sun}>
    <circle cx={sunX} cy={sunY} r="150" fill="url(#{id}-open)" />
    <circle cx={sunX} cy={sunY} r="34" fill="url(#{id}-sun)" />
  </g>
{/if}

{#each HOUSES as { tone, d } (d)}
  {@render soft(d, `var(--${tone})`, tone === 'b1' ? BLUR.slice(0, 4) : BLUR)}
{/each}
{#if sun > 0}<circle cx={sunX} cy={sunY} r="92" fill="url(#{id}-open)" opacity={sun * 0.6} /><circle cx={sunX} cy={sunY} r="30" fill="url(#{id}-sun)" opacity={sun * 0.8} />{/if}

<rect y="306" width="1440" height="94" fill="var(--b3)" opacity=".5" />
<!-- The road, wet: it holds the light of the sky, and under every lamp a long shine. -->
{@render soft(`M${END.x - 30} 304H${END.x + 30}L1540 400H270Z`, 'var(--road)')}
<ellipse cx={END.x} cy="312" rx="230" ry="96" fill="url(#{id}-open)" opacity={0.75 + sun * 0.25} />
<ellipse cx={END.x} cy="352" rx="74" ry="80" fill="url(#{id}-open)" opacity={0.55 + sun * 0.45} />
{#if now.fog > 0.02}<rect width="1440" height="400" fill="url(#{id}-fog)" opacity={now.fog} />{/if}
<g opacity={city}>
  <!-- What the shops throw on the pavement. -->
  {#each SHOPS as { x, y, rx, ry } (x)}<ellipse cx={x} cy={y} {rx} {ry} fill="url(#{id}-amber-wet)" opacity=".42" />{/each}
  {#each LIGHTS as { x, r, glow, strength }, i (i)}
    {@const near = Math.abs(x - END.x) / 540}
    <ellipse cx={x} cy={312 + near * 52 + r * 0.6} rx={r * 0.72} ry={10 + r * 1.5} fill="url(#{id}-{glow}-wet)" opacity={strength * 0.6} />
  {/each}
  {#each LIGHTS as { x, y, r, glow, strength }, i (i)}<circle cx={x} cy={y} {r} fill="url(#{id}-{glow})" opacity={strength} />{/each}

  <!-- Now and then somebody comes down the street, and somebody drives away. -->
  <g class="comes">
    <ellipse cx="-17" cy="34" rx="12" ry="34" fill="url(#{id}-white-wet)" opacity=".6" /><ellipse cx="17" cy="34" rx="12" ry="34" fill="url(#{id}-white-wet)" opacity=".6" />
    <circle cx="-17" r="12" fill="url(#{id}-white)" /><circle cx="17" r="12" fill="url(#{id}-white)" />
  </g>
  <g class="leaves">
    <ellipse cx="-15" cy="30" rx="10" ry="30" fill="url(#{id}-red-wet)" opacity=".6" /><ellipse cx="15" cy="30" rx="10" ry="30" fill="url(#{id}-red-wet)" opacity=".6" />
    <circle cx="-15" r="9.500" fill="url(#{id}-red)" /><circle cx="15" r="9.500" fill="url(#{id}-red)" />
  </g>
</g>

<style>
  .comes,
  .leaves {
    opacity: 0;
    animation: esp-comes 19.7s infinite;
  }
  .leaves {
    animation: esp-leaves 27.1s -9s infinite;
  }
  /* What is far away hardly moves; near, it is gone in a moment. */
  @keyframes esp-comes {
    0% {
      opacity: 0;
      transform: translate(893px, 297px) scale(0.12);
      animation-timing-function: linear;
    }
    8% {
      opacity: 0.9;
      transform: translate(882px, 299px) scale(0.2);
      animation-timing-function: cubic-bezier(0.6, 0.02, 0.9, 0.5);
    }
    38% {
      opacity: 1;
      transform: translate(640px, 352px) scale(1.7);
      animation-timing-function: linear;
    }
    43%,
    100% {
      opacity: 0;
      transform: translate(440px, 400px) scale(2.6);
    }
  }
  @keyframes esp-leaves {
    0% {
      opacity: 0;
      transform: translate(1330px, 388px) scale(2.2);
      animation-timing-function: linear;
    }
    5% {
      opacity: 0.9;
      transform: translate(1190px, 358px) scale(1.7);
      animation-timing-function: cubic-bezier(0.1, 0.5, 0.4, 0.98);
    }
    42% {
      opacity: 0.9;
      transform: translate(928px, 299px) scale(0.2);
      animation-timing-function: linear;
    }
    50%,
    100% {
      opacity: 0;
      transform: translate(918px, 296px) scale(0.12);
    }
  }
  :global([data-resting]) :is(.comes, .leaves) {
    animation-play-state: paused;
  }
  @media (prefers-reduced-motion: reduce) {
    .comes,
    .leaves {
      animation: none;
    }
  }
</style>
