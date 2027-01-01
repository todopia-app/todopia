<script module lang="ts">
  import Mini from "./Mini.svelte";

  export { Mini };
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import { seeded } from '../../../../life/domain/misc';
  import { useAir } from '../../art/air.svelte';
  import Bolt from '../../art/Bolt.svelte';
  import { mix } from '../../art/colour';
  import { lookStyle, useDay } from '../../art/day.svelte';
  import Falling from '../../art/Falling.svelte';
  import { plantHabits } from '../../art/lake/plants';
  import { pauseOffScreen } from '../../art/pause';
  import { FAIR, under } from '../../art/weather';
  import type { SceneProps } from '../../look.svelte';
  import { paler } from '../twilight';
  import Bloom from './Bloom.svelte';
  import Farmhouse from './Farmhouse.svelte';
  import { END, FACES, SEAMS, spikes } from './field';
  import { balloonAt, fieldAt, goldAt, lightAt } from './look';

  /** A lavender field in Provence, its rows running to one farmhouse. Every habit is a plant at its edge; done, it flowers. */
  let { habits, time, onflower, sunrise = false, weather = FAIR, children }: SceneProps = $props();
  const id = $props.id();

  const day = useDay(() => time, untrack(() => sunrise));
  const shown = $derived(day.shown);
  const air = useAir(() => weather);
  const now = $derived(air.now);
  const LAND = ['m1', 'm2', 'm3', 'crown', 'right', 'left', 'foot', 'earth', 'g1', 'g2', 'stone', 'wall', 'tree'] as const;
  const look = $derived.by(() => {
    const clear = fieldAt(shown);
    const colours = under(clear.colours, now, LAND, clear.night * clear.dusk);
    colours.s1 = paler(colours.s1, { ...clear, cover: now.cover });
    // Snow lies on top: the sides of the rows and the walls stay as they are.
    for (const part of ['right', 'left', 'foot', 'stone', 'wall'] as const) colours[part] = mix(colours[part], clear.colours[part], now.snow * 0.7);
    // The farthest hill stands in the air of the sky.
    colours.m1 = mix(colours.m1, colours.s2, (now.cover * 0.3 + now.rain * 0.25) * (1 - now.snow));
    return { ...clear, colours };
  });
  const light = $derived(lightAt(shown));
  const gold = $derived(goldAt(shown));
  const balloon = $derived(balloonAt(shown));
  /** In a crowd the plants of one row stand between those of the other, so they may be bigger than their share of the verge. */
  const crowd = $derived(Math.min(1.6, Math.max(1, habits.length / 13)));
  const plants = $derived(plantHabits(habits).map((plant) => ({ ...plant, y: plant.isBack ? plant.y + 21 : 501, scale: plant.scale * crowd })));

  const LIT = spikes(true);
  const SHADED = spikes(false);
  const random = seeded(12);
  const scatter = <T,>(count: number, one: (i: number) => T): T[] => Array.from({ length: count }, (_, i) => one(i));
  const whole = (value: number) => Math.round(value * 10) / 10;
  const STARS = scatter(52, () => ({ x: whole(random() * 1440), y: whole(8 + random() ** 1.5 * 190), r: whole(0.5 + random() ** 3 * 1.3), delay: whole(random() * 5) }));
  const DUST = scatter(16, () => ({ x: whole(560 + random() * 860), y: whole(250 + random() * 150), r: whole(0.9 + random() * 1.5), seconds: whole(11 + random() * 9), delay: whole(random() * 18) }));
  const FIREFLIES = scatter(9, (i) => ({ x: whole(90 + i * 158 + random() * 60), y: whole(352 + random() * 96), delay: whole(random() * 6) }));
  const GRASS = scatter(3, (tone) =>
    scatter(tone ? 80 : 170, () => {
      const x = random() * 1460 - 10;
      const y = (tone ? 472 + tone * 13 : 456) + random() * (tone ? 24 : 12);
      const lean = random() * 9 - 3;
      return `M${whole(x)} ${whole(y)}q${whole(lean * 0.3)} ${whole(-7 - random() * 5)} ${whole(lean)} ${whole(-13 - random() * 12)}`;
    }).join('')
  );
  /** Smooth wide sheets of cloud, one under the other from the top of the sky. */
  const SHEETS = [
    { d: 'M-160 -80V150C60 176 250 128 470 142S860 184 1080 158S1420 128 1600 156V-80Z', seconds: 97, share: 34 },
    { d: 'M-160 -80V104C40 84 260 128 520 112S900 78 1120 104S1440 124 1600 98V-80Z', seconds: 71, share: 58 },
    { d: 'M-160 -80V44C120 66 330 30 600 46S1010 74 1230 48S1480 36 1600 52V-80Z', seconds: 113, share: 82 }
  ];
  /** Far showers between the clouds and the hills. */
  const VEILS = [
    { x: 590, width: 230, seconds: 61 },
    { x: 860, width: 130, seconds: 83 },
    { x: 1290, width: 250, seconds: 71 }
  ];
  const FOG = [
    { x: 420, y: 236, rx: 760, ry: 62, seconds: 67 },
    { x: 1120, y: 286, rx: 720, ry: 44, seconds: 89 }
  ];
  /** Far birds on their way, in a loose line. */
  const BIRDS = [[0, 0], [13, 5], [25, 8], [-12, 6], [40, 15], [-26, 10], [52, 17]] as const;
