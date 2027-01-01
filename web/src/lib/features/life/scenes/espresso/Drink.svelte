<script lang="ts">
  import type { FlowerId } from '../../../../life/domain/types';
  import { mix, SHADE, WHITE } from '../../art/colour';
  import { DRINKS, VESSELS } from './vessels';

  interface Props {
    /** The id of the `Paints` in the same picture. */
    id: string;
    type: FlowerId;
    color: string;
    /** How much is poured, 0 to 1; at 1 it is served. */
    progress: number;
    /** Seconds by which its steam is behind the others'. */
    delay?: number;
  }
  /** A coffee that stands on 0,0. A clean vessel until the habit is done; then it is full, and wears the habit's colour. */
  let { id, type, color, progress, delay = 0 }: Props = $props();

  const drink = $derived(DRINKS[type]);
  const { body, rim, foot, depth } = $derived(VESSELS[drink]);
  const isServed = $derived(progress >= 1);
  const level = $derived(isServed ? 1 : progress * 0.72);
  const glaze = $derived(mix(color, '#8a4a22', 0.14));
  const lit = $derived(mix(glaze, WHITE, 0.32));
  const deep = $derived(mix(glaze, SHADE, 0.36));
  const isHot = $derived(drink !== 'iced');
  const steamY = $derived(drink === 'pourover' ? -80 : drink === 'press' ? -76 : rim.y);

  const PORCELAIN = '#efe2cf';
  const url = (paint: string) => `url(#${id}-${paint})`;
</script>

