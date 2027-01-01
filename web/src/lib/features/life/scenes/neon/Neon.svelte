<script module lang="ts">
  import Mini from "./Mini.svelte";

  export { Mini };
</script>

<script lang="ts">
  import { untrack } from "svelte";
  import { seeded } from "../../../../life/domain/misc";
  import { lidPath, useAir } from "../../art/air.svelte";
  import { mix } from "../../art/colour";
  import { lookAt, lookStyle, useDay } from "../../art/day.svelte";
  import Falling from "../../art/Falling.svelte";
  import { plantHabits, type Plant } from "../../art/lake/plants";
  import { pauseOffScreen } from "../../art/pause";
  import { FAIR, under } from "../../art/weather";
  import type { SceneProps } from "../../look.svelte";
  import { CAPES, farShore, FOOT, FRONDS, HORIZON, lightAt, LOOKS, MIRRORED, outlineOf, PALMS, RAILS, roofOf, RUNGS, SPLASHES, STEP, STRIPED_DISC, TOWERS, VANISH, windowsOf, type Palm } from "./city";
  import TubeFlower from "./TubeFlower.svelte";

  // A synthwave city by the sea. The sun sinks into the bay and comes back as a moon, the grid runs towards the reader,
  // and every habit is a flower bent from neon tube that is switched on when it is done.
  let { habits, time, onflower, sunrise = false, weather = FAIR, children }: SceneProps = $props();
  const id = $props.id();

  const day = useDay(() => time, untrack(() => sunrise));
  const shown = $derived(day.shown);
  const air = useAir(() => weather);
  const now = $derived(air.now);
  const look = $derived.by(() => {
    const { night, colours } = lookAt(LOOKS, shown);
    const { edge, grid, near, sun1, sun2 } = colours;
    // Clouds over this city hold its own light: they take only half of the colour, and nothing from what shines by itself or stands dark before it.
    // The light words need a deep sky: the fog itself lies lower, round the towers.
    return { night, colours: { ...under(colours, { ...now, cover: now.cover * 0.5, snow: now.snow * 0.6, fog: now.fog * 0.35 }, ["ground1", "ground2"], night), edge, grid, near, sun1, sun2 } };
  });
  const light = $derived(lightAt(shown));
  const plants = $derived(plantHabits(habits));
  const night = $derived(look.night);

  const random = seeded(21);
  const tenth = (value: number) => Math.round(value * 10) / 10;
  /** None behind the greeting. */
  const isClear = ({ x, y }: { x: number; y: number }) => x > 640 || y > 210 || y < 26;
  const stars = Array.from({ length: 54 }, () => ({ x: tenth(random() * 1440), y: tenth(8 + random() * 210), r: tenth(0.6 + random() * 1.1), delay: tenth(random() * 5) })).filter(isClear);
  const cityLights = TOWERS.map((tower, i) => windowsOf(tower, 40 + i));
  const west = farShore(-6, 530, 58, 5);
  const east = farShore(1000, 1450, 120, 11);
  /** The light on the water: shorter and further apart towards the reader. */
  const GLITTER = "M-88 6H88M-66 12H74M-80 19H52M-44 27H78M-70 36H40M-30 46H62";
  const LIDS = [
    { path: lidPath({ seed: 44, y: 96, widest: 420 }), seconds: 92, fill: "color-mix(in srgb, var(--s2), var(--s3) 46%)" },
    { path: lidPath({ seed: 12, y: 58, widest: 360 }), seconds: 70, fill: "color-mix(in srgb, var(--s2), var(--s3) 20%)" },
    { path: lidPath({ seed: 27, y: 18, widest: 300 }), seconds: 110, fill: "color-mix(in srgb, var(--s1), var(--s2) 60%)" },
  ];
  const BOLT = "M1040 112L1012 176H1034L1004 250L1058 160H1036L1062 112";
  const TRAIN_WINDOWS = "M12 9h9M27 9h9M42 9h9M66 9h9M81 9h9M96 9h9M120 9h9M135 9h9M150 9h6";
  const BOAT = "M-30 0H34L24 11H-20ZM0 -4V-52L28 -8ZM-5 -8V-42L-24 -8Z";
  const WHALE = "M-92 4C-84 -26 -46 -40 -6 -36C34 -32 58 -12 84 -14C92 -16 98 -28 112 -34C110 -24 106 -18 100 -12C108 -8 116 0 118 8C104 8 94 0 84 -4C62 10 34 26 -4 30C-44 34 -88 26 -92 4Z";
  const SNOW = "color-mix(in srgb, #f3edff, #8f8bd0 calc(var(--n) * 70%))";
  const BELLY = "M-88 10C-60 18 -30 18 -2 12M-78 18C-54 25 -30 25 -8 20M-60 25C-42 30 -24 30 -8 27";
