<script module lang="ts">
  import Mini from "./Mini.svelte";

  export { Mini };
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import { useAir } from '../../art/air.svelte';
  import Bolt from '../../art/Bolt.svelte';
  import { mix } from '../../art/colour';
  import { lookAt, lookStyle, useDay } from '../../art/day.svelte';
  import Falling from '../../art/Falling.svelte';
  import { plantHabits, type Plant } from '../../art/lake/plants';
  import { pauseOffScreen } from '../../art/pause';
  import Rings from '../../art/Rings.svelte';
  import { FAIR, under } from '../../art/weather';
  import type { SceneProps } from '../../look.svelte';
  import { paler } from '../twilight';
  import Herb from './Herb.svelte';
  import { duskAt, HOURS, wordsAt } from './hours';
  import { deckle, pen } from './ink';
  import Village from './Village.svelte';

  /** A page of a naturalist's sketchbook. Every habit is a plant drawn in pencil; done, it is inked and painted. */
  let { habits, time, onflower, sunrise = false, weather = FAIR, children }: SceneProps = $props();
  const id = $props.id();

  const day = useDay(() => time, untrack(() => sunrise));
  const shown = $derived(day.shown);
  const SUNSET = 19.7;
  const air = useAir(() => weather);
  const now = $derived(air.now);
  const look = $derived.by(() => {
    const mixed = lookAt(HOURS, shown);
    const dusk = duskAt(shown);
    const colours = under(mixed.colours, now, ['m1', 'm2', 'hill', 'field', 'sap', 'roof', 'tree'], mixed.night * dusk);
    colours.s1 = paler(colours.s1, { night: mixed.night, dusk, cover: now.cover });
    // The weather is painted; the sheet and the pen are not in it.
    const { paper, line, pencil, sap } = mixed.colours;
    return { ...mixed, sap, colours: { ...colours, paper, line, pencil, ink: wordsAt(shown) } };
  });
  const fall = $derived(shown < SUNSET ? { rain: '#51463c', snow: '#fffaf0' } : { rain: '#ccd2f0', snow: '#b6bddd' });
  const dry = $derived(Math.max(0, 1 - (now.rain + now.snow) * 3));
  /** People light a lamp when the clouds are dark. */
  const gloom = $derived(air.closed * (0.3 + now.rain * 0.7));
  const closer = $derived(habits.length > 13 ? 1.35 : 1);
  const herbs = $derived(plantHabits(habits).map((plant) => ({ ...plant, y: plant.isBack ? 452 : 492, scale: plant.scale * 0.94 * Math.min(closer, Math.max(1, habits.length / 13)) })));


  const isDay = $derived(shown < SUNSET);
  const light = $derived.by(() => {
    const way = isDay ? (shown - 4.6) / 15.4 : (shown - SUNSET) / 5.4;
    return isDay ? { x: 560 + way * 460, y: 300 - Math.sin(Math.PI * way) * 204 } : { x: 1016 + way * 26, y: 210 - Math.sin((Math.PI / 2) * way) * 116 };
  });

  const SHEET = deckle(9, 8, 1431, 500, 3);
  const SKY = 'M25 44C52 18 170 30 310 22S620 16 800 27S1120 18 1230 28C1262 56 1236 112 1258 158C1280 200 1356 206 1402 238L1409 352L22 362C16 268 34 128 25 44Z';
  const BLOOMS = [
    'M92 246C150 214 262 226 322 250C372 274 318 306 226 300C140 300 58 276 92 246Z',
    'M640 60C720 34 842 46 868 84C880 124 780 140 706 124C642 112 592 84 640 60Z',
    'M980 210C1046 184 1160 176 1222 206C1260 236 1180 252 1100 246C1030 246 942 236 980 210Z',
    'M420 292C510 262 640 270 690 298C700 326 560 330 480 322C420 318 384 308 420 292Z'
  ];
  const CLOUD = 'M-58 12C-68 0 -54 -14 -40 -10C-36 -30 -8 -34 3 -19C16 -31 40 -22 37 -6C54 -9 64 5 54 12C30 17 -30 17 -58 12Z';
  const CLOUDS = [
    { x: 742, y: 92, scale: 0.94, seconds: 58 },
    { x: 1128, y: 74, scale: 0.8, seconds: 70 },
    { x: 560, y: 252, scale: 0.7, seconds: 64 }
  ];
  const CLOUD_LINES = 'M-58 9C-66 -1 -54 -14 -40 -10M-39 -13C-34 -31 -8 -33 2 -20M8 -22C20 -30 40 -22 37 -6M40 -7C54 -8 62 4 55 11M-20 -6q6 -8 15 -5M14 2q6 -6 14 -4';
  /** The pen's shade under a cloud that brings rain. */
  const HATCH = 'M-45 5l-6 6M-36 6l-7 7M-26 7l-7 7M-15 7l-7 7M-4 8l-7 7M8 8l-7 7M19 7l-7 7M30 7l-7 7M41 6l-7 7';
  /** A heavy sky: larger clouds of the same hand, the lowest in front. None is drawn where the words are. */
  const HEAVY = [
    { x: 776, y: 88, scale: 1.8, seconds: 74 },
    { x: 1150, y: 92, scale: 1.9, seconds: 92 },
    { x: 936, y: 100, scale: 2.3, seconds: 84 },
    { x: 1060, y: 148, scale: 1.9, seconds: 66 },
    { x: 836, y: 158, scale: 1.7, seconds: 78 },
    { x: 1216, y: 196, scale: 1.3, seconds: 60 },
    { x: 186, y: 246, scale: 1.1, seconds: 70 },
    { x: 430, y: 250, scale: 1.6, seconds: 88 },
    { x: 640, y: 236, scale: 1.4, seconds: 62 }
  ];
  const RINGS = [[452, 420], [508, 408, 0.9], [560, 424], [618, 404, 0.8], [668, 422], [742, 408, 0.8], [806, 424], [850, 410, 0.9]] as const;
  const MIST = [[300, 316, 290, 34, 64], [1060, 352, 360, 44, 78], [690, 384, 420, 36, 70]] as const;
  const BIRDS = [
    { x: 0, y: 0, scale: 1 },
    { x: 26, y: -13, scale: 0.86 },
    { x: 30, y: 13, scale: 0.8 },
    { x: 56, y: -22, scale: 0.72 },
    { x: 62, y: 24, scale: 0.68 },
    { x: -46, y: 30, scale: 0.6 }
  ];

  const hand = pen(17);
  const between = (from: number, to: number) => Math.round((from + hand.luck() * (to - from)) * 10) / 10;
  const stars = Array.from({ length: 74 }, () => ({ x: between(44, 1390), y: between(34, 270), size: between(2.4, 6), delay: between(0, 5) })).filter(({ x, y }) => !(x < 620 && y < 226) && !(x > 1210 && y < 232));
  const splashes = Array.from({ length: 22 }, (_, i) => ({ x: between(30, 1410), y: i % 3 ? between(414, 490) : between(240, 300), r: between(0.9, 3.4), tone: ['s1', 'roof', 'field', 'sap', 'm2'][i % 5] }));
  const grass = Array.from({ length: 84 }, (_, i) => {
    const x = between(24, 1412);
    const y = i % 2 ? between(486, 494) : between(446, 454);
    return `M${x} ${y}q${between(-3, 0)} -6 ${between(-7, -2)} -${between(8, 15)}M${x + 4} ${y}q1 -7 ${between(1, 5)} -${between(9, 17)}`;
  }).join('');
  const STONES = Array.from({ length: 34 }, () => {
    const x = between(470, 800);
    return `M${x} ${between(338, 352)}h${between(5, 11)}`;
  }).join('');

  /** Fog is water on the brush: it lifts the colour off the paper. */
  const wet = $derived(mix('#fbf4e6', '#727aa6', look.night));

  const DABS = ['s1', 's3', 'field', 'roof', 'sap'];
  const ARCHES = 'M492 400V384C492 352 562 352 562 384V400ZM588 402V380C588 342 676 342 676 380V402ZM702 400V384C702 352 772 352 772 384V400Z';
  const BRIDGE = 'M440 404L446 344C540 328 720 326 818 344L826 406Z';
