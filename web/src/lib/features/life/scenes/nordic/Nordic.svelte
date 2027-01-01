<script module lang="ts">
  import Mini from "./Mini.svelte";

  export { Mini };
</script>

<script lang="ts">
  import { untrack } from "svelte";
  import { isDone } from "../../../../life/domain/habits";
  import { seeded } from "../../../../life/domain/misc";
  import { useAir } from "../../art/air.svelte";
  import Bolt from "../../art/Bolt.svelte";
  import { lookAt, lookStyle, useDay } from "../../art/day.svelte";
  import Falling from "../../art/Falling.svelte";
  import { pauseOffScreen } from "../../art/pause";
  import Rings from "../../art/Rings.svelte";
  import { FAIR, inkUnder, under } from "../../art/weather";
  import type { SceneProps } from "../../look.svelte";
  import Aurora from "./Aurora.svelte";
  import Building from "./Building.svelte";
  import { plates, type Plates } from "./clouds";
  import { FAR, LEFT, RIGHT, type Facets } from "./facets";
  import { HOURS, lightAt } from "./hours";
  import { paintOf } from "./palette";
  import { buildVillage, WATERLINE, type Site } from "./village";
  import Wild from "./Wild.svelte";

  /** A fishing village at a fjord. Every habit is a house or a boat of it: grey under snow until somebody comes home. */
  let { habits, time, onflower, sunrise = false, weather = FAIR, children }: SceneProps = $props();
  const id = $props.id();

  const day = useDay(() => time, untrack(() => sunrise));
  const shown = $derived(day.shown);
  const clear = $derived(lookAt(HOURS, shown));
  const air = useAir(() => weather);
  const now = $derived(air.now);
  const LAND = ["f1", "f2", "cap", "a1", "a2", "g1", "g2", "g3", "r1"] as const;
  /** The air and the land change with the weather; painted wood keeps its colours. */
  const look = $derived.by(() => {
    const { red, roof, trim } = clear.colours;
    const colours = { ...under(clear.colours, now, LAND, clear.night), red, roof, trim };
    return { ...clear, colours: { ...colours, ink: inkUnder(colours.ink, colours.s1, now) } };
  });
  const light = $derived(lightAt(shown));
  const night = $derived(look.night);
  const village = $derived(buildVillage(habits));
  const style = $derived(`${lookStyle(look)};--sx:${light.x.toFixed(1)}px;--sy:${light.y.toFixed(1)}px;--nw-lit:${Math.max(night, air.closed * 0.4, now.fog * 0.7).toFixed(3)};--nw-white:${now.snow.toFixed(3)}`);
  const together = $derived(habits.filter(isDone).length / Math.max(1, habits.length));
  /** The lamp in the one cabin on the far shore, and on the boat. */
  const lamp = $derived(shown >= 16.4 || shown < 7 || air.closed > 0.5 ? "#ffd27a" : "var(--a3)");

  const random = seeded(7);
  const whole = (value: number) => Math.round(value);
  const dots = (count: number, width: number, height: number, top = 0) => Array.from({ length: count }, () => `M${whole(random() * width)} ${whole(top + random() ** 1.3 * height)}h0`).join("");
  const STARS = [
    { width: 1.2, path: dots(120, 1440, 290) },
    { width: 1.9, path: dots(34, 1440, 260) },
    { width: 2.8, path: dots(8, 1440, 220) },
  ];
  /** Two depths of snow; each falls by its own height, so that it never ends. */
  const FALL = 520;
  const SNOW = [
    { width: 2, path: dots(34, 1440, FALL), seconds: 61, drift: 40 },
    { width: 3.2, path: dots(20, 1440, FALL), seconds: 43, drift: -56 },
  ];
  /** Two lids of cloud behind the mountains and one bank that lies across the high peaks. */
  const LIDS = [
    { ...plates(12, 30, 620, 84), seconds: 97 },
    { ...plates(31, -18, 520, 74), seconds: 71 },
  ];
  const BANK: Plates = {
    body: "M846 104L968 88L1076 98L1190 84L1304 102L1420 86L1580 94V150L1446 142L1330 128L1206 148L1082 126L960 120Z",
    lit: "M846 104L968 88L1076 98L1010 108ZM1076 98L1190 84L1304 102L1180 112ZM1304 102L1420 86L1580 94L1440 110Z",
    belly: "M960 120L1010 108L1180 112L1206 148L1082 126ZM1206 148L1180 112L1440 110L1446 142L1330 128Z",
  };
  /** Fog lies in the fjord in flat sheets. */
  const SHEETS = [
    { path: "M-120 262L180 250L520 258L800 246L1180 256L1560 244V300L1220 312L860 302L420 314L60 304L-120 310Z", seconds: 83 },
    { path: "M-120 326L240 314L640 322L980 310L1560 320V362L1100 374L700 362L300 376L-120 366Z", seconds: 61 },
  ];
  const RINGS = [[70, 486], [196, 498, 1.2], [318, 474], [452, 492, 1.3], [590, 478], [668, 500, 1.2], [812, 484], [934, 500, 1.3], [1058, 474], [1188, 490, 1.2], [1300, 502, 1.2], [1396, 478], [560, 352, 0.5], [800, 360, 0.6], [1010, 348, 0.5], [1230, 356, 0.6], [240, 356, 0.6]] as const;
