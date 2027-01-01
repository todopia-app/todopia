<script lang="ts">
  import { HEART } from './puffs';

  /** A bunny asleep on its side, about 110 wide, lying on 0,0. It breathes; hearts come up when it dreams. */
  const tint = (color: string) => `color-mix(in srgb, ${color}, #5a3f9c calc(var(--n) * 34%))`;
</script>

<ellipse cx="4" cy="2" rx="60" ry="8" fill="#b45aa8" opacity=".16" />
<circle cx="52" cy="-13" r="10" fill={tint('#ffffff')} />
<g class="asleep">
  <path d="M-32 1C-34 -30 -6 -46 20 -42C46 -38 58 -16 50 1Z" fill={tint('#fff8fc')} />
  <path d="M10 1C10 -16 26 -24 40 -16C52 -9 52 1 50 1Z" fill={tint('#fbe3f1')} />
</g>
<path d="M20 2q-1 -8 9 -8t12 8Z" fill={tint('#ffffff')} />
<path d="M-24 -26C-10 -48 14 -58 26 -52C32 -46 12 -28 -12 -20Z" fill={tint('#fff8fc')} /><path d="M-14 -28C-2 -42 12 -49 21 -48C20 -42 4 -31 -10 -25Z" fill={tint('#ffb9de')} />
<ellipse cx="-34" cy="-15" rx="24" ry="19" fill={tint('#ffffff')} />
<path class="ear" d="M-30 -30C-20 -54 -2 -68 10 -64C16 -56 -2 -36 -20 -26Z" fill={tint('#ffffff')} />
<path class="ear" d="M-24 -33C-16 -48 -4 -58 5 -58C6 -52 -8 -38 -19 -30Z" fill={tint('#ffb9de')} />
<path d="M-46 -15q5 5 10 0M-28 -16q5 5 10 0M-46 -13l-2 3M-41 -12v3M-19 -13l2 3M-24 -12v3" fill="none" stroke={tint('#5e3a5a')} stroke-width="2" stroke-linecap="round" />
<path d="M-35 -9h6l-3 3.200Z" fill="#f77fb9" /><path d="M-32 -6q-3 4 -6 1M-32 -6q3 4 6 1" fill="none" stroke={tint('#5e3a5a')} stroke-width="1.500" stroke-linecap="round" />
<ellipse cx="-50" cy="-7" rx="5" ry="3.200" fill="#ff8fc4" opacity=".6" /><ellipse cx="-14" cy="-8" rx="5" ry="3.200" fill="#ff8fc4" opacity=".6" />
<path d="M-50 3q0 -7 9 -7t10 7Z" fill={tint('#ffffff')} />
<g fill="#ff8fd0">
  <g transform="translate(-52 -40) scale(.38)"><path class="dream" d={HEART} /></g>
  <g transform="translate(-62 -58) scale(.52)"><path class="dream later" d={HEART} /></g>
</g>

<style>
  .asleep {
    transform-origin: 10px 0;
    animation: breathe 3.6s ease-in-out infinite alternate;
  }
  .ear {
    transform-origin: -26px -28px;
    animation: twitch 7s ease-in-out infinite;
  }
  .dream {
    opacity: 0;
    animation: dream 5.4s ease-out infinite;
  }
  .later {
    animation-delay: 1.1s;
  }
  :global([data-resting]) :is(.asleep, .ear, .dream) {
    animation-play-state: paused;
  }
  @keyframes breathe {
    from {
      transform: none;
    }
    to {
      transform: scale(1.02, 1.07);
    }
  }
  @keyframes twitch {
    0%,
    82%,
    100% {
      transform: none;
    }
    86%,
    94% {
      transform: rotate(-7deg);
    }
    90% {
      transform: rotate(3deg);
    }
  }
  @keyframes dream {
    0% {
      opacity: 0;
      transform: translateY(26px) scale(0.4);
    }
    35% {
      opacity: 0.9;
    }
    100% {
      opacity: 0;
      transform: translateY(-46px) scale(1.1);
    }
  }
</style>
