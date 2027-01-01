<script module lang="ts">
  import Mini from "./Mini.svelte";

  export { Mini };
</script>

<script lang="ts">
  import { untrack } from "svelte";
  import { isDone } from "../../../../life/domain/habits";
  import { useAir } from "../../art/air.svelte";
  import { mix } from "../../art/colour";
  import { lookAt, lookStyle, useDay } from "../../art/day.svelte";
  import Falling from "../../art/Falling.svelte";
  import { pauseOffScreen } from "../../art/pause";
  import { FAIR } from "../../art/weather";
  import type { SceneProps } from "../../look.svelte";
  import Giant from "./Giant.svelte";
  import { CITIES, CLOUDS, FLECKS } from "./ground";
  import { HOURS, LIMB, limbAt, SHOWER, sunAt } from "./sky";
  import { HAZE, STARS } from "./stars";
  import World from "./World.svelte";
  import { placeWorlds, R, type Place } from "./worlds";

  /** A photograph from orbit: the limb of a planet, deep space, and every habit a world over it that the sun lights when it is done. */
  let { habits, time, onflower, sunrise = false, weather = FAIR, children }: SceneProps = $props();
  const id = $props.id();

  const day = useDay(() => time, untrack(() => sunrise));
  const look = $derived(lookAt(HOURS, day.shown));
  const sun = $derived(sunAt(day.shown));
  // There is no weather up here. The clouds are on the planet below; what falls is ice dust, and for rain a shower of shooting stars.
  const air = useAir(() => weather);
  const now = $derived(air.now);
  const places = $derived(placeWorlds(habits));
  const sunwardOf = (x: number, y: number) => (Math.atan2(sun.y - y, sun.x - x) * 180) / Math.PI;

  const GIANT = { x: 1128, y: 158 };
  /** How high the air stands over the ground, and how deep the daylight colours it under the limb. */
  const AIR = 58;
  const edge = (over: number) => (LIMB.r + over) / (LIMB.r + AIR);
  const CITY_LIGHT = [
    { width: 0.8, colour: "#c98a3c", opacity: 0.5 },
    { width: 1.1, colour: "#eda54c", opacity: 0.7 },
    { width: 1.5, colour: "#ffc877", opacity: 0.9 },
    { width: 2.1, colour: "#fff0cd", opacity: 1 },
  ];
  const FLECK_LIGHT = [0.2, 0.34, 0.6];
  const STORMS = [
    { x: 662, down: 36, size: 26, seconds: 13, delay: 0 },
    { x: 1246, down: 22, size: 18, seconds: 17, delay: -6 },
  ];
  /** A front of them, along the whole limb. */
  const FRONT = [
    { x: 470, down: 40, size: 38, seconds: 9, delay: -3 },
    { x: 820, down: 24, size: 30, seconds: 11, delay: -7 },
    { x: 960, down: 62, size: 62, seconds: 13, delay: -2 },
    { x: 1130, down: 30, size: 36, seconds: 8, delay: -5 },
    { x: 1370, down: 54, size: 50, seconds: 12, delay: -9 },
  ];
</script>