</script>

{#snippet cloud({ body, lit, belly }: Plates, fill: string)}
  <path d={body} {fill} />
  <path d={lit} fill="color-mix(in srgb, {fill}, var(--cap) 14%)" />
  <path d={belly} fill="color-mix(in srgb, {fill}, var(--a2) 17%)" />
{/snippet}

{#snippet range({ lit, shaded, halfLit, halfShaded, snow, snowShade }: Facets, planes: readonly [string, string, string])}
  <path d={lit} fill={planes[0]} />
  <path d={shaded} fill={planes[2]} />
  <path d={halfLit} fill={planes[1]} />
  <path d={halfShaded} fill={planes[1]} opacity=".55" />
  <path d={snowShade} fill="color-mix(in srgb, var(--cap), {planes[1]} 46%)" />
  <path d={snow} fill="var(--cap)" />
{/snippet}

{#snippet building({ habit, x, y, scale, delay }: Site)}
  <g transform="translate({x} {y}) scale({scale})">
    <!-- The same button for keyboards and screen readers is the habit's card. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <g class={{ spot: onflower }} data-habit={habit.id} onclick={() => onflower?.(habit)}>
      <title>{habit.name}</title>
      <rect x="-42" y="-92" width="84" height="102" fill="transparent" />
      <Building type={habit.flower} color={habit.c} awake={isDone(habit)} {delay} />
    </g>
  </g>
{/snippet}

<div class="lake" style="{style};--nw-lamp:{lamp}">
  <svg class="scene" viewBox="0 0 1440 510" preserveAspectRatio="xMidYMax slice" aria-hidden="true" {@attach pauseOffScreen}>
    <defs>
      <linearGradient id="{id}-sky" x2="0" y2="1">
        <stop stop-color="var(--s1)" />
        <stop offset=".4" stop-color="var(--s2)" />
        <stop offset=".64" stop-color="var(--s3)" />
      </linearGradient>
      <radialGradient id="{id}-halo">
        <stop stop-color="var(--ring)" stop-opacity=".95" />
        <stop offset=".3" stop-color="var(--ring)" stop-opacity=".5" />
        <stop offset="1" stop-color="var(--ring)" stop-opacity="0" />
      </radialGradient>
      <!-- Cold air lies at the foot of the mountains -->
      <linearGradient id="{id}-haze" x2="0" y2="1">
        <stop stop-color="var(--s3)" stop-opacity="0" />
        <stop offset="1" stop-color="var(--s3)" stop-opacity=".62" />
      </linearGradient>
      <linearGradient id="{id}-near" x2="0" y2="1">
        <stop stop-color="var(--w2)" />
        <stop offset="1" stop-color="color-mix(in srgb, var(--w3), var(--a3) 36%)" />
      </linearGradient>
      <radialGradient id="{id}-shine">
        <stop stop-color="#ffc468" stop-opacity=".9" />
        <stop offset=".5" stop-color="#ffb04e" stop-opacity=".3" />
        <stop offset="1" stop-color="#ffab45" stop-opacity="0" />
      </radialGradient>
    </defs>

    <!-- Sky -->
    <rect width="1440" height="510" fill="url(#{id}-sky)" />
    {#if night > 0.45}
      <g opacity={Math.min(1, (night - 0.45) * 2) * air.open}>
        <g stroke="#fff" stroke-linecap="round">{#each STARS as { width, path }, i (i)}<path class={{ tw: i }} d={path} stroke-width={width} opacity={0.5 + i * 0.2} style:animation-delay="{-i * 1.7}s" />{/each}</g>
        <Aurora />
      </g>
    {/if}
    <g class="sunpos" opacity={air.open}>
      <circle class="nf-halo" r={light.isDay ? 210 : 90} fill="url(#{id}-halo)" />
      <circle r={light.isDay ? 22 : 18} fill="var(--sun)" />
    </g>

    {#if air.closed > 0}
      <g opacity={air.closed} transform="translate(0 {(air.closed - 1) * 90})">
        {#each LIDS as lid, i (i)}<g class="nf-cloud" style:animation-duration="{lid.seconds}s">{@render cloud(lid, `color-mix(in srgb, var(--s1), var(--a1) ${44 - i * 22}%)`)}</g>{/each}
      </g>
    {/if}
    <Bolt d="M1052 96L1022 158L1044 164L1006 236L1030 176L1010 168L1034 96Z" thunder={now.thunder} colour="#eef4ff" />

    <!-- The fjord -->
    {@render range(FAR, ["var(--f1)", "color-mix(in srgb, var(--f1), var(--f2))", "var(--f2)"])}
    {@render range(LEFT, ["color-mix(in srgb, var(--a1), var(--f1) 45%)", "color-mix(in srgb, var(--a2), var(--f2) 45%)", "color-mix(in srgb, var(--a2), var(--a3) 24%)"])}
    {@render range(RIGHT, ["var(--a1)", "color-mix(in srgb, var(--a1), var(--a2) 80%)", "color-mix(in srgb, var(--a3), var(--a2) 36%)"])}
    {#if air.closed > 0}<g opacity={air.closed * 0.92}><g class="nf-cloud">{@render cloud(BANK, "color-mix(in srgb, var(--s2), var(--a1) 30%)")}</g></g>{/if}
    <rect y="246" width="1440" height="86" fill="url(#{id}-haze)" />
    <path d="M-20 330L60 320H300L420 327L560 331V336H-20Z" fill="var(--r1)" />
    <rect y="326" width="1440" height="140" fill="var(--w1)" />
    <path d="M0 344H1440V460H0Z" fill="var(--w2)" />
    <path d="M900 330H1440V396L1290 372L1148 404L1020 362Z" fill="var(--a3)" opacity=".26" />
    <path d="M0 332H520L404 352L330 344L262 368L176 344L92 360L0 342Z" fill="var(--a3)" opacity=".16" />
    <path class="path0" style:opacity={0.6 * air.open} d="M-34 332h68M-22 344h44M-44 356h60M-12 368h48M-30 382h58" stroke="var(--sun)" stroke-width="2.400" />
    <!-- One cabin on the far shore -->
    <g transform="translate(486 328)">
      <path d="M-6 0V-7L-1 -11.500L4 -7L15 -8V0Z" fill="var(--roof)" /><path d="M-3 -2V-5.500H.500V-2Z" fill="var(--nw-lamp)" />
      {#if lamp !== "var(--a3)"}<path d="M-4 4h6M-3 8h4" stroke={lamp} stroke-width="1.400" opacity=".6" />{/if}
    </g>
    <Wild calm={!air.isWet} />

    {#if now.fog > 0.05}
      <g opacity={now.fog * 0.72} fill="color-mix(in srgb, var(--s3), var(--cap) 40%)">
        {#each SHEETS as { path, seconds } (path)}<path class="nf-cloud" d={path} style:animation-duration="{seconds}s" opacity=".8" />{/each}
      </g>
    {/if}

    <!-- The shore: a tongue of snow with water on both sides -->
    <path d="M-10 398L120 386L300 392L470 384L660 392L850 380L1040 386L1210 370L1330 374L1450 360V{WATERLINE + 4}H-10Z" fill="var(--g1)" />
    <path d="M120 386L300 392L214 420ZM470 384L660 392L560 414ZM850 380L1040 386L930 412ZM1210 370L1330 374L1260 404Z" fill="var(--g2)" />
    <path d="M300 392L470 384L404 410ZM660 392L850 380L752 410ZM1040 386L1210 370L1120 402Z" fill="var(--g3)" opacity=".55" />
    <path d="M-10 420L160 408L380 418L600 406L820 416L1060 404L1270 412L1450 398V{WATERLINE + 2}H-10Z" fill="var(--g2)" />
    <path d="M160 408L380 418L250 436ZM820 416L1060 404L930 432ZM1270 412L1450 398V424L1370 432Z" fill="var(--g1)" opacity=".8" />
    <!-- Rock at the water's edge -->
    <path d="M-10 445L40 448L90 443L170 449L262 444L340 450L430 445L520 449L610 444L700 450L792 445L880 449L972 444L1060 450L1150 445L1240 449L1330 444L1400 449L1450 445V{WATERLINE + 8}H-10Z" fill="var(--r1)" />
    <path d="M40 448L90 443L120 {WATERLINE + 8}H60ZM262 444L340 450L320 {WATERLINE + 8}H280ZM610 444L700 450L680 {WATERLINE + 8}H630ZM972 444L1060 450L1036 {WATERLINE + 8}H990ZM1330 444L1400 449L1380 {WATERLINE + 8}H1340Z" fill="var(--r2)" />
    <rect y={WATERLINE + 3} width="1440" height="60" fill="url(#{id}-near)" />

    <!-- All their light together hangs over the shore -->
    <ellipse class="nf-warm" cx="720" cy="438" rx="820" ry="124" fill="url(#{id}-shine)" style:--nf-share={(0.36 * together).toFixed(3)} />
    <!-- What the houses give to the snow and to the water -->
    {#each village as { habit, x, y, scale, lane, toWater } (habit.id)}
      <g class={["nf-gift", { lit: isDone(habit) }]} transform="translate({x} 0)">
        {#if lane !== "water"}<ellipse class="nf-warm" cx="-4" cy={y + 1} rx={70 * scale} ry={13 * scale} fill="url(#{id}-shine)" />{/if}
        <g transform="translate(0 {lane === 'water' ? y + 5 : WATERLINE + 5}) scale({scale} 1)" opacity={1 - toWater / 90}>
          <path d="M-32 2H34M-27 7H30M-30 12.500H24M-20 18H26M-22 24.500H14M-12 31H18" stroke={paintOf(habit.c)} stroke-width="3" opacity=".34" />
          <g class="nf-warm">
            <ellipse cy="14" rx="30" ry="34" fill="url(#{id}-shine)" opacity=".5" />
            <path class="nf-lap" d="M-15 3H11M-11 8.500H13M-13 14H7M-7 20H11M-10 26.500H6M-4 33H8M-6 40H3" stroke="#ffd48a" stroke-width="2.200" />
          </g>
        </g>
      </g>
    {/each}
    <path class="flow" d="M36 474h50M210 492h64M388 482h44M560 500h70M700 480h38M868 494h60M1020 478h46M1190 498h66M1346 484h48" stroke="var(--cap)" stroke-width="1.600" />
    <path class="path0 nf-near" style:opacity={0.4 * air.open} d="M-26 466h52M-40 478h64M-16 490h50M-34 502h56" stroke="var(--sun)" stroke-width="2.600" />

    <Rings at={RINGS} rain={now.rain} colour={look.colours.cap} />

    {#each village as site (site.habit.id)}{@render building(site)}{/each}

    <!-- The village's own few flakes; they do not fall with the rain. -->
    {#if now.rain < 0.3}<g stroke="#fff" stroke-linecap="round" opacity={1 - now.rain * 3.3}>
      {#each SNOW as { width, path, seconds, drift }, i (i)}
        <g class="nf-snow" style:animation-duration="{seconds}s" style:--nf-drift="{drift}px" stroke-width={width}><path d={path} /><path d={path} transform="translate({-drift} {-FALL})" /></g>
      {/each}
    </g>{/if}
  </svg>
  <Falling weather={now} {night} />
  {@render children?.(shown)}
</div>

<style>
  .lake {
    --nw-back: color-mix(in srgb, var(--roof), var(--a3) 30%);
    --nw-body: color-mix(in srgb, #fff, var(--a3) calc(38% + var(--n) * 14%));
    --nw-wing: color-mix(in srgb, #c3ccd3, var(--a3) calc(34% + var(--n) * 24%));
  }
  .nf-gift {
    opacity: 0;
    transition: opacity 0.4s ease-out;
  }
  .nf-gift.lit {
    opacity: 1;
  }
  .nf-warm {
    opacity: calc((var(--nw-lit) * 1.1 - 0.02) * var(--nf-share, 1));
    transition: opacity 0.4s ease-out;
  }
  .nf-lap {
    animation: nf-lap 4.7s ease-in-out infinite alternate;
  }
  .nf-cloud {
    animation: pp-drift 90s ease-in-out infinite alternate;
  }
  .nf-snow {
    opacity: 0.75;
    animation: nf-snow 61s linear infinite;
  }
  /* A phone shows the middle: the sun and the moon stay low between the mountains, under the greeting. */
  @media (max-width: 767px) {
    svg .sunpos {
      transform: translate(calc(var(--sx) * 0.5 + 465px), calc(var(--sy) * 0.3 + 225px));
    }
    .nf-halo {
      transform: scale(0.55);
    }
    svg .path0 {
      transform: translateX(calc(var(--sx) * 0.5 + 465px));
    }
  }
  :global([data-resting]) :is(.nf-lap, .nf-snow) {
    animation-play-state: paused;
  }
  @keyframes nf-lap {
    from {
      transform: translateX(-1.5px) scaleX(0.94);
    }
    to {
      transform: translateX(2px) scaleX(1.05);
    }
  }
  @keyframes nf-snow {
    to {
      transform: translate(var(--nf-drift), 520px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .nf-gift,
    .nf-warm {
      transition: none;
    }
    .nf-cloud,
    .nf-lap,
    .nf-snow {
      animation: none;
    }
  }
</style>