</script>

{#snippet glow(d: string, colour: string, width: number)}
  <path {d} stroke={colour} stroke-width={width * 5} opacity=".14" />
  <path {d} stroke={colour} stroke-width={width * 2.4} opacity=".3" />
  <path {d} stroke="color-mix(in srgb, {colour}, #fff 45%)" stroke-width={width} />
{/snippet}

{#snippet tube({ habit, x, y, scale, isOpen, growth, delay }: Plant)}
  <g transform="translate({x} {y - 8}) scale({scale})">
    <!-- The same button for keyboards and screen readers is the habit's card. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <g class={{ spot: onflower }} data-habit={habit.id} onclick={() => onflower?.(habit)}>
      <title>{habit.name}</title>
      <rect x="-32" y="-126" width="64" height="136" fill="transparent" />
      <TubeFlower type={habit.flower} color={habit.c} share={Math.min(1, habit.val / habit.goal)} isLit={isOpen} {growth} {delay} />
    </g>
  </g>
{/snippet}

{#snippet palm({ x, y, scale, lean }: Palm)}
  <g transform="translate({x} {y}) scale({scale})">
    <path d="M-6 2C-4 -40 {lean - 10} -80 {lean - 3} -124H{lean + 3}C{lean - 2} -80 5 -40 7 2Z" fill="var(--near)" />
    <path d="M7 2C5 -40 {lean - 2} -80 {lean + 3} -124" fill="none" stroke="var(--edge)" stroke-width="1.5" opacity=".8" />
    <g transform="translate({lean} -124)">
      <g class="sway" style:--d="{(x % 7) / 7}s">
        {#each FRONDS as { turn, long } (turn)}
          <g transform="rotate({turn}) scale(1 {turn < -80 ? -1 : 1})">
            <path d="M0 0Q{long * 0.5} -15 {long} 13Q{long * 0.86} 11 {long * 0.8} 17Q{long * 0.7} 7 {long * 0.62} 14Q{long * 0.54} 3 {long * 0.44} 10Q{long * 0.34} 0 {long * 0.26} 6Q12 2 0 0Z" fill="var(--near)" />
            <path d="M0 0Q{long * 0.5} -15 {long} 13" fill="none" stroke="var(--edge)" stroke-width="1.5" opacity=".85" />
          </g>
        {/each}
      </g>
    </g>
  </g>
{/snippet}

<div class="lake" style={lookStyle(look)}>
  <svg class="scene" viewBox="0 0 1440 510" preserveAspectRatio="xMidYMax slice" aria-hidden="true" {@attach pauseOffScreen}>
    <defs>
      <linearGradient id="{id}-sky" x2="0" y2="1">
        <stop stop-color="var(--s1)" />
        <stop offset=".45" stop-color="var(--s2)" />
        <stop offset=".78" stop-color="var(--s3)" />
        <stop offset="1" stop-color="var(--s4)" />
      </linearGradient>
      <linearGradient id="{id}-sun" x2="0" y2="1"><stop stop-color="var(--sun1)" /><stop offset=".9" stop-color="var(--sun2)" /></linearGradient>
      <linearGradient id="{id}-moon" x2="0" y2="1"><stop stop-color="#f4feff" /><stop offset="1" stop-color="#4fdcff" /></linearGradient>
      <radialGradient id="{id}-halo">
        <stop offset=".25" stop-color={light.isSun ? "var(--sun2)" : "#38cfff"} stop-opacity=".6" />
        <stop offset="1" stop-color={light.isSun ? "var(--sun2)" : "#38cfff"} stop-opacity="0" />
      </radialGradient>
      <linearGradient id="{id}-sea" x2="0" y2="1"><stop stop-color="var(--sea1)" /><stop offset="1" stop-color="var(--sea2)" /></linearGradient>
      <linearGradient id="{id}-ground" x2="0" y2="1"><stop stop-color="var(--ground1)" /><stop offset="1" stop-color="var(--ground2)" /></linearGradient>
      <linearGradient id="{id}-tower" x2="0" y2="1"><stop stop-color="var(--near)" /><stop offset="1" stop-color="var(--far)" /></linearGradient>
      <linearGradient id="{id}-fog" x2="0" y2="1"><stop stop-color="var(--s3)" stop-opacity="0" /><stop offset=".6" stop-color="color-mix(in srgb, var(--s3), var(--s4) 40%)" stop-opacity=".62" /><stop offset="1" stop-color="color-mix(in srgb, var(--s3), var(--s4) 40%)" stop-opacity=".4" /></linearGradient>
      {#each MIRRORED as { x, colour } (x)}<radialGradient id="{id}-wet{colour.slice(1)}"><stop stop-color={colour} stop-opacity=".62" /><stop offset=".5" stop-color={colour} stop-opacity=".22" /><stop offset="1" stop-color={colour} stop-opacity="0" /></radialGradient>{/each}
      <clipPath id="{id}-street"><rect y={FOOT} width="1440" height="140" /></clipPath>
      <linearGradient id="{id}-mist" x2="0" y2="1"><stop stop-color="var(--ground1)" /><stop offset=".35" stop-color="var(--ground1)" stop-opacity="0" /></linearGradient>
    </defs>

    <!-- Sky, sun and moon -->
    <rect width="1440" height={HORIZON + 4} fill="url(#{id}-sky)" />
    {#if night > 0.3}
      <g opacity={Math.min(1, (night - 0.3) * 1.5) * air.open}>
        {#each stars as { x, y, r, delay }, i (i)}<circle class="tw" cx={x} cy={y} {r} fill={i % 5 ? "#dff6ff" : "#ff9be0"} style:animation-delay="{-delay}s" />{/each}
      </g>
    {/if}
    <g class="disc" opacity={air.open} style:--lx="{VANISH}px" style:--ly="{light.y.toFixed(1)}px">
      <circle r="250" fill="url(#{id}-halo)" />
      {#if light.isSun}
        <path d={STRIPED_DISC} fill="url(#{id}-sun)" />
      {:else}
        <g transform="scale(.66)">
          <circle r="104" fill="none" stroke="#5fe3ff" stroke-width="3" opacity=".45" />
          <path d={STRIPED_DISC} fill="url(#{id}-moon)" />
          <g fill="#5fc9ea" opacity=".45"><circle cx="-34" cy="-34" r="15" /><circle cx="22" cy="-52" r="9" /><circle cx="36" cy="-18" r="18" /></g>
        </g>
      {/if}
    </g>
    {#if air.closed > 0}
      <!-- Clouds, lit from below by the city -->
      <g opacity={air.closed} transform="translate(0 {(air.closed - 1) * 70})">
        {#each LIDS as { path, seconds, fill } (seconds)}<path class="lid" d={path} {fill} stroke="color-mix(in srgb, var(--s3), var(--s4) 60%)" stroke-width="1.5" stroke-opacity=".5" style:animation-duration="{seconds}s" />{/each}
      </g>
    {/if}
    {#if now.thunder > 0.5}<g class="bolt" fill="none" stroke-linejoin="round" stroke-linecap="round"><rect width="1440" height={HORIZON} fill="#b7a6ff" opacity=".3" />{@render glow(BOLT, "#8df0ff", 2.4)}</g>{/if}
    <!-- Traffic in the air -->
    <g opacity={0.35 + night * 0.65} stroke-linecap="round">
      <path class="hop" d="M0 0h9" stroke="#ff5d8f" stroke-width="2.6" />
      <path class="hop back" d="M0 0h7" stroke="#7df3ff" stroke-width="2.2" />
    </g>

    <!-- The far shore and the bay -->
    <g fill="var(--far)"><path d={CAPES} /><path d={west.blocks} /><path d={east.blocks} /></g>
    <g stroke-width="2.2" opacity={0.25 + night * 0.7}><path d={west.lights} stroke="#ffb9ea" /><path d={east.lights} stroke="#9ceeff" /></g>
    <rect y={HORIZON} width="1440" height="64" fill="url(#{id}-sea)" />
    <path d="M0 {HORIZON}H1440" stroke="var(--s4)" stroke-width="1.6" opacity=".8" />
    <g transform="translate({VANISH} {HORIZON})" stroke={light.isSun ? "var(--sun1)" : "#8cecff"} stroke-width="3" stroke-linecap="round" opacity={0.75 * air.open}><path class="flow" d={GLITTER} /></g>
    <g class="flow" stroke-width="2" stroke-linecap="round" opacity=".6">
      <path d="M40 326h18M120 334h26M206 328h16M286 338h30M356 327h20M430 334h22M520 328h14" stroke="#ff9be0" />
      <path d="M84 341h20M170 346h24M330 349h26M470 344h20M690 338h22M740 350h30" stroke="var(--edge)" />
    </g>

    {#if now.fog > 0.02}<rect y="120" width="1440" height="262" fill="url(#{id}-fog)" opacity={now.fog} />{/if}

    <!-- The monorail over the bay -->
    <path d="M120 304V340M320 304V340M520 304V340M800 304V346M1000 304V346" stroke="var(--near)" stroke-width="5" />
    <path d="M0 305H1440" stroke="var(--near)" stroke-width="7" />
    <path d="M0 309H1440" stroke="var(--edge)" stroke-width="1.6" opacity=".9" />
    <g class="train">
      <g transform="translate(0 285)">
        <path d="M6 0H146Q166 2 172 16H0V6Q0 0 6 0Z" fill="var(--near)" />
        <path d={TRAIN_WINDOWS} stroke="#ffe9a6" stroke-width="6" />
        <path d="M0 16.5H172" stroke="#ff4fb8" stroke-width="2.4" />
        <path d="M172 15l34 5h-34Z" fill="#fff3c4" opacity=".5" />
      </g>
    </g>

    <!-- A sailing boat drawn in light -->
    <g transform="translate(628 350)">
      <g class="rowb" fill="none" stroke-linecap="round" stroke-linejoin="round">
        <path d={BOAT} fill="var(--near)" />
        {@render glow(BOAT, "#5ff2ff", 1.7)}
      </g>
      <path class="flow" d="M-22 16H20M-12 21H14" stroke="#5ff2ff" stroke-width="2" stroke-linecap="round" />
    </g>

    <!-- The city -->
    {#each TOWERS as tower, i (tower.x)}
      {@const middle = tower.x + tower.width / 2}
      <path d={outlineOf(tower)} fill="url(#{id}-tower)" stroke="var(--edge)" stroke-width="1.7" stroke-opacity=".75" />
      {#if now.snow > 0.02}<path d={roofOf(tower)} fill="none" stroke={SNOW} stroke-width="5" stroke-linejoin="round" stroke-linecap="round" opacity={now.snow} />{/if}
      {#if tower.roof === "mast"}
        <path d="M{middle} {tower.top}V{tower.top - 36}M{middle - 9} {tower.top - 12}H{middle + 9}M{middle - 5} {tower.top - 26}H{middle + 5}" stroke="var(--edge)" stroke-width="1.8" />
        <circle class="tw" cx={middle} cy={tower.top - 38} r="3.4" fill="#ff3d6e" />
      {/if}
      <g stroke-width="5" opacity={0.3 + night * 0.65}>
        <path d={cityLights[i]!.steady} stroke={tower.light} />
        <path class="tw slow" style:animation-delay="{-i * 1.7}s" d={cityLights[i]!.restless} stroke="#fff" />
      </g>
    {/each}

    {#if now.fog > 0.02}<rect y="120" width="1440" height="262" fill="url(#{id}-fog)" opacity={now.fog * 0.8} />{/if}
    <!-- Holograms over the roofs: a whale, a cocktail, a heart -->
    <g transform="translate(1088 116) scale(.7)" opacity={0.55 + night * 0.45}>
      <g class="swim" fill="none" stroke-linecap="round" stroke-linejoin="round">
        <path d={WHALE} fill="#49e6ff" fill-opacity=".1" />
        {@render glow(WHALE, "#49e6ff", 2.2)}
        <path d={BELLY} stroke="#9ff4ff" stroke-width="1.6" opacity=".7" />
        <path d="M-10 26C-4 42 10 50 24 50C22 40 14 30 6 26" stroke="#9ff4ff" stroke-width="2" />
        <circle cx="-62" cy="0" r="3.4" fill="#eaffff" />
        <path class="tw" d="M-44 -46C-46 -58 -54 -62 -60 -60M-44 -46C-42 -58 -34 -62 -28 -60" stroke="#ff9be0" stroke-width="2.2" />
      </g>
    </g>
    <g transform="translate(1331 236)" fill="none" stroke-linecap="round" stroke-linejoin="round">
      <rect x="-26" y="-34" width="52" height="66" rx="6" fill="var(--near)" stroke="#ff5fb8" stroke-width="1.6" />
      {@render glow("M-14 -14H14L0 4ZM0 4V20M-8 20H8M4 -14L12 -26", "#ff5fb8", 2)}
    </g>
    <g transform="translate(1117 262)" fill="none" stroke-linejoin="round">
      <rect x="-21" y="-18" width="42" height="40" rx="6" fill="var(--near)" />
      <g class="tw slow">{@render glow("M0 14C-20 0 -12 -14 0 -5C12 -14 20 0 0 14Z", "#ffb13d", 2)}</g>
    </g>

    <!-- The road along the shore -->
    <rect y={FOOT - 2} width="1440" height="32" fill="var(--near)" />
    <path d="M0 {FOOT - 1}H1440" stroke="var(--grid)" stroke-width="6" opacity=".25" />
    <path d="M0 {FOOT - 1}H1440" stroke="var(--grid)" stroke-width="1.8" />
    <path d="M0 390H1440" stroke="#ffd98a" stroke-width="1.6" stroke-dasharray="26 30" opacity=".55" />
    <g class="car">
      <g transform="translate(0 400)">
        <path d="M-190 -9H0" stroke="#ff2f5e" stroke-width="3.4" stroke-linecap="round" opacity=".5" />
        <path d="M-120 -13H0" stroke="#ff7a96" stroke-width="1.8" stroke-linecap="round" opacity=".8" />
        <path d="M0 -4V-15L20 -18L38 -28H66L88 -17L118 -11L122 -4Z" fill="#12082e" stroke="#ff4fb8" stroke-width="2" stroke-linejoin="round" />
        <path d="M27 -18L41 -25H52V-18ZM56 -25H65L78 -18H56Z" fill="#7df3ff" opacity=".85" />
        <path d="M0 -13H7" stroke="#ff2f5e" stroke-width="4" />
        <path d="M118 -9l62 9h-62Z" fill="#fff3c4" opacity=".35" />
        <path d="M6 -8H116" stroke="#7df3ff" stroke-width="1.4" />
        <g fill="#05030f" stroke="#7df3ff" stroke-width="2"><circle cx="26" cy="-3" r="7.5" /><circle cx="97" cy="-3" r="7.5" /></g>
      </g>
    </g>

    <!-- The ground: a wet plaza with a grid of light -->
    <rect y="402" width="1440" height="108" fill="url(#{id}-ground)" />
    <svg y="402" width="1440" height="108" viewBox="0 402 1440 108">
      <g transform="translate({VANISH} {HORIZON})" fill="none" stroke="var(--grid)">
        <path d={RAILS} stroke-width="5" opacity=".13" />
        <path d={RAILS} stroke-width="1.5" opacity=".75" />
        <g class="rungs" style:--step={STEP}><path d={RUNGS} stroke-width="1.7" opacity=".8" vector-effect="non-scaling-stroke" /></g>
        <g opacity={0.32 * air.open}><path class="flow" d="M-96 96H96M-120 108H78M-88 124H128M-140 142H104M-90 164H150" stroke={light.isSun ? "var(--sun2)" : "#38cfff"} stroke-width="5" stroke-linecap="round" /></g>
      </g>
    </svg>
    <rect y="402" width="1440" height="108" fill="url(#{id}-mist)" />
    <path d="M0 403H1440" stroke="var(--grid)" stroke-width="2" />
    {#if now.rain > 0.02}
      <!-- Wet, it keeps every sign once more -->
      <g opacity={Math.min(1, now.rain * 1.2)}>
        {#each MIRRORED as { x, width, colour } (x)}<ellipse cx={x} cy="380" rx={width} ry="118" clip-path="url(#{id}-street)" fill="url(#{id}-wet{colour.slice(1)})" />{/each}
        <g fill="none" stroke="color-mix(in srgb, var(--grid), #fff 55%)" stroke-width="1.5">
          {#each SPLASHES as { x, y, r, late } (x)}<ellipse class="ring0" cx={x} cy={y} rx={r} ry={r * 0.3} style:animation-delay="{late}s" />{/each}
        </g>
      </g>
    {/if}

    {#each PALMS as one (one.x)}{@render palm(one)}{/each}

    <!-- A cat on the kerb watches the bay -->
    <g transform="translate(560 402)" stroke-linecap="round" stroke-linejoin="round">
      <path class="tail" d="M12 -3C24 -3 27 -12 23 -19" fill="none" stroke="var(--near)" stroke-width="5" />
      <path d="M-12 0C-14 -14 -8 -22 -7 -26L-9 -37L-2 -32H5L11 -37L10 -26C12 -20 16 -10 14 0Z" fill="var(--near)" stroke="var(--edge)" stroke-width="1.5" />
      <path class="blink" d="M-2.6 -27v1.6M5 -27v1.6" stroke="#f7ff7a" stroke-width="2.6" />
    </g>

    {#each plants as plant (plant.habit.id)}{#if plant.isBack}{@render tube(plant)}{/if}{/each}
    {#each plants as plant (plant.habit.id)}{#if !plant.isBack}{@render tube(plant)}{/if}{/each}
  </svg>
  <!-- Lightning is behind the city: what shines in front of it stays as it is -->
  <Falling weather={{ ...now, thunder: 0 }} {night} rain={mix("#ffd3f0", "#a5ecff", night)} snow={mix("#ffffff", "#d9d6ff", night)} />
  {@render children?.(shown)}
</div>

<style>
  .disc {
    transform: translate(var(--lx), var(--ly));
  }
  /* A phone's greeting reaches across the picture: the sun stays below it. */
  @media (max-width: 767px) {
    .disc {
      transform: translate(var(--lx), max(var(--ly), 250px));
    }
  }
  .lid {
    animation: pp-drift 60s ease-in-out infinite alternate;
  }
  .ring0 {
    transform-box: fill-box;
    transform-origin: center;
    animation: spread 1.7s ease-out infinite;
  }
  .bolt {
    opacity: 0;
    animation: strike 13s linear infinite;
  }
  .rungs {
    animation: run 3.4s linear infinite;
  }
  .train {
    animation: pass 34s linear infinite;
  }
  .car {
    animation: drive 19s linear -5s infinite;
  }
  .hop {
    animation: hop 23s linear infinite;
  }
  .hop.back {
    animation: hop-back 31s linear -12s infinite;
  }
  .swim {
    animation: swim 9s ease-in-out infinite alternate;
  }
  .tail {
    transform-origin: 12px -3px;
    animation: tail 3.6s ease-in-out infinite alternate;
  }
  .blink {
    animation: blink 6s step-end infinite;
  }
  .slow {
    animation-duration: 6s;
  }
  :global([data-resting]) :is(.rungs, .train, .car, .hop, .swim, .tail, .blink) {
    animation-play-state: paused;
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
  @keyframes strike {
    0%,
    61.4%,
    67%,
    100% {
      opacity: 0;
    }
    62%,
    65% {
      opacity: 1;
    }
    63.5% {
      opacity: 0.3;
    }
  }
  @keyframes run {
    to {
      transform: scale(var(--step));
    }
  }
  @keyframes pass {
    from {
      transform: translateX(-240px);
    }
    to {
      transform: translateX(1700px);
    }
  }
  @keyframes drive {
    from {
      transform: translateX(-220px);
    }
    70%,
    to {
      transform: translateX(1680px);
    }
  }
  @keyframes hop {
    from {
      transform: translate(1480px, 254px);
    }
    to {
      transform: translate(760px, 226px);
    }
  }
  @keyframes hop-back {
    from {
      transform: translate(790px, 248px);
    }
    to {
      transform: translate(1480px, 128px);
    }
  }
  @keyframes swim {
    from {
      transform: translate(18px, 6px) rotate(3deg);
    }
    to {
      transform: translate(-22px, -8px) rotate(-3deg);
    }
  }
  @keyframes tail {
    from {
      transform: rotate(-10deg);
    }
    to {
      transform: rotate(16deg);
    }
  }
  @keyframes blink {
    0%,
    100% {
      opacity: 1;
    }
    94% {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .rungs,
    .hop,
    .swim,
    .tail,
    .blink,
    .lid,
    .bolt {
      animation: none;
    }
    .ring0 {
      animation: none;
      opacity: 0.5;
    }
    .train {
      animation: none;
      transform: translateX(240px);
    }
    .car {
      animation: none;
      transform: translateX(420px);
    }
  }
</style>
