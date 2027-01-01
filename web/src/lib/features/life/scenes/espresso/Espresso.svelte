<script module lang="ts">
  import Mini from "./Mini.svelte";

  export { Mini };
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import { seeded } from '../../../../life/domain/misc';
  import { useAir } from '../../art/air.svelte';
  import { mix } from '../../art/colour';
  import { lookAt, lookStyle, useDay } from '../../art/day.svelte';
  import Falling from '../../art/Falling.svelte';
  import { plantHabits } from '../../art/lake/plants';
  import { pauseOffScreen } from '../../art/pause';
  import { FAIR, under } from '../../art/weather';
  import type { SceneProps } from '../../look.svelte';
  import Cat from './Cat.svelte';
  import Drink from './Drink.svelte';
  import { HOURS, sunAt } from './hours';
  import Paints from './Paints.svelte';
  import Street from './Street.svelte';
  import { DROPS, RUNNERS } from './street';

  /** The seat at the big window of a small café. Every habit is a coffee on the bar; done, it is poured. */
  let { habits, time, onflower, sunrise = false, weather = FAIR, children }: SceneProps = $props();
  const id = $props.id();

  const day = useDay(() => time, untrack(() => sunrise));
  const shown = $derived(day.shown);
  const air = useAir(() => weather);
  const now = $derived(air.now);
  const look = $derived.by(() => {
    const { night, colours } = lookAt(HOURS, shown);
    const { wall, wood, front } = colours;
    // The weather stays on the other side of the glass.
    return { night, colours: { ...under(colours, now, ['road'], night), wall, wood, front } };
  });
  const sun = $derived(sunAt(shown) * air.open);
  /** On a grey day the lamps are the sun of the place. */
  const lamps = $derived(Math.min(1, 0.45 + look.night * 0.55 + now.cover * 0.3));
  /** What the warm breath of a café leaves on cold glass, from the edges in. */
  const breath = $derived(Math.min(1, now.rain * 0.55 + now.snow * 0.95 + now.fog * 0.6));

  const random = seeded(5);
  /** The grain runs the whole length of the bar. */
  const grain = Array.from({ length: 17 }, (_, i) => {
    const wave = () => Math.round(random() * 7 - 3.5);
    return { d: `M-10 ${Math.round(396 + i * 7 + random() * 4)}q180 ${wave()} 370 ${wave()}t380 ${wave()}t360 ${wave()}t380 0`, width: Math.round((0.8 + random() * 1.8) * 10) / 10, isLight: i % 4 === 1 };
  });
  const LAMPS = [
    { x: 1122, y: 98 },
    { x: 1326, y: 72 }
  ];
  /** The brightest lights again, long and soft in the polish. */
  const SHINES = [
    { x: 408, width: 34, strength: 0.16 },
    { x: 560, width: 26, strength: 0.2 },
    { x: 708, width: 22, strength: 0.24 },
    { x: 1122, width: 62, strength: 0.42 },
    { x: 1326, width: 62, strength: 0.42 }
  ];
  /** A little bigger than flowers would stand, as long as there is room. */
  const SIZE = 1.14;
  /** In a crowd the drinks of one row stand between those of the other, so they may be bigger than their share of the bar. */
  const crowd = $derived(Math.min(1.6, Math.max(1, habits.length / 13)));
  const drinks = $derived(plantHabits(habits).map((plant) => ({ ...plant, y: plant.y - 4, scale: plant.scale * SIZE * crowd })));
</script>

