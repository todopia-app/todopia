<script lang="ts">
  import { HEART } from './puffs';

  /** A small castle of icing on 0,0: 230 wide, 190 high. `lit`: 0 to 1, how brightly the windows shine. */
  let { lit }: { lit: number } = $props();

  const tint = (color: string, share = 46) => `color-mix(in srgb, ${color}, #4a2f8c calc(var(--n) * ${share}%))`;
  const TOWERS = [
    { x: -92, wide: 34, high: 84, roof: 44, color: '#fff2fa', top: '#e879c8' },
    { x: 92, wide: 34, high: 96, roof: 46, color: '#fff2fa', top: '#b78ae6' },
    { x: -48, wide: 40, high: 112, roof: 52, color: '#fde0f3', top: '#b78ae6' },
    { x: 50, wide: 38, high: 124, roof: 54, color: '#fde0f3', top: '#e879c8' }
  ];
  const notches = (from: number, count: number, y: number) => Array.from({ length: count }, (_, i) => `M${from + i * 13} ${y}v-7q0 -4 4 -4t4 4v7Z`).join('');
</script>

{#snippet roof(x: number, y: number, wide: number, high: number, color: string)}
  <path class="sugar" transform="translate(0 -6)" d="M{x - wide / 2 - 7} {y}Q{x - 7} {y - high * 0.42} {x} {y - high}Q{x + 7} {y - high * 0.42} {x + wide / 2 + 7} {y}Q{x} {y + 9} {x - wide / 2 - 7} {y}Z" />
  <path d="M{x - wide / 2 - 7} {y}Q{x - 7} {y - high * 0.42} {x} {y - high}Q{x + 7} {y - high * 0.42} {x + wide / 2 + 7} {y}Q{x} {y + 9} {x - wide / 2 - 7} {y}Z" fill={tint(color, 36)} />
  <path d="M{x + 2} {y - high + 8}Q{x + 8} {y - high * 0.42} {x + wide / 2 + 5} {y}Q{x + 12} {y + 5} {x + 6} {y + 4}Q{x + 8} {y - high * 0.4} {x + 2} {y - high + 8}Z" fill="#5a1f6e" opacity=".14" />
  <path d="M{x - wide / 2 + 3} {y - 9}q4 5 8 0M{x - 6} {y - 7}q5 5 10 0M{x - 8} {y - 21}q5 5 9 0" stroke="#fff" stroke-width="1.900" stroke-linecap="round" fill="none" opacity=".5" />
{/snippet}

{#snippet flag(x: number, y: number, color: string)}
  <path d="M{x} {y + 4}V{y - 22}" stroke={tint('#f7c56b')} stroke-width="2.400" stroke-linecap="round" />
  <g transform="translate({x} {y - 21})"><path class="flag" d="M0 0Q9 -5 14 0T25 1L18 6L25 12Q18 14 13 11T0 12Z" fill={tint(color, 30)} /></g>
{/snippet}

{#each TOWERS as { x, wide, high, roof: tall, color, top } (x)}
  <rect x={x - wide / 2} y={-high} width={wide} height={high + 12} fill={tint(color)} />
  <rect x={x + wide / 2 - 10} y={-high} width="10" height={high + 12} fill="#8d3f9c" opacity=".1" />
  {@render roof(x, -high, wide, tall, top)}
  <path d="M{x - 6} {-high + 34}v-9q0 -7 6 -7t6 7v9Z" fill="#a85aa8" opacity=".5" /><path d="M{x - 6} {-high + 34}v-9q0 -7 6 -7t6 7v9Z" fill="#ffe08a" opacity={lit} />
{/each}
{@render flag(-48, -163, '#ff8fd0')}
{@render flag(92, -141, '#ffd36e')}
<!-- The keep -->
<rect x="-26" y="-146" width="54" height="160" fill={tint('#fff7fc')} /><rect x="16" y="-146" width="12" height="160" fill="#8d3f9c" opacity=".1" />
{@render roof(1, -146, 54, 62, '#f55dc6')}
{@render flag(1, -207, '#b78ae6')}
<g transform="translate(1 -112) scale(.62)"><path d={HEART} fill="#a85aa8" opacity=".5" /><path d={HEART} fill="#ffe08a" opacity={lit} /></g>
<!-- The wall and the gate -->
<path d="M-112 46V-46H114V46Z" fill={tint('#ffe9f6')} />
<path d={notches(-112, 18, -45)} fill={tint('#ffe9f6')} />
<path d="M-112 -34H114" stroke={tint('#f3a9dc', 30)} stroke-width="4" stroke-dasharray="1 9" stroke-linecap="round" />
<path d="M-20 14V-14Q-20 -33 1 -33T22 -14V14Z" fill={tint('#f7a5dc', 30)} /><path d="M-14 14V-12Q-14 -26 1 -26T16 -12V14Z" fill={tint('#9a4f9e', 20)} /><path d="M-14 14V-12Q-14 -26 1 -26T16 -12V14Z" fill="#ffd98a" opacity={lit * 0.85} />
<path d="M1 -26V14" stroke={tint('#f7a5dc', 30)} stroke-width="2" /><circle cx="6" cy="-4" r="1.800" fill="#ffd36e" />
{#each [-86, -52, 54, 88] as x (x)}<g transform="translate({x} -10) scale(.42)"><path d={HEART} fill={tint('#f59bd8', 20)} /></g>{/each}

<style>
  /* Snow on the roofs (--an-snow). */
  .sugar {
    fill: color-mix(in srgb, #fff, #6a4fa8 calc(var(--n) * 34%));
    opacity: var(--an-snow);
  }
  .flag {
    animation: flutter 1.8s ease-in-out infinite alternate;
  }
  :global([data-resting]) .flag {
    animation-play-state: paused;
  }
  @keyframes flutter {
    from {
      transform: scaleX(0.86) skewY(-7deg);
    }
    to {
      transform: scaleX(1.05) skewY(8deg);
    }
  }
</style>