{#snippet saucer(rx: number, ry: number, isGlazed: boolean)}
  <ellipse cy="-1" {rx} {ry} fill="#8f7a66" />
  <ellipse cy="-3" {rx} {ry} fill={PORCELAIN} />
  {#if isGlazed}<ellipse class="glaze" cy="-3" {rx} {ry} fill={glaze} />{/if}
  <ellipse cy="-3" {rx} {ry} fill={url('round')} opacity=".6" />
  <ellipse cy="-3.200" rx={rx * 0.62} ry={ry * 0.58} fill="#2a150c" opacity=".13" />
  <path d="M{-rx + 1.5} -4.500A{rx - 1.5} {ry - 1} 0 0 1 {rx - 1.5} -4.500" fill="none" stroke="#fff8ea" stroke-width="1" opacity=".6" />
{/snippet}

{#snippet handle(d: string, width: number)}
  <g fill="none" stroke-linecap="round">
    <path {d} stroke="#9a8570" stroke-width={width + 1.2} />
    <path {d} stroke={PORCELAIN} stroke-width={width} />
    <path class="glaze" {d} stroke={glaze} stroke-width={width} />
    <path {d} stroke="#fff3dc" stroke-width={width * 0.26} opacity=".5" transform="translate(.8 -.9)" />
  </g>
{/snippet}

<!-- Of porcelain: one looks in from above and sees the coffee come up. -->
{#snippet porcelain()}
  <path d={body} fill={PORCELAIN} />
  {#if drink === 'mug'}
    <!-- Dipped in the glaze; the foot stays bare clay. -->
    <path d={body} fill="#b98d68" />
    <path d="M-22 -54C-22.900 -44 -23.400 -32 -23 -22Q-17 -14 -11 -16.500T2 -13.500T13 -15.500T23 -21C23.400 -32 22.900 -44 22 -54A22 7.600 0 0 1 -22 -54Z" fill={PORCELAIN} />
    <path class="glaze" d="M-22 -54C-22.900 -44 -23.400 -32 -23 -22Q-17 -14 -11 -16.500T2 -13.500T13 -15.500T23 -21C23.400 -32 22.900 -44 22 -54A22 7.600 0 0 1 -22 -54Z" fill={glaze} />
  {:else}
    <path class="glaze" d={body} fill={glaze} />
  {/if}
  <path d={body} fill={url('round')} />
  <path d={body} fill={url('under')} />
  <ellipse cy={rim.y} rx={rim.rx} ry={rim.ry} fill="#fdf4e4" />
  <g clip-path={url(drink)}>
    <ellipse cy={rim.y} rx={rim.rx} ry={rim.ry} fill={url('inside')} />
    <g class="level" style:--depth="{depth}px" style:transform-origin="0 {rim.y}px">
      <ellipse cy={rim.y + 2} rx={rim.rx - 2} ry={rim.ry - 1.2} fill={drink === 'mug' ? '#2c140a' : url('crema')} />
      {#if drink === 'mug'}
        <path d="M{-rim.rx + 5} {rim.y + 2.5}A{rim.rx - 5} {rim.ry - 3} 0 0 0 {rim.rx - 6} {rim.y + 3}" fill="none" stroke="#b77c47" stroke-width="1.3" opacity=".8" />
        <ellipse cx="7" cy={rim.y + 0.4} rx="6" ry="1.500" fill="#ffd9a0" opacity=".5" />
      {:else if drink === 'cappuccino'}
        <g class="art" transform="translate(0 {rim.y + 2}) scale(1 .37)">
          <path d="M0 18C-7 10 -19 4 -17 -7C-15 -15 -5 -15 0 -7C5 -15 15 -15 17 -7C19 4 7 10 0 18Z" fill="#fff4e2" />
          <path d="M0 10C-5 5 -11 1 -10 -4.500C-8.500 -9 -3 -8 0 -3C3 -8 8.500 -9 10 -4.500C11 1 5 5 0 10Z" fill="none" stroke="#c08a50" stroke-width="2.400" />
        </g>
      {:else}
        <ellipse cx="3.500" cy={rim.y + 1.4} rx="7" ry="1.700" fill="#e8b474" opacity=".7" />
      {/if}
    </g>
  </g>
{/snippet}

<!-- Of glass: the coffee comes up behind the wall. -->
{#snippet glass()}
  <path d={body} fill="#dbe7f0" opacity=".1" />
  <g clip-path={url(drink)}>
    <g class="level" style:--depth="{depth}px">
      {#if drink === 'latte'}
        <rect x="-18" y="-83" width="36" height="82" fill={url('layers')} />
        <ellipse cy="-83" rx="16" ry="5" fill="#fffaf0" /><ellipse cx="2" cy="-83.400" rx="9" ry="2.300" fill="#d7a877" opacity=".5" />
      {:else if drink === 'iced'}
        <rect x="-22" y="-59" width="44" height="62" fill={url('cold')} />
        <path d="M-20 -30C-10 -40 -6 -22 2 -32S14 -38 20 -26V-12C8 -20 -6 -8 -20 -16Z" fill="#f3e2c7" opacity=".34" />
        <ellipse cy="-59" rx="21" ry="6.800" fill="#7d4a2a" />
        <g fill="#eaf3f8" stroke="#fff" stroke-width=".8" fill-opacity=".42" stroke-opacity=".75">
          <path d="M-15 -63l11 -3l4 9l-11 4Z" /><path d="M2 -60l10 -5l5 9l-10 5Z" /><path d="M-9 -49l11 1l-1 11l-11 -1Z" fill-opacity=".24" stroke-opacity=".4" />
        </g>
      {:else if drink === 'press'}
        <rect x="-19" y="-54" width="38" height="56" fill={url('coffee')} />
        <ellipse cy="-54" rx="17.500" ry="6" fill="#9a5f31" /><ellipse cx="2" cy="-54.500" rx="11" ry="3" fill="#c58c52" opacity=".8" />
      {:else}
        <rect x="-26" y="-26" width="52" height="30" fill={url('coffee')} />
        <ellipse cy="-26" rx="22" ry="6" fill="#7c4422" />
      {/if}
    </g>
  </g>
  <!-- The thick foot, the wall with its two lights, the rim. -->
  <path d={body} fill={url('glass')} />
  <ellipse cy={drink === 'pourover' ? -1.5 : -3.6} rx={foot.rx * (drink === 'latte' ? 0.48 : drink === 'iced' ? 0.6 : 0.82)} ry="2.600" fill="#fff" opacity=".2" />
  <path d="M{-rim.rx * 0.7} {rim.y + 13}L{-rim.rx * 0.62} {rim.y * 0.36}" stroke="#fff" stroke-width="2.200" stroke-linecap="round" opacity={drink === 'pourover' ? 0 : 0.5} />
  <ellipse cy={rim.y} rx={rim.rx} ry={rim.ry} fill="none" stroke="#fff8ec" stroke-width="1.300" opacity=".85" />
{/snippet}

<g class={['drink', { served: isServed, poured: level > 0 }]} style:--level={level} style:--d="{-delay}s">
  <path class="around" d={body} transform="translate(0 {foot.ry * 0.35}) scale(1 -.55)" fill={url('mirror')} />
  <ellipse cx="-5" cy="1.500" rx={foot.rx * 1.32} ry={foot.ry * 1.3} fill={url('contact')} />
  {#if drink === 'cappuccino' || drink === 'espresso' || drink === 'latte'}
    {@render saucer(foot.rx, foot.ry, true)}
  {:else if drink === 'iced'}
    <ellipse cy=".6" rx={foot.rx} ry={foot.ry} fill="#3b2417" /><ellipse cy="-1" rx={foot.rx} ry={foot.ry} fill="#a98a6c" /><ellipse class="glaze" cy="-1" rx={foot.rx} ry={foot.ry} fill={deep} />
  {/if}

  {#if drink === 'cappuccino'}
    {@render handle('M27 -34C41 -39 43 -21 22 -19', 4.6)}
    {@render porcelain()}
  {:else if drink === 'espresso'}
    <path d="M-27 -2.500L-10 2.500" stroke="#e9dccb" stroke-width="1.800" stroke-linecap="round" /><ellipse cx="-7" cy="3.300" rx="5" ry="2" fill="#e9dccb" transform="rotate(14 -7 3.300)" />
    {@render handle('M16.500 -28C27 -31 28 -17 14 -15.500', 3.6)}
    {@render porcelain()}
  {:else if drink === 'mug'}
    {@render handle('M21 -44C38 -48 39 -14 21 -15', 6)}
    {@render porcelain()}
  {:else if drink === 'latte'}
    {@render glass()}
    <path d="M-13.700 -34A13.700 4.400 0 0 0 13.700 -34L13.200 -22A13.200 4.200 0 0 1 -13.200 -22Z" fill={PORCELAIN} opacity=".5" />
    <path class="glaze" d="M-13.700 -34A13.700 4.400 0 0 0 13.700 -34L13.200 -22A13.200 4.200 0 0 1 -13.200 -22Z" fill={glaze} />
    <path d="M-13.700 -34A13.700 4.400 0 0 0 13.700 -34L13.200 -22A13.200 4.200 0 0 1 -13.200 -22Z" fill={url('round')} />
  {:else if drink === 'iced'}
    <path d="M7 -52L15 -92" stroke={PORCELAIN} stroke-width="3.600" stroke-linecap="round" /><path class="glaze" d="M7 -52L15 -92" stroke={lit} stroke-width="3.600" stroke-linecap="round" />
    {@render glass()}
    <g class="after" fill="#f4fbff">
      <circle cx="-15" cy="-36" r="1.100" /><circle cx="-12" cy="-24" r="1.500" /><circle cx="-6" cy="-41" r=".9" /><circle cx="3" cy="-20" r="1.200" /><circle cx="11" cy="-34" r="1.500" /><circle cx="13.500" cy="-17" r="1" /><path d="M7.500 -46q1.600 5 0 7q-1.600 -2 0 -7ZM-9 -17q1.800 6 0 8q-1.800 -2 0 -8Z" />
    </g>
  {:else if drink === 'press'}
    <path d="M17 -62C35 -65 36 -16 17 -17" fill="none" stroke="#5e493a" stroke-width="5" stroke-linecap="round" /><path class="glaze" d="M17 -62C35 -65 36 -16 17 -17" fill="none" stroke={glaze} stroke-width="5" stroke-linecap="round" /><path class="glaze" d="M19 -62.500C35.500 -64 35.500 -20 22 -18" fill="none" stroke="#fff3dc" stroke-width="1.300" stroke-linecap="round" opacity=".5" />
    {@render glass()}
    <!-- Brass: the frame around the glass, the lid, and the plunger that stands high while the coffee draws. -->
    <path d="M-18.500 -14V-6C-14 1.600 14 1.600 18.500 -6V-14A18.500 6 0 0 1 -18.500 -14ZM-18.500 -62A18.500 6 0 0 0 18.500 -62V-66A18.500 6 0 0 1 -18.500 -66ZM-13 -60V-10h2.400V-59ZM10.600 -59V-10h2.400V-60Z" fill="#c9974f" />
    <path d="M-18.500 -14V-6C-14 1.600 14 1.600 18.500 -6V-14A18.500 6 0 0 1 -18.500 -14ZM-18.500 -62A18.500 6 0 0 0 18.500 -62V-66A18.500 6 0 0 1 -18.500 -66Z" fill={url('round')} />
    <g class="plunger"><path d="M0 -76V-96" stroke="#e6c68e" stroke-width="2.200" /><circle cy="-99" r="4.600" fill="#5e493a" /><circle class="glaze" cy="-99" r="4.600" fill={glaze} /><circle cx="1.500" cy="-100.500" r="1.300" fill="#fff3dc" opacity=".7" /></g>
    <path d="M-19 -69C-17 -79 17 -79 19 -69A19 6.400 0 0 1 -19 -69Z" fill="#c9974f" /><path d="M-19 -69C-17 -79 17 -79 19 -69A19 6.400 0 0 1 -19 -69Z" fill={url('round')} /><path d="M2 -75.500Q10 -75 14.500 -71.500" fill="none" stroke="#fff0cc" stroke-width="1.500" stroke-linecap="round" opacity=".8" />
  {:else}
    {@render glass()}
    <!-- The dripper: a cone of porcelain on its plate, a paper filter, the wet bed of coffee. -->
    <path d="M24 -72C38 -74 37 -55 14 -57" fill="none" stroke={PORCELAIN} stroke-width="4" stroke-linecap="round" /><path class="glaze" d="M24 -72C38 -74 37 -55 14 -57" fill="none" stroke={glaze} stroke-width="4" stroke-linecap="round" />
    <ellipse cy="-46.500" rx="19" ry="6" fill="#8f7a66" /><ellipse cy="-48.500" rx="19" ry="6" fill={PORCELAIN} /><ellipse class="glaze" cy="-48.500" rx="19" ry="6" fill={glaze} />
    <path d="M-28 -80L-9 -51A9 3 0 0 0 9 -51L28 -80Z" fill={PORCELAIN} /><path class="glaze" d="M-28 -80L-9 -51A9 3 0 0 0 9 -51L28 -80Z" fill={glaze} /><path d="M-28 -80L-9 -51A9 3 0 0 0 9 -51L28 -80Z" fill={url('round')} />
    <ellipse cy="-80" rx="28" ry="9.400" fill="#fdf4e4" /><ellipse cy="-80" rx="25.500" ry="8.100" fill="#cdb797" /><path d="M-25.500 -80A25.500 8.100 0 0 1 25.500 -80Q14 -76.500 0 -76.500T-25.500 -80Z" fill="#a98f6e" opacity=".6" />
    <g class="after"><ellipse cy="-77.500" rx="19" ry="5" fill="#2f170c" /><ellipse cx="4" cy="-78" rx="9" ry="1.900" fill="#8a5429" opacity=".8" /></g>
  {/if}

  {#if isHot}
    <g class="after around" transform="translate(0 {steamY})">
      <path class="steam" d="M-7 2C-13 -10 0 -17 -6 -29C-10 -38 -3 -44 -5 -54C4 -44 1 -37 3 -29C6 -17 -5 -10 -1 2Z" fill={url('steam')} />
      <path class="steam late" d="M4 0C-2 -10 11 -19 6 -30C3 -38 10 -44 8 -50C16 -42 12 -36 13 -29C16 -17 5 -10 9 0Z" fill={url('steam')} />
    </g>
  {/if}
</g>

<style>
  /* One clean pour: everything is over in 400 ms. */
  .level {
    transform: translateY(calc((1 - var(--level)) * var(--depth)));
    opacity: 0;
    transition: transform 0.4s cubic-bezier(0.22, 0.8, 0.3, 1), opacity 0.12s;
  }
  .poured .level {
    opacity: 1;
  }
  .glaze {
    opacity: 0.2;
    transition: opacity 0.32s ease-out;
  }
  .served .glaze {
    opacity: 1;
  }
  .art,
  .after {
    opacity: 0;
    transition: opacity 0.2s;
  }
  .served .art {
    opacity: 1;
    transition: opacity 0.22s 0.16s;
  }
  .served .after {
    opacity: 1;
    transition: opacity 0.3s 0.12s;
  }
  .plunger {
    transition: transform 0.4s cubic-bezier(0.22, 0.8, 0.3, 1);
    transform: translateY(13px);
  }
  .served .plunger {
    transform: none;
  }
  .steam {
    transform-origin: 0 0;
    animation: esp-steam 7.3s linear var(--d) infinite;
    opacity: 0.55;
  }
  .steam.late {
    animation-duration: 9.1s;
    animation-delay: calc(var(--d) - 3.7s);
  }
  @keyframes esp-steam {
    0% {
      opacity: 0;
      transform: translateY(5px) scale(0.8, 0.5);
    }
    30% {
      opacity: 0.95;
    }
    100% {
      opacity: 0;
      transform: translate(3px, -20px) scale(1.5, 1.2);
    }
  }
  :global([data-resting]) .steam {
    animation-play-state: paused;
  }
  @media (prefers-reduced-motion: reduce) {
    .steam {
      animation: none;
    }
    .level,
    .plunger {
      transition: none;
    }
  }
</style>