<div class="lake" style={lookStyle(look)}>
  <svg class="scene" viewBox="0 0 1440 510" preserveAspectRatio="xMidYMax slice" aria-hidden="true" {@attach pauseOffScreen}>
    <Street hour={shown} {id} {sun} {now} />
  </svg>
  <Falling weather={now} night={look.night} rain="#dbe4f0" />
  <svg class="scene" viewBox="0 0 1440 510" preserveAspectRatio="xMidYMax slice" aria-hidden="true" {@attach pauseOffScreen}>
    <Paints {id} />
    <defs>
      <linearGradient id="{id}-wall"><stop stop-color="var(--wall)" /><stop offset=".34" stop-color="var(--wall)" stop-opacity=".95" /><stop offset=".68" stop-color="var(--wall)" stop-opacity=".56" /><stop offset="1" stop-color="var(--wall)" stop-opacity="0" /></linearGradient>
      <linearGradient id="{id}-bar" x2="0" y2="1"><stop stop-color="var(--wood)" /><stop offset="1" stop-color="var(--front)" /></linearGradient>
      <linearGradient id="{id}-brass"><stop stop-color="#6d451f" /><stop offset=".2" stop-color="#b07a38" /><stop offset=".62" stop-color="#eac27c" /><stop offset=".74" stop-color="#fbe3ab" /><stop offset=".84" stop-color="#cf9b51" /><stop offset="1" stop-color="#7d5226" /></linearGradient>
      <radialGradient id="{id}-light"><stop stop-color="#ffdca0" stop-opacity=".8" /><stop offset=".3" stop-color="#ffc677" stop-opacity=".3" /><stop offset="1" stop-color="#ffb35c" stop-opacity="0" /></radialGradient>
      <linearGradient id="{id}-drop" x2="0" y2="1"><stop stop-color="#0c1222" stop-opacity=".5" /><stop offset=".55" stop-color="#8d95a5" stop-opacity=".16" /><stop offset="1" stop-color="#fff0d8" stop-opacity=".85" /></linearGradient>
      <linearGradient id="{id}-trail" x2="0" y2="1"><stop stop-color="#e8eef8" stop-opacity="0" /><stop offset="1" stop-color="#e8eef8" stop-opacity=".4" /></linearGradient>
      <linearGradient id="{id}-mist" x2="0" y2="1"><stop stop-color="#e6ecf2" stop-opacity="0" /><stop offset="1" stop-color="#e6ecf2" stop-opacity=".2" /></linearGradient>
      <radialGradient id="{id}-breath" gradientUnits="userSpaceOnUse" cx="1000" cy="200" r="560" gradientTransform="matrix(1 0 0 .5 0 100)"><stop offset=".5" stop-color="#e3eaf1" stop-opacity="0" /><stop offset=".82" stop-color="#e3eaf1" stop-opacity=".26" /><stop offset="1" stop-color="#e3eaf1" stop-opacity=".44" /></radialGradient>
      <g id="{id}-bead"><path d="M0 -5.500C2.600 -3 4.200 -.8 4.200 1.700A4.200 4.200 0 0 1 -4.200 1.700C-4.200 -.8 -2.600 -3 0 -5.500Z" fill="url(#{id}-drop)" /><circle cx="-1.300" cy="-.6" r=".9" fill="#fff" opacity=".8" /></g>
    </defs>

    <!-- The glass: mist at its foot, drops that hang and drops that run. -->
    {#if now.snow > 0.02}<path d="M420 390V381Q560 374 690 372T900 375T1130 369T1310 360T1450 350V390Z" fill={mix('#f2f6fb', '#8fa0c4', look.night)} stroke={mix('#f2f6fb', '#8fa0c4', look.night)} stroke-width="9" stroke-opacity=".35" opacity={now.snow * 0.9} />{/if}
    <rect y="296" width="1440" height="92" fill="url(#{id}-mist)" />
    {#if breath > 0.02}<rect width="1440" height="390" fill="url(#{id}-breath)" opacity={breath} />{/if}
    {#if now.rain > 0}
      <g opacity={now.rain}>
        {#each DROPS as { x, y, size }, i (i)}<use href="#{id}-bead" transform="translate({x} {y}) scale({size})" opacity=".8" />{/each}
        {#each RUNNERS as { x, y, size, run, seconds, isLate } (x)}
          <g transform="translate({x} {y})">
            <g class={['runs', { late: isLate }]} style:--run="{run}px" style:--s="{seconds}s">
              <rect class="trail" x="-1.300" width="2.600" height={run} fill="url(#{id}-trail)" />
              <g class="runner"><use href="#{id}-bead" transform="scale({size})" /></g>
            </g>
          </g>
        {/each}
      </g>
    {/if}
    <rect width="620" height="390" fill="url(#{id}-wall)" />

    {#each LAMPS as { x, y } (x)}
      <g transform="translate({x} {y})">
        <circle cy="14" r="190" fill="url(#{id}-light)" opacity={lamps} />
        <path d="M0 -62V-140" stroke="#1a0e08" stroke-width="2.600" />
        <path d="M-58 0C-57 -30 -34 -47 -10 -51V-63Q0 -67 10 -63V-51C34 -47 57 -30 58 0A58 13 0 0 1 -58 0Z" fill="url(#{id}-brass)" />
        <ellipse rx="58" ry="13" fill="#8a5a28" /><ellipse cy="1" rx="54" ry="11" fill="#ffe2a6" /><ellipse cy="2.500" rx="30" ry="7" fill="#fffaf0" />
      </g>
    {/each}

    <!-- The bar: walnut, polished; it keeps a long shine of everything that is bright. -->
    <rect y="380" width="1440" height="10" fill="#180d08" />
    <rect y="386" width="1440" height="130" fill="url(#{id}-bar)" />
    {#each grain as { d, width, isLight }, i (i)}<path {d} fill="none" stroke={isLight ? '#ffd9a6' : '#1f0e07'} stroke-width={width} opacity={isLight ? 0.08 : 0.16} />{/each}
    <ellipse cx="905" cy="396" rx="210" ry="74" fill="url(#{id}-open)" opacity={0.34 + sun * 0.36} />
    {#each [360, 1122, 1326] as x (x)}<ellipse cx={x} cy="446" rx="300" ry="62" fill="url(#{id}-light)" opacity={lamps * (x < 600 ? 0.36 : 0.62)} />{/each}
    {#each SHINES as { x, width, strength } (x)}<ellipse cx={x} cy="392" rx={width} ry="96" fill="url(#{id}-amber-wet)" opacity={strength * lamps} />{/each}
    <path d="M0 387.500H1440" stroke="#ffe0b0" stroke-width="1.600" opacity=".42" />

    <g transform="translate(1374 398)"><Cat {id} /></g>

    {#each drinks as { habit, x, y, scale, isOpen, delay } (habit.id)}
      <g transform="translate({x} {y}) scale({scale})">
        <!-- The same button for keyboards and screen readers is the habit's card. -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <g class={{ spot: onflower }} data-habit={habit.id} onclick={() => onflower?.(habit)}>
          <title>{habit.name}</title>
          <rect x="-40" y="-108" width="80" height="120" fill="transparent" />
          <Drink {id} type={habit.flower} color={habit.c} progress={isOpen ? 1 : Math.min(0.99, habit.val / habit.goal)} delay={delay * 7} />
        </g>
      </g>
    {/each}
  </svg>
  {@render children?.(shown)}
</div>

<style>
  .runner {
    animation: esp-run var(--s) linear infinite;
  }
  .trail {
    transform-origin: 0 0;
    animation: esp-trail var(--s) linear infinite;
  }
  .late * {
    animation-delay: calc(var(--s) * -0.45);
  }
  /* A drop gathers, hangs, gives way a little, hangs again, and then runs. */
  @keyframes esp-run {
    0% {
      opacity: 0;
      transform: scale(0.3);
    }
    20% {
      opacity: 0.9;
      transform: scale(0.9);
    }
    58% {
      transform: scale(1);
      animation-timing-function: ease-in;
    }
    61% {
      transform: translateY(calc(var(--run) * 0.12)) scale(0.96, 1.15);
      animation-timing-function: ease-out;
    }
    63%,
    73% {
      transform: translateY(calc(var(--run) * 0.15)) scale(1);
      animation-timing-function: ease-in;
    }
    78% {
      transform: translateY(calc(var(--run) * 0.52)) scale(0.9, 1.35);
      animation-timing-function: ease-out;
    }
    80%,
    83% {
      opacity: 0.9;
      transform: translateY(calc(var(--run) * 0.57)) scale(0.95);
      animation-timing-function: ease-in;
    }
    88% {
      opacity: 0.9;
      transform: translateY(var(--run)) scale(0.8, 1.4);
    }
    89%,
    100% {
      opacity: 0;
      transform: translateY(var(--run)) scale(0.7);
    }
  }
  @keyframes esp-trail {
    0%,
    58% {
      opacity: 0.8;
      transform: scaleY(0);
      animation-timing-function: ease-in;
    }
    61% {
      transform: scaleY(0.12);
      animation-timing-function: ease-out;
    }
    63%,
    73% {
      transform: scaleY(0.15);
      animation-timing-function: ease-in;
    }
    78% {
      transform: scaleY(0.52);
      animation-timing-function: ease-out;
    }
    80%,
    83% {
      transform: scaleY(0.57);
      animation-timing-function: ease-in;
    }
    88% {
      opacity: 0.8;
      transform: scaleY(1);
    }
    99%,
    100% {
      opacity: 0;
      transform: scaleY(1);
    }
  }
  :global([data-resting]) :is(.runner, .trail) {
    animation-play-state: paused;
  }
  @media (prefers-reduced-motion: reduce) {
    .runner {
      animation: none;
    }
    .trail {
      display: none;
    }
  }
</style>