{#snippet world({ habit, x, y, scale, delay }: Place)}
  <g transform="translate({x} {y}) scale({scale})">
    <!-- The same button for keyboards and screen readers is the habit's card. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <g class={{ spot: onflower }} data-habit={habit.id} onclick={() => onflower?.(habit)}>
      <title>{habit.name}</title>
      <circle r={Math.max(R * 1.4, 26 / scale)} fill="transparent" />
      <World type={habit.flower} color={habit.c} lit={isDone(habit)} share={habit.val / habit.goal} sunward={sunwardOf(x, y)} {delay} />
    </g>
  </g>
{/snippet}

{#snippet storm({ x, down, size, seconds, delay }: (typeof STORMS)[number])}
  <ellipse class="os-storm" cx={x} cy={limbAt(x) + down} rx={size} ry={size * 0.3} fill="url(#{id}-flash)" style:animation-duration="{seconds}s" style:animation-delay="{delay}s" />
{/snippet}

{#snippet clouds(when: "day" | "night")}
  {#if when === "day"}
    {#each CLOUDS as { x, y, rx, ry, turn, opacity }, i (i)}<ellipse {rx} {ry} transform="translate({x} {y}) rotate({turn})" fill="url(#{id}-cloud)" {opacity} />{/each}
  {/if}
  {#each FLECKS as path, i (i)}<path d={path} fill="none" stroke={when === "day" ? "#fff" : "#9fb4d8"} stroke-width={0.7 + i * 0.25} stroke-linecap="round" opacity={FLECK_LIGHT[i]} />{/each}
{/snippet}

<!-- The same clouds once more, seen in a mirror: together they leave few gaps. The limb is as round on both sides. -->
{#snippet closed(when: "day" | "night")}
  <g transform="translate({LIMB.x * 2} 0) scale(-1 1)">
    {#each CLOUDS as { x, y, rx, ry, turn, opacity }, i (i)}<ellipse {rx} ry={ry * 1.5} transform="translate({x} {y}) rotate({turn})" fill="url(#{id}-cloud)" {opacity} />{/each}
  </g>
  {@render clouds(when)}
  {#if when === "night"}{@render clouds("day")}{/if}
{/snippet}

<div class="lake space" style="{lookStyle(look)};--sx:{sun.x.toFixed(1)}px;--sy:{sun.y.toFixed(1)}px;--veil:{mix('#a9bddb', '#4a5d85', look.night)}">
  <svg class="scene" viewBox="0 0 1440 510" preserveAspectRatio="xMidYMax slice" aria-hidden="true" {@attach pauseOffScreen}>
    <defs>
      {#each [["glow", "#a9b6e0"], ["warm", "#e6cfb4"], ["rose", "#d86f86"], ["dust", "#000000"], ["cloud", "#ffffff"]] as [kind, colour] (kind)}
        <radialGradient id="{id}-{kind}">
          <stop stop-color={colour} />
          <stop offset=".4" stop-color={colour} stop-opacity=".56" />
          <stop offset="1" stop-color={colour} stop-opacity="0" />
        </radialGradient>
      {/each}
      <radialGradient id="{id}-sun">
        <stop stop-color="#fff" />
        <stop offset=".05" stop-color="#fff" stop-opacity=".94" />
        <stop offset=".09" stop-color="#fff4e0" stop-opacity=".5" />
        <stop offset=".24" stop-color="var(--hair)" stop-opacity=".17" />
        <stop offset=".55" stop-color="var(--air)" stop-opacity=".05" />
        <stop offset="1" stop-color="var(--air)" stop-opacity="0" />
      </radialGradient>
      <!-- Daylight comes over the limb and moves down towards the ship -->
      <radialGradient id="{id}-day" gradientUnits="userSpaceOnUse" cx={LIMB.x} cy={LIMB.y} r={LIMB.r}>
        <stop offset={1 - sun.deep / LIMB.r} stop-color="#fff" stop-opacity="0" />
        <stop offset={1 - (sun.deep * 0.5) / LIMB.r} stop-color="#fff" stop-opacity=".5" />
        <stop offset="1" stop-color="#fff" />
      </radialGradient>
      <linearGradient id="{id}-along" gradientUnits="userSpaceOnUse" x1={sun.x - sun.reach} x2={sun.x + sun.reach}>
        <stop stop-color="#fff" stop-opacity="0" />
        <stop offset=".3" stop-color="#fff" stop-opacity=".34" />
        <stop offset=".5" stop-color="#fff" />
        <stop offset=".7" stop-color="#fff" stop-opacity=".34" />
        <stop offset="1" stop-color="#fff" stop-opacity="0" />
      </linearGradient>
      <mask id="{id}-by-day" maskUnits="userSpaceOnUse" x="0" y="0" width="1440" height="510"><rect width="1440" height="510" fill="url(#{id}-day)" /></mask>
      <mask id="{id}-near-sun" maskUnits="userSpaceOnUse" x="0" y="0" width="1440" height="510"><rect width="1440" height="510" fill="url(#{id}-along)" /></mask>
      <radialGradient id="{id}-air" gradientUnits="userSpaceOnUse" cx={LIMB.x} cy={LIMB.y} r={LIMB.r + AIR}>
        <stop offset={edge(-2.4)} stop-color="var(--hair)" stop-opacity="0" />
        <stop offset={edge(-0.6)} stop-color="var(--hair)" stop-opacity="1" />
        <stop offset={edge(0.8)} stop-color="var(--hair)" stop-opacity=".9" />
        <stop offset={edge(2.6)} stop-color="var(--low)" stop-opacity=".62" />
        <stop offset={edge(8)} stop-color="var(--air)" stop-opacity=".5" />
        <stop offset={edge(16)} stop-color="var(--air)" stop-opacity=".25" />
        <stop offset={edge(30)} stop-color="var(--air)" stop-opacity=".08" />
        <stop offset="1" stop-color="var(--air)" stop-opacity="0" />
      </radialGradient>
      <!-- The air of the night glows by itself, faint and green -->
      <radialGradient id="{id}-airglow" gradientUnits="userSpaceOnUse" cx={LIMB.x} cy={LIMB.y} r={LIMB.r + AIR}>
        <stop offset={edge(12)} stop-color="#7f9a4a" stop-opacity="0" />
        <stop offset={edge(23)} stop-color="#8fa257" stop-opacity=".17" />
        <stop offset={edge(32)} stop-color="#8fa257" stop-opacity="0" />
      </radialGradient>
      <radialGradient id="{id}-flare">
        <stop stop-color="#fff" stop-opacity=".95" />
        <stop offset=".18" stop-color="var(--hair)" stop-opacity=".5" />
        <stop offset=".5" stop-color="var(--low)" stop-opacity=".14" />
        <stop offset="1" stop-color="var(--low)" stop-opacity="0" />
      </radialGradient>
      <radialGradient id="{id}-sea" gradientUnits="userSpaceOnUse" cx={LIMB.x} cy={LIMB.y} r={LIMB.r}>
        <stop offset={1 - 130 / LIMB.r} stop-color="#0c2f66" />
        <stop offset={1 - 70 / LIMB.r} stop-color="#1b569f" />
        <stop offset={1 - 26 / LIMB.r} stop-color="#4b8bd0" />
        <stop offset={1 - 8 / LIMB.r} stop-color="#9cc7f0" />
        <stop offset="1" stop-color="#e2f1ff" />
      </radialGradient>
      <!-- Under a closed cover of clouds, by day and by night -->
      <radialGradient id="{id}-deck" gradientUnits="userSpaceOnUse" cx={LIMB.x} cy={LIMB.y} r={LIMB.r}>
        <stop offset={1 - 130 / LIMB.r} stop-color={now.rain > 0.1 ? "#33435a" : "#4f6785"} />
        <stop offset={1 - 60 / LIMB.r} stop-color={now.rain > 0.1 ? "#56687f" : "#7f96b3"} />
        <stop offset={1 - 12 / LIMB.r} stop-color="#c3d2e3" />
        <stop offset="1" stop-color="#fbfdff" />
      </radialGradient>
      <radialGradient id="{id}-lid" gradientUnits="userSpaceOnUse" cx={LIMB.x} cy={LIMB.y} r={LIMB.r}>
        <stop offset={1 - 110 / LIMB.r} stop-color={now.snow > 0.1 ? "#111a2a" : "#070a11"} />
        <stop offset="1" stop-color={now.snow > 0.1 ? "#22304a" : "#121927"} />
      </radialGradient>
      <!-- Fog: the thin air swells up -->
      <radialGradient id="{id}-veil" gradientUnits="userSpaceOnUse" cx={LIMB.x} cy={LIMB.y} r={LIMB.r + 210}>
        <stop offset={(LIMB.r - 60) / (LIMB.r + 210)} stop-color="var(--veil)" stop-opacity=".2" />
        <stop offset={LIMB.r / (LIMB.r + 210)} stop-color="var(--veil)" stop-opacity=".62" />
        <stop offset={(LIMB.r + 70) / (LIMB.r + 210)} stop-color="var(--veil)" stop-opacity=".26" />
        <stop offset="1" stop-color="var(--veil)" stop-opacity="0" />
      </radialGradient>
      <radialGradient id="{id}-ground" gradientUnits="userSpaceOnUse" cx={LIMB.x} cy={LIMB.y} r={LIMB.r}>
        <stop offset={1 - 110 / LIMB.r} stop-color="#020306" />
        <stop offset="1" stop-color="#070b14" />
      </radialGradient>
      <radialGradient id="{id}-flash">
        <stop stop-color="#e6edff" stop-opacity=".9" />
        <stop offset=".3" stop-color="#9fb8ff" stop-opacity=".4" />
        <stop offset="1" stop-color="#6f8cff" stop-opacity="0" />
      </radialGradient>
      <linearGradient id="{id}-trail">
        <stop stop-color="#bfe6ff" stop-opacity="0" />
        <stop offset="1" stop-color="#fff" />
      </linearGradient>
    </defs>
    <rect width="1440" height="510" fill="#000" />

    <!-- Deep space -->
    <g opacity={1 - air.closed * 0.3 - now.fog * 0.35}>
    <g class="os-band">
      {#each HAZE as { x, y, rx, ry, turn, kind, opacity }, i (i)}
        <ellipse {rx} {ry} transform="translate({x} {y}) rotate({turn})" fill="url(#{id}-{kind})" {opacity} />
      {/each}
    </g>
    <g class="os-stars" fill="none" stroke-linecap="round">
      {#each STARS as { path, width, colour, opacity }, i (i)}<path d={path} stroke={colour} stroke-width={width} {opacity} />{/each}
    </g>
    </g>
    <g class="os-giant"><g transform="translate({GIANT.x} {GIANT.y})"><Giant sunward={sunwardOf(GIANT.x, GIANT.y)} /></g></g>

    {#if sun.up < 560}<circle class="sunpos" r="190" fill="url(#{id}-sun)" />{/if}

    <!-- The planet below -->
    <circle cx={LIMB.x} cy={LIMB.y} r={LIMB.r} fill="url(#{id}-ground)" />
    <g opacity={1 - air.closed * 0.88}><g class="os-cities" fill="none" stroke-linecap="round">
      {#each CITIES as path, i (i)}<path d={path} stroke={CITY_LIGHT[i]!.colour} stroke-width={CITY_LIGHT[i]!.width} opacity={CITY_LIGHT[i]!.opacity} />{/each}
    </g></g>
    {#if air.closed > 0}
      <circle cx={LIMB.x} cy={LIMB.y} r={LIMB.r} fill="url(#{id}-lid)" opacity={air.closed * 0.9} />
      <g opacity={air.closed * (0.14 + now.snow * 0.1)}>{@render closed("night")}</g>
    {/if}
    <g opacity=".12">{@render clouds("night")}</g>
    <g opacity={look.night}>
      {#each STORMS as one (one.x)}{@render storm(one)}{/each}
    </g>
    {#if sun.deep > 0.5}
    <g mask="url(#{id}-near-sun)"><g mask="url(#{id}-by-day)">
      <circle cx={LIMB.x} cy={LIMB.y} r={LIMB.r} fill="url(#{id}-sea)" />
      {#if air.closed > 0}
        <g opacity={air.closed}>
          <circle cx={LIMB.x} cy={LIMB.y} r={LIMB.r} fill="url(#{id}-deck)" />
          {@render closed("day")}
        </g>
      {/if}
      {@render clouds("day")}
    </g></g>
    {/if}
    {#if now.thunder > 0.5}{#each FRONT as one (one.x)}{@render storm(one)}{/each}{/if}
    {#if now.fog > 0.02}<circle cx={LIMB.x} cy={LIMB.y} r={LIMB.r + 210} fill="url(#{id}-veil)" opacity={now.fog * 0.55} />{/if}
    <circle cx={LIMB.x} cy={LIMB.y} r={LIMB.r + AIR} fill="url(#{id}-air)" opacity=".2" />
    <g mask="url(#{id}-near-sun)"><circle cx={LIMB.x} cy={LIMB.y} r={LIMB.r + AIR} fill="url(#{id}-air)" /></g>
    <circle cx={LIMB.x} cy={LIMB.y} r={LIMB.r + AIR} fill="url(#{id}-airglow)" opacity={look.night} />
    {#if sun.blaze > 0}
      <g class="sunpos" opacity={sun.blaze}>
        <ellipse rx="330" ry="15" fill="url(#{id}-flare)" opacity=".8" />
        <circle r="60" fill="url(#{id}-flare)" />
        <circle r="7" fill="#fff" />
      </g>
    {/if}

    {#if now.rain > 0.02}
      {#each SHOWER.slice(0, Math.ceil(now.rain * SHOWER.length)) as { x, y, scale, seconds, delay } (x)}
        <g transform="translate({x} {y}) rotate(38) scale({scale})"><path class="os-shower" d="M-150 -.6L0 -1.2V1.2L-150 .6Z" fill="url(#{id}-trail)" style:animation-duration="{seconds}s" style:animation-delay="{delay}s" /></g>
      {/each}
    {/if}
    <g class="os-meteor"><path d="M-70 -.5L0 -.9V.9L-70 .5Z" fill="url(#{id}-trail)" /></g>

    <!-- The station -->
    <g class="os-station">
      <g transform="rotate(-9) scale(.5)">
        <path d="M-52 -1H52V1H-52Z" fill="#b9bec6" />
        <path d="M-50 -19H-43V-3H-50ZM-41 -19H-34V-3H-41ZM-50 3H-43V19H-50ZM-41 3H-34V19H-41ZM34 -19H41V-3H34ZM43 -19H50V-3H43ZM34 3H41V19H34ZM43 3H50V19H43Z" fill="#6a4a2c" />
        <path class="os-glint" d="M-50 -19H-43V-3H-50ZM-41 -19H-34V-3H-41ZM-50 3H-43V19H-50ZM-41 3H-34V19H-41ZM34 -19H41V-3H34ZM43 -19H50V-3H43ZM34 3H41V19H34ZM43 3H50V19H43Z" fill="#ffe6b8" />
        <path d="M-22 3H-14V15H-22ZM14 3H22V15H14Z" fill="#d9dde3" />
        <path d="M-4 -13Q0 -16 4 -13V13Q0 16 -4 13ZM-15 -4.500H15V3H-15Z" fill="#e8ebef" />
        <path d="M-4 0H4V13Q0 16 -4 13ZM-15 -.500H15V3H-15Z" fill="#8b919b" />
      </g>
    </g>

    {#each places as place (place.habit.id)}{@render world(place)}{/each}
  </svg>
  <div class="os-dust"><Falling weather={{ ...now, rain: 0, snow: now.snow * 0.6, thunder: 0 }} night={1} snow="#dbe7ff" pace={3} /></div>
  {@render children?.(day.shown)}
</div>

<style>
  .os-band {
    opacity: calc(0.1 + var(--n) * 0.9);
  }
  .os-stars {
    opacity: calc(0.4 + var(--n) * 0.6);
  }
  .os-cities {
    opacity: calc(0.12 + var(--n) * 0.88);
  }
  /* The greeting has the top of a phone; the giant hangs under it. */
  @media (max-width: 767px) {
    .os-giant {
      transform: translate(353px, 176px) scale(0.52);
    }
  }
  .os-station {
    animation: os-pass 150s linear infinite;
  }
  .os-glint {
    animation: os-glint 150s linear infinite;
  }
  .os-meteor {
    animation: os-meteor 41s linear infinite;
  }
  /* Small and far, as dust is. */
  .os-dust {
    position: absolute;
    width: 182%;
    height: 182%;
    transform: scale(0.55);
    transform-origin: 0 0;
    pointer-events: none;
  }
  .os-shower {
    opacity: 0;
    animation: os-shower 7s linear infinite;
  }
  .os-storm {
    animation: os-storm 13s linear infinite;
  }
  :global([data-resting]) :is(.os-station, .os-glint, .os-meteor, .os-storm) {
    animation-play-state: paused;
  }
  /* It is in the picture when the page opens. */
  @keyframes os-pass {
    0% {
      transform: translate(560px, 280px);
    }
    56% {
      transform: translate(1500px, 196px);
    }
    56.01% {
      transform: translate(-60px, 312px);
    }
    100% {
      transform: translate(560px, 280px);
    }
  }
  @keyframes os-glint {
    0%,
    5% {
      opacity: 0.15;
    }
    7.5% {
      opacity: 1;
    }
    10%,
    100% {
      opacity: 0.15;
    }
  }
  @keyframes os-meteor {
    0%,
    38% {
      transform: translate(640px, 300px) rotate(24deg) scaleX(0.1);
      opacity: 0;
    }
    38.5% {
      opacity: 1;
    }
    39.6%,
    100% {
      transform: translate(810px, 376px) rotate(24deg);
      opacity: 0;
    }
  }
  /* Gone in half a second; then a wait. */
  @keyframes os-shower {
    0% {
      transform: translateX(-90px) scaleX(0.1);
      opacity: 0;
    }
    2% {
      opacity: 0.9;
    }
    6% {
      opacity: 0.8;
    }
    9%,
    100% {
      transform: translateX(170px);
      opacity: 0;
    }
  }
  /* Lightning: two or three flashes close together, then a long dark. */
  @keyframes os-storm {
    0%,
    41%,
    42.4%,
    43.6%,
    45.8%,
    71%,
    72.2%,
    100% {
      opacity: 0;
    }
    41.4% {
      opacity: 0.8;
    }
    43% {
      opacity: 0.35;
    }
    44.2% {
      opacity: 1;
    }
    71.5% {
      opacity: 0.6;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .os-station,
    .os-glint,
    .os-meteor,
    .os-shower,
    .os-storm {
      animation: none;
    }
    .os-shower {
      opacity: 0.6;
    }
    .os-station {
      transform: translate(560px, 280px);
    }
    .os-glint {
      opacity: 0.4;
    }
    .os-meteor,
    .os-storm {
      opacity: 0;
    }
  }
</style>
