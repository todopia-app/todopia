<script lang="ts">
  import type { FlowerId } from '../../../../life/domain/types';
  import { mix, WHITE } from '../../art/colour';
  import { candy, HEART, sparkle, star } from './puffs';

  interface Props {
    type: FlowerId;
    color: string;
    /** How tall it stands, 0 to 1. */
    growth: number;
    open: boolean;
    delay: number;
  }
  /** Something sweet on a stick that pops open. It stands on 0,0; its bud, stick and head move as those of `art/Flower`. */
  let { type, color, growth, open, delay }: Props = $props();

  const sweet = $derived(candy(color));
  const light = $derived(mix(sweet, WHITE, 0.45));
  const pale = $derived(mix(sweet, WHITE, 0.74));
  const deep = $derived(mix(sweet, '#a02a8c', 0.3));

  const PETALS = [0, 72, 144, 216, 288];
  const HANGING = [
    { x: -22, y: 2, size: 0.62, turn: 8 },
    { x: -8, y: -7, size: 0.7, turn: 4 },
    { x: 8, y: -7, size: 0.7, turn: -4 },
    { x: 22, y: 2, size: 0.62, turn: -8 }
  ];
  const FLOSS = [
    { y: 6, r: 17 },
    { y: -10, r: 14 },
    { y: -24, r: 11 },
    { y: -35, r: 7.5 }
  ];
  const SPARKS = [
    { x: -37, y: -22, size: 6.5 },
    { x: 35, y: -26, size: 9 },
    { x: 31, y: 14, size: 5.5 }
  ];
</script>

