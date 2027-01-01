<script lang="ts">
  /** A green turtle that swims to the left, on 0,0: its long front flippers beat like wings, then it glides. */
  const PLATES = "M-40 -8L-26 -23L-6 -22L4 -4L-14 6L-34 5ZM0 -24L24 -25L36 -8L22 4L9 -4ZM30 -23L50 -15L62 -2L42 2ZM-50 2L-44 -7L-38 6L-46 8ZM-8 9L6 1L20 8L14 13L-4 13ZM28 7L44 5L60 5L48 11L32 12Z";
</script>

<g class="mi-body">
  <!-- The flipper on the other side -->
  <g class="mi-wing" style:transform-origin="-34px 4px" style:--depth=".78"><path d="M-46 2C-46 22 -34 50 -8 72C-2 76 3 72 0 65C-8 44 -14 20 -20 2Z" fill="var(--shell3)" /></g>
  <g class="mi-rudder" style:transform-origin="62px 6px"><path d="M58 4C70 10 84 24 96 25C100 20 90 8 76 0Z" fill="var(--shell3)" /></g>
  <!-- Neck and head -->
  <path d="M-48 -8C-58 -16 -72 -20 -86 -15C-97 -11 -103 -3 -101 3C-99 8 -92 10 -84 10C-70 11 -56 12 -46 10Z" fill="var(--skin)" />
  <path d="M-86 -15C-76 -19 -64 -17 -54 -11L-60 -6L-70 -8L-78 -5L-88 -7L-95 -8C-93 -11 -90 -14 -86 -15ZM-72 -3L-62 -2L-58 4L-68 4Z" fill="var(--shell2)" opacity=".8" />
  <path d="M-101 3C-97 4 -91 4 -87 2" fill="none" stroke="var(--shell3)" stroke-width="1.3" stroke-linecap="round" />
  <circle cx="-89" cy="-4" r="2.700" fill="#10302f" /><circle cx="-89.900" cy="-4.900" r=".8" fill="#fff" />
  <!-- Belly and shell -->
  <path d="M-54 4C-34 12 40 16 80 5C66 20 14 28 -22 21C-42 17 -52 11 -54 4Z" fill="var(--skin)" />
  <path d="M-40 14C-10 22 40 20 72 11C56 21 12 28 -22 21C-30 19 -36 17 -40 14Z" fill="var(--shell2)" opacity=".5" />
  <path d="M-56 3C-50 -20 -18 -33 16 -31C48 -28 70 -10 86 5C62 13 14 18 -26 13C-44 11 -56 9 -56 3Z" fill="var(--shell2)" />
  <path d={PLATES} fill="var(--shell1)" />
  <path d="M-52 -5C-42 -23 -14 -33 16 -31C42 -29 60 -17 74 -5C54 -17 34 -23 12 -24C-14 -25 -38 -18 -52 -5Z" fill="#fff" opacity=".28" />
  <path d="M86 5C62 13 14 18 -26 13C-44 11 -56 9 -56 3C-30 9 40 11 86 5Z" fill="var(--shell3)" opacity=".7" />
  <!-- The flippers on this side -->
  <g class="mi-rudder" style:transform-origin="60px 8px" style:animation-delay="-.4s"><path d="M54 8C64 18 76 34 88 38C94 36 88 18 72 5Z" fill="var(--skin)" /><path d="M58 9C66 18 76 30 86 35C84 24 78 14 70 7Z" fill="var(--shell2)" opacity=".65" /></g>
  <g class="mi-wing" style:transform-origin="-30px 8px" style:--depth="1">
    <path d="M-44 6C-46 28 -34 62 -2 88C6 93 12 89 9 81C0 56 -8 26 -14 6C-20 0 -38 0 -44 6Z" fill="var(--skin)" />
    <path d="M-40 8C-40 28 -30 56 -4 80L0 76C-12 52 -20 26 -24 6ZM-20 12L-15 14L-8 40L-15 34ZM-10 46L-5 48L2 70L-4 64Z" fill="var(--shell2)" opacity=".75" />
  </g>
</g>

<style>
  .mi-body {
    animation: mi-body 5.2s ease-in-out infinite;
  }
  .mi-wing {
    animation: mi-wing 5.2s ease-in-out infinite;
  }
  .mi-rudder {
    animation: mi-rudder 5.2s ease-in-out infinite alternate;
  }
  /* The stroke down lifts it, then it sinks a little while the flippers come up again. */
  @keyframes mi-body {
    0%,
    100% {
      transform: translateY(5px) rotate(-1.5deg);
    }
    34% {
      transform: translateY(-6px) rotate(3deg);
    }
    62% {
      transform: translateY(-2px) rotate(1deg);
    }
  }
  /* A flipper beats towards the reader: seen from the side it shortens in the middle of its way. */
  @keyframes mi-wing {
    0%,
    100% {
      transform: rotate(-14deg) scale(var(--depth), -0.66);
    }
    30% {
      transform: rotate(-22deg) scale(var(--depth), 1);
    }
    60% {
      transform: rotate(-48deg) scale(var(--depth), 0.86);
    }
    82% {
      transform: rotate(-44deg) scale(var(--depth), 0.24);
    }
  }
  @keyframes mi-rudder {
    from {
      transform: rotate(-12deg);
    }
    to {
      transform: rotate(10deg);
    }
  }
  :global([data-resting]) :is(.mi-body, .mi-wing, .mi-rudder) {
    animation-play-state: paused;
  }
  @media (prefers-reduced-motion: reduce) {
    .mi-body,
    .mi-rudder {
      animation: none;
    }
    .mi-wing {
      animation: none;
      transform: rotate(-40deg) scale(var(--depth), 0.9);
    }
  }
</style>