</script>

<div class="lake" style="{lookStyle(look)};--sx:{light.x.toFixed(1)}px;--sy:{light.y.toFixed(1)}px">
  <svg class="scene" viewBox="0 0 1440 510" preserveAspectRatio="xMidYMax slice" aria-hidden="true" {@attach pauseOffScreen}>
    <defs>
      <linearGradient id="{id}-sky" x2="0" y2="262" gradientUnits="userSpaceOnUse"><stop stop-color="var(--s1)" /><stop offset=".7" stop-color="var(--s2)" /><stop offset="1" stop-color="var(--s3)" /></linearGradient>
      <radialGradient id="{id}-glow"><stop stop-color="#fff3cf" stop-opacity=".95" /><stop offset=".16" stop-color="#ffe2a6" stop-opacity=".6" /><stop offset=".48" stop-color="#ffcf94" stop-opacity=".2" /><stop offset="1" stop-color="#ffc58c" stop-opacity="0" /></radialGradient>
      <radialGradient id="{id}-moon"><stop stop-color="#dfe3ff" stop-opacity=".5" /><stop offset="1" stop-color="#c5ccff" stop-opacity="0" /></radialGradient>
      <linearGradient id="{id}-cloud"><stop stop-color="var(--cloud)" stop-opacity="0" /><stop offset=".4" stop-color="var(--cloud)" stop-opacity=".9" /><stop offset="1" stop-color="var(--cloud)" stop-opacity="0" /></linearGradient>
      <!-- Mist: whole at the end of the field, gone where the bushes can be told apart. -->
      <linearGradient id="{id}-mist" y1="206" y2="352" x2="0" gradientUnits="userSpaceOnUse"><stop stop-color="var(--mist)" stop-opacity="0" /><stop offset=".36" stop-color="var(--mist)" stop-opacity=".56" /><stop offset=".56" stop-color="var(--mist)" stop-opacity=".3" /><stop offset="1" stop-color="var(--mist)" stop-opacity="0" /></linearGradient>
      <linearGradient id="{id}-verge" x2="0" y2="1"><stop stop-color="var(--g1)" /><stop offset="1" stop-color="var(--g2)" /></linearGradient>
      <radialGradient id="{id}-wave"><stop stop-color="var(--crown)" stop-opacity=".9" /><stop offset=".55" stop-color="var(--crown)" stop-opacity=".3" /><stop offset="1" stop-color="var(--crown)" stop-opacity="0" /></radialGradient>
      <radialGradient id="{id}-halo"><stop stop-color="#fff4dc" stop-opacity=".5" /><stop offset=".45" stop-color="#fff0dc" stop-opacity=".2" /><stop offset="1" stop-color="#fff0dc" stop-opacity="0" /></radialGradient>
      {#each SHEETS as { share }, i (share)}
        {@const colour = `color-mix(in srgb, var(--s1), var(--cloud) ${share * (1 - now.rain * 0.4)}%)`}
        <linearGradient id="{id}-sheet{i}" x2="0" y2="1"><stop offset=".58" stop-color={colour} /><stop offset="1" stop-color={colour} stop-opacity=".16" /></linearGradient>
      {/each}
      <linearGradient id="{id}-veil"><stop stop-color="var(--m3)" stop-opacity="0" /><stop offset=".3" stop-color="var(--m3)" stop-opacity=".34" /><stop offset=".62" stop-color="var(--m3)" stop-opacity=".42" /><stop offset="1" stop-color="var(--m3)" stop-opacity="0" /></linearGradient>
      <radialGradient id="{id}-fog"><stop stop-color="var(--mist)" stop-opacity=".95" /><stop offset=".5" stop-color="var(--mist)" stop-opacity=".62" /><stop offset="1" stop-color="var(--mist)" stop-opacity="0" /></radialGradient>
      <clipPath id="{id}-field"><rect y={END.y} width="1440" height="248" /></clipPath>
    </defs>

    <!-- The sky -->
    <rect width="1440" height="300" fill="url(#{id}-sky)" />
    {#if look.night > 0.4}
      <g opacity={Math.min(1, (look.night - 0.4) * 1.8) * air.open}>
        {#each STARS as { x, y, r, delay }, i (i)}<circle class="tw" cx={x} cy={y} {r} fill="#fff" style:animation-delay="{-delay}s" />{/each}
      </g>
    {/if}
    <g class="sunpos" opacity={air.open}>
      {#if light.isDay}
        <circle r="330" fill="url(#{id}-glow)" opacity={0.6 + gold * 0.4} /><circle r="25" fill="#fff6dc" />
      {:else}
        <circle r="110" fill="url(#{id}-moon)" /><path d="M6 -21A22 22 0 1 0 21 7A18 18 0 1 1 6 -21Z" fill="#fdf6e0" />
      {/if}
    </g>
    <g opacity={1 - air.closed}>
    <g class="cloud" fill="url(#{id}-cloud)" style:animation-duration="97s"><path d="M780 118C900 108 990 112 1090 106C1190 101 1290 108 1400 103C1300 116 1210 113 1130 119C1010 127 900 121 780 118Z" /></g>
    <g class="cloud" fill="url(#{id}-cloud)" style:animation-duration="71s" opacity=".7"><path d="M640 172C740 166 800 169 880 165C960 162 1010 167 1080 164C1010 173 950 171 890 175C800 180 720 176 640 172Z" /></g>
    </g>
    {#if now.rain > 0.02}
      <g opacity={Math.min(1, now.rain * 1.2)} fill="url(#{id}-veil)">
        {#each VEILS as { x, width, seconds } (x)}<g class="cloud" style:animation-duration="{seconds}s"><path transform="translate({x} 0) skewX(-14)" d="M0 50H{width}V240H0Z" /></g>{/each}
      </g>
    {/if}
    {#if air.closed > 0}
      <g opacity={air.closed * 0.94} transform="translate(0 {(air.closed - 1) * 60})">
        {#each SHEETS as { d, seconds }, i (seconds)}<path class="cloud" {d} fill="url(#{id}-sheet{i})" style:animation-duration="{seconds}s" />{/each}
      </g>
    {/if}
    <Bolt thunder={now.thunder} d="M1082 92L1050 142H1070L1046 196L1098 130H1076L1102 92Z" />
    {#if balloon > 0}
      <g transform="translate(1206 {116 - shown * 3})" opacity={air.isWet ? 0 : balloon * air.open * (1 - now.fog)}>
        <g class="floats">
          <path d="M0 -15C10 -15 14 -8 13 -1C12 6 5 11 3 15H-3C-5 11 -12 6 -13 -1C-14 -8 -10 -15 0 -15Z" fill="#e58a72" /><path d="M0 -15C4 -15 6 -8 5.500 -1C5 6 2 11 1.500 15H-1.500C-2 11 -5 6 -5.500 -1C-6 -8 -4 -15 0 -15Z" fill="#fbe6c8" />
          <path d="M-3 15L-2 20M3 15L2 20" stroke="#6d5768" stroke-width=".7" /><rect x="-2.500" y="19.500" width="5" height="4" rx="1" fill="#8a5f4c" />
        </g>
      </g>
    {/if}
    <g class="flock" opacity={air.isWet ? 0 : 1}>
      {#each BIRDS as [x, y], i (i)}<g transform="translate({x} {y})"><path class="bird" d="M-4.500 -1.500Q-2 -2.600 0 0Q2 -2.600 4.500 -1.500" fill="none" stroke="var(--m3)" stroke-width="1.100" stroke-linecap="round" style:animation-delay="{-i * 0.37}s" /></g>{/each}
    </g>

    <!-- The hills, each a little bluer and paler than the one before it -->
    <path d="M-20 270V214C60 208 120 212 190 206C270 199 330 192 410 194C480 196 540 206 620 208C700 210 760 202 830 194C900 186 950 172 1010 160C1050 152 1078 148 1104 150C1140 153 1170 168 1220 178C1290 192 1370 196 1460 200V270Z" fill="var(--m1)" />
    <path d="M-20 272V222C40 216 90 218 150 224C240 233 330 236 430 230C520 225 590 226 690 232C790 238 880 238 980 232C1080 226 1150 212 1230 206C1300 201 1370 208 1460 204V272Z" fill="var(--m2)" />
    <path d="M-20 274V250C110 240 240 246 380 242C520 240 640 250 780 250C900 250 1040 246 1160 238C1270 232 1370 240 1460 244V274Z" fill="var(--m3)" />

    <!-- The field -->
    <rect y={END.y} width="1440" height="250" fill="var(--earth)" /><path d="M0 {END.y}H1440V306H{END.x + 190}L{END.x} {END.y}L{END.x - 190} 306H0Z" fill="color-mix(in srgb, var(--crown), var(--right) 50%)" opacity=".9" />
    <g>
      <path d={FACES.rightFoot} fill="var(--foot)" /><path d={FACES.leftFoot} fill="var(--foot)" />
      <path d={FACES.right} fill="var(--right)" /><path d={FACES.left} fill="var(--left)" />
      <path d={SEAMS} fill="var(--foot)" opacity=".2" />
      {#each SHADED as { d, width } (width)}<path {d} stroke="var(--crown)" stroke-width={width * 0.9} stroke-linecap="round" opacity=".3" />{/each}
      <path d={FACES.shoulder} fill="color-mix(in srgb, var(--crown), var(--right) 58%)" /><path d={FACES.crown} fill="color-mix(in srgb, var(--crown), var(--right) 14%)" />
      {#each LIT as { d, width } (width)}<path {d} stroke="var(--crown)" stroke-width={width} stroke-linecap="round" />{/each}
    </g>
    <!-- Wind: a slow wave of light over the rows -->
    <g clip-path="url(#{id}-field)" opacity={0.35 + air.open * 0.65}>
      <ellipse class="wave" rx="250" ry="46" cy="318" fill="url(#{id}-wave)" />
      <ellipse class="wave second" rx="330" ry="66" cy="378" fill="url(#{id}-wave)" />
    </g>
    <rect y="206" width="1440" height="146" fill="url(#{id}-mist)" />
    <g transform="translate({END.x} {END.y + 5})"><Farmhouse lamp={Math.max(air.closed * (0.5 + now.rain * 0.4), now.fog * 0.8)} snow={now.snow} /></g>
    {#if now.fog > 0.02}
      <g opacity={now.fog} fill="url(#{id}-fog)">{#each FOG as { x, y, rx, ry, seconds } (x)}<ellipse class="cloud" cx={x} cy={y} {rx} {ry} style:animation-duration="{seconds}s" />{/each}</g>
    {/if}
    {#if light.isDay && gold > 0}
      <!-- The low sun gets into everything -->
      <g class="sunpos" opacity={gold * Math.max(0, 1 - look.night * 1.8) * air.open}><ellipse rx="430" ry="190" fill="url(#{id}-glow)" opacity=".55" /></g>
      <g opacity={gold * air.open}>
        {#each DUST as { x, y, r, seconds, delay }, i (i)}<circle class="mote" cx={x} cy={y} {r} fill="#fff1c9" style:animation-duration="{seconds}s" style:animation-delay="{-delay}s" />{/each}
      </g>
    {/if}

    <!-- The verge, where the habits grow -->
    <path d="M-10 458C160 444 330 449 520 454C760 461 940 449 1130 447C1270 445 1370 452 1450 448V520H-10Z" fill="url(#{id}-verge)" />
    <path d={GRASS[0]} fill="none" stroke="var(--g1)" stroke-width="1.800" stroke-linecap="round" />
    {#each [true, false] as isBack (isBack)}
      {#each plants as plant (plant.habit.id)}
        {#if plant.isBack === isBack}
          {@const { habit, x, y, scale, isOpen } = plant}
          <g transform="translate({x} {y}) scale({scale})">
            <ellipse cx="-3" cy="1" rx={isOpen || habit.flower === 'pansy' ? 28 : 19} ry="5" fill="var(--g2)" opacity=".55" />
            <!-- The same button for keyboards and screen readers is the habit's card. -->
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
            <g class={{ spot: onflower }} data-habit={habit.id} onclick={() => onflower?.(habit)}>
              <title>{habit.name}</title>
              <rect x="-34" y="-116" width="68" height="122" fill="transparent" />
              <Bloom type={habit.flower} color={habit.c} progress={isOpen ? 1 : Math.min(0.99, habit.val / habit.goal)} delay={x / 420 - 8} glow="{id}-halo" />
            </g>
          </g>
        {/if}
      {/each}
      <path d={GRASS[isBack ? 1 : 2]} fill="none" stroke={isBack ? 'var(--g2)' : 'var(--g1)'} stroke-width="1.700" stroke-linecap="round" opacity={isBack ? 0.7 : 0.55} pointer-events="none" />
    {/each}

    {#if look.night > 0.4}
      <g opacity={air.isWet ? 0 : Math.min(1, (look.night - 0.4) * 1.8)}>
        {#each FIREFLIES as { x, y, delay }, i (i)}<circle class="ff" cx={x} cy={y} r="2.300" fill="#ffe99a" style:animation-delay="{-delay}s" style:animation-duration="{5.300 + i * 0.7}s" />{/each}
      </g>
    {/if}
  </svg>
  <Falling weather={now} night={look.night} rain={look.dusk < 0.5 ? '#665f92' : '#d9d2fb'} snow={look.dusk < 0.5 ? '#ffffff' : '#cfcaf0'} />
  {@render children?.(shown)}
</div>

<style>
  .wave {
    animation: lav-wave 17s cubic-bezier(0.35, 0, 0.65, 1) infinite;
  }
  .second {
    animation-duration: 23s;
    animation-delay: -9s;
  }
  @keyframes lav-wave {
    0% {
      transform: translateX(-340px);
      opacity: 0;
    }
    18%,
    66% {
      opacity: 0.8;
    }
    84%,
    100% {
      transform: translateX(1760px);
      opacity: 0;
    }
  }
  .mote {
    opacity: 0;
    animation: lav-mote 14s linear infinite;
  }
  @keyframes lav-mote {
    0% {
      opacity: 0;
      transform: none;
    }
    30% {
      opacity: 0.85;
    }
    60% {
      opacity: 0.4;
    }
    100% {
      opacity: 0;
      transform: translate(46px, -34px);
    }
  }
  .floats {
    animation: lav-floats 13s ease-in-out infinite alternate;
  }
  @keyframes lav-floats {
    to {
      transform: translate(14px, -7px);
    }
  }
  .flock {
    animation: lav-flock 83s linear -20s infinite;
  }
  @keyframes lav-flock {
    from {
      transform: translate(1500px, 168px);
    }
    60%,
    100% {
      transform: translate(-80px, 206px);
    }
  }
  .bird {
    animation: lav-bird 2.9s ease-in-out infinite;
  }
  /* A few beats, then it glides. */
  @keyframes lav-bird {
    0%,
    12%,
    24%,
    36%,
    100% {
      transform: none;
    }
    6%,
    18%,
    30% {
      transform: scaleY(-0.7);
    }
  }
  :global([data-resting]) :is(.wave, .mote, .floats, .flock, .bird) {
    animation-play-state: paused;
  }
  @media (prefers-reduced-motion: reduce) {
    .wave,
    .mote,
    .floats,
    .flock,
    .bird {
      animation: none;
    }
  }
</style>