{#snippet face(y: number)}
  <g transform="translate(0 {y})">
    <path d="M-9 0q3 3.600 6 0M3 0q3 3.600 6 0" fill="none" stroke={mix(deep, '#3a1a38', 0.5)} stroke-width="1.700" stroke-linecap="round" />
    <path d="M-2.500 4.500q2.500 2.600 5 0" fill="none" stroke={mix(deep, '#3a1a38', 0.5)} stroke-width="1.500" stroke-linecap="round" />
    <ellipse cx="-11" cy="4" rx="3" ry="1.900" fill="#ff7fb6" opacity=".6" /><ellipse cx="11" cy="4" rx="3" ry="1.900" fill="#ff7fb6" opacity=".6" />
  </g>
{/snippet}

<g class={['flower', { bloom: open }]} style:--g={growth} style:--d="{delay}s">
  <g class="sway">
    <g class="stem">
      <path d="M0 3V-92" stroke="#fff6fb" stroke-width="6.500" stroke-linecap="round" />
      <path d="M0 0V-92" stroke={light} stroke-width="6.500" stroke-dasharray="6 8" />
    </g>
    <g class="leaves">
      <path d="M0 -14C-6 -30 -24 -36 -32 -27C-34 -16 -16 -8 0 -14Z" fill="#86d3b4" /><path d="M0 -18C6 -34 24 -40 32 -31C34 -20 16 -12 0 -18Z" fill="#a9e4cb" />
      <path d="M-4 -16Q-16 -20 -25 -25M4 -20Q16 -24 25 -29" stroke="#fff" stroke-width="1.600" stroke-linecap="round" fill="none" opacity=".6" />
    </g>
    <g class="head">
      <g class="bud">
        <path d="M-10 -8L-17 -15L-16 -3ZM10 -8L17 -15L16 -3Z" fill={light} stroke={light} stroke-width="2" stroke-linejoin="round" />
        <circle cy="-8" r="11" fill={mix(sweet, WHITE, 0.24)} />
        <path d="M-9 -12Q0 -20 9 -12M-10 -5Q0 -13 10 -5" stroke={pale} stroke-width="2.400" stroke-linecap="round" fill="none" />
      </g>
      <g class="petals">
        {#if type === 'daisy'}
          <circle cy="-8" r="27" fill={sweet} />
          <path d="M0 -8C4 -14 12 -8 8 0C2 9 -12 6 -13 -7C-14 -22 4 -29 16 -20C26 -11 24 6 12 13" fill="none" stroke={pale} stroke-width="6" stroke-linecap="round" />
          <path d="M-20 -17Q-17 -26 -9 -30" stroke="#fff" stroke-width="4" stroke-linecap="round" fill="none" opacity=".8" />
          <path d="M0 22C-14 12 -20 20 -16 28C-12 32 -4 28 0 24C4 28 12 32 16 28C20 20 14 12 0 22Z" fill={light} /><circle cy="23.500" r="3.600" fill={deep} />
        {:else if type === 'tulip'}
          <g transform="translate(0 -6) scale(1.32)">
            <path d={HEART} fill={sweet} stroke={sweet} stroke-width="3" stroke-linejoin="round" />
            <path d="M-14 -7Q-14 -14 -8 -15" stroke="#fff" stroke-width="3.400" stroke-linecap="round" fill="none" opacity=".85" />
            {@render face(-3)}
          </g>
        {:else if type === 'cosmos'}
          <g transform="translate(0 -6)">
            <path d={star(26)} fill={sweet} stroke={sweet} stroke-width="11" stroke-linejoin="round" />
            <path d={star(17)} fill={light} stroke={light} stroke-width="7" stroke-linejoin="round" opacity=".55" />
            {@render face(-1)}
          </g>
        {:else if type === 'pansy'}
          <path d="M-3 -4L-17 24L-7 20L-2 27L3 2ZM3 -4L17 24L7 20L2 27L-3 2Z" fill={deep} stroke={deep} stroke-width="2" stroke-linejoin="round" />
          <path d="M0 -6C-12 -24 -34 -28 -36 -14C-38 2 -20 10 0 -2ZM0 -6C12 -24 34 -28 36 -14C38 2 20 10 0 -2Z" fill={sweet} />
          <path d="M-5 -7C-14 -16 -25 -19 -28 -13C-29 -5 -17 0 -5 -4ZM5 -7C14 -16 25 -19 28 -13C29 -5 17 0 5 -4Z" fill={light} />
          <rect x="-7.500" y="-13" width="15" height="16" rx="6" fill={deep} /><path d="M-3 -8v6" stroke={pale} stroke-width="2.600" stroke-linecap="round" />
        {:else if type === 'bell'}
          <path d="M0 6C0 -18 -4 -26 -14 -24C-22 -22 -24 -14 -22 -8M0 -10C2 -26 14 -30 20 -20C23 -15 23 -12 22 -8M-8 -24v8M8 -24v8" fill="none" stroke="#86d3b4" stroke-width="3" stroke-linecap="round" />
          {#each HANGING as { x, y, size, turn } (x)}
            <g transform="translate({x} {y}) rotate({turn}) scale({size})"><path d={HEART} fill={x > 0 ? sweet : mix(sweet, WHITE, 0.22)} stroke={sweet} stroke-width="2.500" stroke-linejoin="round" /><path d="M-5 17Q0 26 5 17" fill={pale} /><path d="M-13 -7Q-13 -13 -8 -14" stroke="#fff" stroke-width="3.400" stroke-linecap="round" fill="none" opacity=".85" /></g>
          {/each}
        {:else if type === 'poppy'}
          <g transform="translate(0 -8)">
            {#each PETALS as turn, i (turn)}<circle transform="rotate({turn})" cy="-16.500" r="13.500" fill={i % 2 ? light : sweet} />{/each}
            {#each PETALS as turn (turn)}<path transform="rotate({turn})" d="M-4 -24q4 -4 8 0" stroke="#fff" stroke-width="2.400" stroke-linecap="round" fill="none" opacity=".7" />{/each}
            <circle r="13.500" fill="#ffe9a8" />
            {@render face(-1)}
          </g>
        {:else}
          <path d="M-13 14L0 40L13 14Z" fill="#f4bd8b" stroke="#f4bd8b" stroke-width="3" stroke-linejoin="round" /><path d="M-8 18L4 32M8 18L-4 32" stroke="#d99560" stroke-width="1.600" />
          {#each FLOSS as { y, r }, i (y)}<ellipse cy={y} rx={r} ry={r * 0.74} fill={i % 2 ? light : sweet} />{/each}
          <path d="M-11 4Q-8 -2 0 -2M-8 -12Q-6 -17 0 -17" stroke="#fff" stroke-width="2.600" stroke-linecap="round" fill="none" opacity=".75" />
          <path transform="translate(0 -47)" d={star(5.5)} fill="#ffd76e" stroke="#ffd76e" stroke-width="3" stroke-linejoin="round" />
        {/if}
        {#each SPARKS as { x, y, size }, i (x)}
          <g transform="translate({x} {y})"><path class="tw" style:animation-delay="{-i * 0.9 - delay}s" d={sparkle(size)} fill={i % 2 ? '#fff' : mix(sweet, '#fff3b8', 0.4)} /></g>
        {/each}
      </g>
    </g>
  </g>
</g>