</script>

{#snippet herb({ habit, x, y, scale, isOpen, growth, delay }: Plant)}
  <g transform="translate({x} {y}) scale({scale})">
    <!-- The same button for keyboards and screen readers is the habit's card. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <g class={{ spot: onflower }} data-habit={habit.id} onclick={() => onflower?.(habit)}>
      <title>{habit.name}</title>
      <rect x="-34" y="-126" width="68" height="132" fill="transparent" />
      <Herb type={habit.flower} color={habit.c} painted={isOpen} {growth} {delay} />
    </g>
  </g>
{/snippet}

<div class="lake" style={lookStyle(look)}>
  <svg class="scene" viewBox="0 0 1440 510" preserveAspectRatio="xMidYMax slice" aria-hidden="true" {@attach pauseOffScreen}>
    <defs>
      <linearGradient id="{id}-sky" x2="0" y2="1"><stop stop-color="var(--s1)" /><stop offset=".5" stop-color="var(--s2)" /><stop offset=".92" stop-color="var(--s3)" /></linearGradient>
      <linearGradient id="{id}-meadow" x2="0" y2="1"><stop stop-color="var(--sap)" stop-opacity=".5" /><stop offset=".55" stop-color="var(--field)" stop-opacity=".34" /><stop offset="1" stop-color="var(--field)" stop-opacity="0" /></linearGradient>
      <radialGradient id="{id}-sun"><stop stop-color="#ffdf8c" stop-opacity=".95" /><stop offset=".42" stop-color="#ffd27a" stop-opacity=".5" /><stop offset="1" stop-color="#ffcf7a" stop-opacity="0" /></radialGradient>
      <radialGradient id="{id}-mist"><stop stop-color={wet} stop-opacity=".95" /><stop offset=".5" stop-color={wet} stop-opacity=".62" /><stop offset="1" stop-color={wet} stop-opacity="0" /></radialGradient>
    </defs>

    <!-- The sheet -->
    <path d={SHEET} transform="translate(3 5)" fill="#4a3a28" opacity=".2" />
    <path d={SHEET} fill="var(--paper)" />
    <path d={SHEET} fill="none" stroke="#7a6548" stroke-width="1.200" opacity=".3" />

    <!-- The sky, wet in wet -->
    <path d={SKY} fill="url(#{id}-sky)" />
    <path d={SKY} fill="none" stroke="var(--s1)" stroke-width="3.500" opacity=".45" />
    {#each BLOOMS as d, i (d)}<path {d} fill={i % 2 ? 'var(--s1)' : 'var(--s3)'} fill-opacity=".2" stroke={i % 2 ? 'var(--s1)' : 'var(--s2)'} stroke-width="2.200" stroke-opacity=".28" />{/each}
    {#if look.night > 0.5}
      <g opacity={(look.night - 0.5) * 2 * air.open} stroke="#fdf3da" stroke-linecap="round" stroke-width="1.500">
        {#each stars as { x, y, size, delay }, i (i)}
          <path class={['tw', { high: x < 1000 && y < 226 }]} style:animation-delay="{-delay}s" d="M{x - size} {y}h{size * 2}M{x} {y - size}v{size * 2}{size > 3.8 ? `M${x - size * 0.6} ${y - size * 0.6}l${size * 1.2} ${size * 1.2}M${x + size * 0.6} ${y - size * 0.6}l${-size * 1.2} ${size * 1.2}` : ''}" />
        {/each}
      </g>
    {/if}
    <g class="light" opacity={air.open ** 2} style:--x="{light.x}px" style:--y="{light.y}px">
      {#if isDay}
        <circle r="92" fill="url(#{id}-sun)" />
        <circle cx="2" cy="1" r="27" fill="#fbc65c" fill-opacity=".9" stroke="#f0a94a" stroke-width="2.400" stroke-opacity=".5" />
        <path d="M-26 -3C-25 -36 25 -36 27 -2C28 32 -24 36 -26 2C-26 -10 -20 -20 -12 -25" fill="none" stroke="var(--line)" stroke-width="1.500" stroke-linecap="round" />
      {:else}
        <path d="M9 -31A33 33 0 1 0 31 10A27 27 0 1 1 9 -31Z" fill="#fdeec4" stroke="#fff8e4" stroke-width="1.600" />
        <path d="M-16 8q5 5 11 5M-20 -2q3 4 7 5M-8 20q8 3 14 0" stroke="#c7ab78" stroke-width="1.400" stroke-linecap="round" fill="none" />
      {/if}
    </g>
    {#each CLOUDS as { x, y, scale, seconds } (x)}
      <g transform="translate({x} {y}) scale({scale})" opacity={1 - air.closed}>
        <g class="cloud" style:animation-duration="{seconds}s">
          <path d={CLOUD} fill="var(--cloud)" fill-opacity=".92" stroke="var(--s1)" stroke-width="3" stroke-opacity=".3" />
          <path d={CLOUD_LINES} fill="none" stroke="var(--line)" stroke-width="1.500" stroke-linecap="round" opacity=".8" />
        </g>
      </g>
    {/each}
    {#if air.closed > 0}
      {#each HEAVY as { x, y, scale, seconds } (x)}
        <g transform="translate({x} {y + (air.closed - 1) * 30}) scale({scale})" opacity={air.closed}>
          <g class="cloud" style:animation-duration="{seconds}s">
            <path d={CLOUD} fill="color-mix(in srgb, var(--cloud), var(--s1) {30 + now.rain * 34}%)" stroke="var(--s1)" stroke-width="2" stroke-opacity=".5" />
            <path class="lines" d={CLOUD_LINES} fill="none" stroke="var(--line)" stroke-width={1.5 / scale} stroke-linecap="round" opacity=".7" />
            {#if now.rain > 0}<path class="lines" d={HATCH} stroke="var(--line)" stroke-width={1.2 / scale} stroke-linecap="round" opacity={now.rain * 0.6} />{/if}
          </g>
        </g>
      {/each}
    {/if}
    <Bolt thunder={now.thunder} ink="var(--line)" colour="#fff1bd" d="M962 176L934 222H956L930 284L990 210H966L990 176Z" />
    <g transform="translate(1000 128)" opacity={Math.max(0, 1 - look.night * 1.6) * dry}>
      <g class="flock" fill="none" stroke="var(--line)" stroke-width="1.900" stroke-linecap="round" stroke-linejoin="round">
        {#each BIRDS as { x, y, scale }, i (i)}
          <g transform="translate({x} {y}) scale({scale})"><path class="wing" style:animation-delay="{-i * 0.37}s" d="M-14 -4C-9 -9 -3 -6 0 1C3 -6 9 -9 14 -4M0 1l-1.500 3" /></g>
        {/each}
      </g>
    </g>

    <!-- Far hills -->
    <path d="M20 330C90 296 170 288 250 304C330 268 430 262 520 292C610 276 700 282 790 306C900 284 1000 262 1110 280C1220 270 1330 290 1406 312L1408 380L20 384Z" fill="var(--m1)" fill-opacity=".72" stroke="var(--m1)" stroke-width="3" stroke-opacity=".5" />
    <path d="M20 352C130 322 240 330 330 340C430 318 560 322 660 338C750 322 860 326 960 338L960 400L20 404Z" fill="var(--m2)" fill-opacity=".52" stroke="var(--m2)" stroke-width="2.500" stroke-opacity=".5" />
    <path d="M22 327C90 294 170 285 250 301C330 265 430 259 520 289C610 273 700 279 790 303C830 294 868 286 906 280" fill="none" stroke="var(--line)" stroke-width="1.400" stroke-linecap="round" stroke-dasharray="150 8 60 7 230 9" opacity=".75" />
    <path d="M398 276l-12 12M412 274l-14 15M428 273l-15 16M140 298l-12 12M156 294l-14 14M600 284l-10 10M614 283l-12 12" stroke="var(--line)" stroke-width="1" stroke-linecap="round" opacity=".5" />

    <!-- The river -->
    <path d="M452 350L812 350C818 380 850 404 900 420C760 442 560 442 380 424C420 410 446 384 452 350Z" fill="var(--paper)" />
    <path d="M454 352L810 352C818 382 850 406 898 424C760 444 560 446 386 428C424 412 448 386 454 352Z" fill="var(--water)" fill-opacity=".8" stroke="var(--water)" stroke-width="3" stroke-opacity=".5" />

    <!-- The near bank on the left: a mill, a tree, fields -->
    <path d="M18 356C110 324 230 322 330 346C400 362 440 382 474 406L440 426C300 436 130 436 18 430Z" fill="var(--paper)" />
    <path d="M22 360C112 328 230 326 330 350C398 366 438 386 470 408L440 424C300 434 130 434 22 428Z" fill="var(--field)" fill-opacity=".8" stroke="var(--field)" stroke-width="3" stroke-opacity=".5" />
    <path d="M22 396C140 372 300 384 444 414L440 424C300 434 130 434 22 428Z" fill="var(--sap)" fill-opacity=".5" />
    <path d="M20 356C110 324 230 322 330 346C400 362 440 382 472 405" fill="none" stroke="var(--line)" stroke-width="1.600" stroke-linecap="round" stroke-dasharray="190 7 90 6" />
    <path d="M150 340C120 364 96 390 84 420M196 337C180 364 168 392 162 424M330 348C322 372 318 396 318 424M376 362C374 380 376 400 380 418" fill="none" stroke="var(--line)" stroke-width="1.100" stroke-linecap="round" stroke-dasharray="26 5 12 4" opacity=".55" />
    <g transform="translate(262 340)">
      <path d="M-17 0L-11 -52H11L17 0Z" fill="var(--paper)" /><path d="M-16 1L-10 -51H12L18 1Z" fill="var(--wall)" fill-opacity=".85" /><path d="M4 1L3 -51H12L18 1Z" fill="var(--m2)" fill-opacity=".4" />
      <path d="M-14 -51Q-10 -70 1 -72Q12 -70 15 -51Z" fill="var(--roof)" fill-opacity=".84" />
      <path d="M-4 -20h8v10h-8Z" fill="#ffd473" opacity={isDay ? gloom : 1} />
      <path d="M-17 0L-11 -52M17 0L11 -52M-14 -52H14M-14 -52Q-10 -70 0 -73Q10 -70 14 -52M-4 -20h8v10h-8ZM-5 0v-7q5 -5 10 0v7M8 -40l4 -3M9 -32l5 -3M9 -24l6 -4M10 -16l6 -4M10 -8l6 -4" fill="none" stroke="var(--line)" stroke-width="1.500" stroke-linecap="round" />
      <g transform="translate(0 -56)">
        <g class="mill">
          {#each [0, 90, 180, 270] as turn (turn)}
            <g transform="rotate({turn + 20})"><path d="M2 -8h9v-36h-9Z" fill="var(--cloud)" fill-opacity=".94" /><path d="M0 0V-46M2 -8h9v-36h-9M2 -17h9M2 -26h9M2 -35h9" fill="none" stroke="var(--line)" stroke-width="1.300" stroke-linecap="round" /></g>
          {/each}
          <circle r="3" fill="var(--line)" />
        </g>
      </g>
    </g>
    <g transform="translate(96 352)">
      <path d="M-34 -36C-44 -56 -26 -72 -14 -68C-8 -86 18 -84 22 -68C38 -70 46 -50 34 -38C30 -24 -26 -22 -34 -36Z" fill="var(--tree)" fill-opacity=".8" stroke="var(--tree)" stroke-width="3" stroke-opacity=".45" transform="translate(2 2)" />
      <path d="M-3 0C-1 -14 -2 -24 -4 -34M4 0C3 -14 5 -24 10 -36M0 -22l-10 -12" fill="none" stroke="var(--line)" stroke-width="1.700" stroke-linecap="round" />
      <path d="M-34 -36C-44 -54 -28 -72 -14 -68M-15 -66C-8 -86 18 -84 22 -68M20 -70C38 -70 46 -50 34 -38M-30 -32C-20 -24 16 -22 30 -33M-16 -54q5 -8 13 -5M8 -50q6 -7 13 -3M-8 -40q6 -6 12 -2M12 -66q4 -5 8 -2" fill="none" stroke="var(--line)" stroke-width="1.500" stroke-linecap="round" />
    </g>
    <path d="M364 372v-14M384 380v-14M404 389v-13M424 399v-13M360 362q34 8 68 27M360 368q34 8 68 27" fill="none" stroke="var(--line)" stroke-width="1.400" stroke-linecap="round" />

    <Village hour={shown} {gloom} {dry} />

    <!-- The bridge -->
    <path d="{BRIDGE}{ARCHES}" fill="var(--paper)" fill-rule="evenodd" />
    <path d="{BRIDGE}{ARCHES}" fill="color-mix(in srgb, var(--wall), var(--m2) 26%)" fill-opacity=".86" fill-rule="evenodd" transform="translate(2 1.500)" />
    <path d="M492 400V384C492 352 562 352 562 384L554 386C552 362 502 362 500 386V400ZM588 402V380C588 342 676 342 676 380L668 382C664 354 602 354 597 382V402ZM702 400V384C702 352 772 352 772 384L764 386C762 362 712 362 710 386V400Z" fill="var(--m2)" fill-opacity=".62" />
    <path d="M438 338C540 322 720 320 824 338L823 346C720 328 540 330 440 346Z" fill="var(--wall)" fill-opacity=".9" />
    <path d="{ARCHES}M438 338C540 322 720 320 824 338M440 346C540 330 720 328 822 346M438 338l2 8M824 338l-1 8M446 346L440 404M818 346L826 406M575 400v-34M689 400v-34M498 366l-5 -6M514 357l-3 -7M540 357l3 -7M556 366l5 -6M600 358l-5 -6M632 350v-7M664 358l5 -6M708 366l-5 -6M724 357l-3 -7M750 357l3 -7M766 366l5 -6{STONES}" fill="none" stroke="var(--line)" stroke-width="1.500" stroke-linecap="round" stroke-linejoin="round" />
    <g class="flow" stroke="var(--line)" stroke-width="1.300" stroke-linecap="round" fill="none" opacity=".7">
      <path d="M470 410q10 -4 20 0t20 0M600 414q10 -4 20 0t20 0t20 0M760 412q10 -4 20 0t20 0M520 424q10 -4 20 0t20 0M700 426q10 -4 20 0t20 0" />
    </g>
    <g transform="translate(724 414)">
      <g class="rowb">
        <path d="M-30 -7Q0 0 30 -7Q26 8 14 8H-14Q-26 8 -30 -7Z" fill="var(--paper)" /><path d="M-29 -6Q1 1 31 -6Q27 9 15 9H-13Q-25 9 -29 -6Z" fill="var(--roof)" fill-opacity=".86" />
        <path d="M-30 -7Q0 0 30 -7Q26 8 14 8H-14Q-26 8 -30 -7ZM-24 0Q0 6 25 0M-8 -4l-22 14M-10 -3h16" fill="none" stroke="var(--line)" stroke-width="1.500" stroke-linecap="round" stroke-linejoin="round" />
      </g>
    </g>
    <g transform="translate(556 428)">
      <g class="heron">
        <path d="M-15 -26C-6 -36 8 -34 14 -26C8 -18 -6 -16 -15 -26Z" fill="var(--m1)" fill-opacity=".9" />
        <path d="M-2 0V-20M4 0V-20M-15 -26C-6 -36 8 -34 13 -27C8 -18 -6 -16 -15 -26L-22 -21M12 -28C22 -34 10 -42 14 -50C16 -55 22 -54 23 -50L34 -47L23 -47M14 -52L6 -56M-6 -26q6 4 12 0" fill="none" stroke="var(--line)" stroke-width="1.600" stroke-linecap="round" stroke-linejoin="round" />
      </g>
    </g>

    <Rings at={RINGS} rain={now.rain} colour="var(--line)" />
    {#if now.fog > 0.05}
      <g opacity={now.fog}>
        {#each MIST as [x, y, rx, ry, seconds] (x)}<ellipse class="cloud" cx={x} cy={y} {rx} {ry} fill="url(#{id}-mist)" style:animation-duration="{seconds}s" />{/each}
      </g>
    {/if}

    <!-- Where the plants are drawn -->
    <path d="M28 424C120 412 300 420 430 416C560 428 760 430 900 418C1060 412 1260 420 1398 412C1418 424 1398 440 1412 452C1390 470 1414 478 1396 490C1100 498 300 500 44 490C20 480 46 464 24 452C38 440 18 434 28 424Z" fill="url(#{id}-meadow)" />
    {#each splashes as { x, y, r, tone }, i (i)}<circle cx={x} cy={y} {r} fill="var(--{tone})" opacity=".6" />{/each}
    <path d={grass} fill="none" stroke="var(--line)" stroke-width="1.100" stroke-linecap="round" opacity=".42" />

    <!-- On the margin: a pressed leaf, a test of the colours, the pencil -->
    <g transform="translate(1338 104) rotate(24)">
      <path d="M4 66C-34 44 -44 0 -10 -58C0 -62 6 -62 12 -56C44 -4 38 44 4 66Z" transform="translate(4 5)" fill="#3a2c1c" opacity=".16" />
      <path d="M0 62C-36 40 -44 -4 -8 -60C30 -8 34 36 0 62Z" fill="#c98f45" />
      <path d="M0 62C22 40 20 -8 -8 -60C30 -8 34 36 0 62Z" fill="#a86d35" opacity=".55" />
      <path d="M0 80C2 40 -2 -10 -8 -56M0 40L-22 22M1 40L18 20M-1 20L-27 0M0 20L20 -2M-3 0L-25 -20M-2 0L14 -22M-5 -20L-18 -36M-5 -20L4 -38" fill="none" stroke="#6d4424" stroke-width="1.600" stroke-linecap="round" />
      <path d="M-34 12L30 -4L34 12L-30 28Z" fill="#f4e3b4" fill-opacity=".78" /><path d="M-26 10L-22 26M-14 7L-10 23M-2 4L2 20M10 1L14 17M22 -2L26 14" stroke="#d98f73" stroke-width="3" opacity=".5" />
    </g>
    {#each DABS as tone, i (tone)}
      <path transform="translate({1282 + i * 27} {200 + (i % 2) * 3}) rotate({i * 40})" d="M-9 -4C-6 -11 5 -10 9 -3C11 5 4 10 -3 9C-10 8 -11 1 -9 -4Z" fill="var(--{tone})" fill-opacity=".85" stroke="var(--{tone})" stroke-width="1.800" />
    {/each}
    <g transform="translate(858 4) rotate(5)">
      <path d="M6 6H238L262 13L238 20H6Z" fill="#3a2c1c" opacity=".2" transform="translate(3 7)" />
      <path d="M0 0H22V14H0Z" fill="#d98f83" /><path d="M20 0H34V14H20Z" fill="#c9b27a" /><path d="M24 0V14M29 0V14" stroke="#8d7440" stroke-width="1.200" />
      <path d="M34 0H232V14H34Z" fill="#5f7f6c" /><path d="M34 0H232V4.600H34Z" fill="#86a58f" /><path d="M34 10H232V14H34Z" fill="#41604f" />
      <path d="M232 0L258 7L232 14Q236 10 232 7Q236 4 232 0Z" fill="#ecd2a4" /><path d="M250 4.800L260 7L250 9.200Z" fill="#3a3330" />
    </g>

    <!-- Theirs is the colour of the plate, whatever the weather. -->
    <g style:--sap={look.sap}>
      {#each herbs as plant (plant.habit.id)}{#if plant.isBack}{@render herb(plant)}{/if}{/each}
      {#each herbs as plant (plant.habit.id)}{#if !plant.isBack}{@render herb(plant)}{/if}{/each}
    </g>
  </svg>
  <!-- Strokes of the pen by day, of white gouache by night, and only where the view is painted. -->
  <div class="painted-view"><Falling weather={now} night={look.night} {...fall} /></div>
  {@render children?.(shown)}
</div>

<style>
  .light {
    transform: translate(var(--x), var(--y));
  }
  .painted-view {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
    mask-image: linear-gradient(#000 76%, transparent 93%);
  }
  /* The whole sheet is seen: the painting ends before its edges. */
  @media (min-width: 1100px) {
    .painted-view {
      clip-path: polygon(2% 7%, 85.5% 6%, 87.5% 22%, 87.5% 32%, 90% 40%, 97% 47%, 98% 100%, 1.5% 100%);
    }
  }
  /* On a phone the greeting is written over these. */
  @media (max-width: 767px) {
    .lines {
      opacity: 0.16;
    }
    .high {
      display: none;
    }
    .light {
      transform: translate(962px, calc(var(--y) - 30px));
    }
  }
  .flock {
    animation: fly 46s ease-in-out infinite alternate;
  }
  .wing {
    animation: flap 1.3s ease-in-out infinite alternate;
  }
  .mill {
    animation: turn 26s linear infinite;
  }
  .heron {
    transform-origin: 0 0;
    animation: fish 11s ease-in-out infinite;
  }
  :global([data-resting]) :is(.flock, .wing, .mill, .heron) {
    animation-play-state: paused;
  }
  @keyframes fly {
    from {
      transform: translate(-60px, 26px);
    }
    to {
      transform: translate(130px, -22px);
    }
  }
  @keyframes flap {
    from {
      transform: scaleY(1.15);
    }
    to {
      transform: scaleY(0.3);
    }
  }
  @keyframes turn {
    to {
      transform: rotate(360deg);
    }
  }
  @keyframes fish {
    0%,
    70%,
    100% {
      transform: none;
    }
    78%,
    84% {
      transform: rotate(9deg) translateY(1px);
    }
  }
</style>
