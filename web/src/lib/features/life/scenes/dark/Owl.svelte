<!-- An owl on 0,0. It sleeps by day; in the dark its eyes are open, and it looks around. -->
<path d="M-15 -8Q-17 -34 0 -36Q17 -34 15 -8Q12 6 0 7Q-12 6 -15 -8Z" fill="#6d5c4c" />
<path d="M-9 -10Q-9 -22 0 -22Q9 -22 9 -10Q8 3 0 4Q-8 3 -9 -10Z" fill="#a08a70" />
<path d="M-5 -14q2.5 3 5 0q2.5 3 5 0M-5 -7q2.5 3 5 0q2.5 3 5 0M-3 0q1.5 2 3 0q1.5 2 3 0" stroke="#6d5c4c" stroke-width="1.4" fill="none" stroke-linecap="round" />
<path d="M-15 -12Q-21 0 -12 8Q-9 -4 -11 -16ZM15 -12Q21 0 12 8Q9 -4 11 -16Z" fill="#4d4036" />
<g class="head-turn">
  <path d="M-15 -30L-14 -46L-6 -41H6L14 -46L15 -30Q12 -20 0 -20Q-12 -20 -15 -30Z" fill="#7b6856" />
  <circle cx="-6.5" cy="-31" r="7" fill="#c9b596" />
  <circle cx="6.5" cy="-31" r="7" fill="#c9b596" />
  <path d="M-10.5 -31q4 3.5 8 0M2.5 -31q4 3.5 8 0" stroke="#4d4036" stroke-width="1.5" fill="none" stroke-linecap="round" />
  <g class="awake">
    <g class="blink">
      <circle cx="-6.5" cy="-31" r="5" fill="#ffc751" />
      <circle cx="6.5" cy="-31" r="5" fill="#ffc751" />
      <circle cx="-6.5" cy="-31" r="2.6" fill="#15110e" />
      <circle cx="6.5" cy="-31" r="2.6" fill="#15110e" />
    </g>
  </g>
  <path d="M0 -29L2.4 -25L0 -21.5L-2.4 -25Z" fill="#e2a04a" />
</g>
<path d="M-7 6v4M-4 7v4M4 7v4M7 6v4" stroke="#e2a04a" stroke-width="2" stroke-linecap="round" />

<style>
  .awake {
    opacity: calc((var(--n) - 0.3) * 4);
  }
  .blink {
    transform-origin: 0 -31px;
    animation: blink 6.5s linear infinite;
  }
  .head-turn {
    animation: look 14s ease-in-out infinite;
  }
  :global([data-resting]) :is(.blink, .head-turn) {
    animation-play-state: paused;
  }
  @keyframes blink {
    0%,
    93%,
    97%,
    100% {
      transform: none;
    }
    95% {
      transform: scaleY(0.08);
    }
  }
  @keyframes look {
    0%,
    38% {
      transform: none;
    }
    44%,
    62% {
      transform: translateX(-3px) rotate(-7deg);
    }
    70%,
    84% {
      transform: translateX(3px) rotate(6deg);
    }
    92%,
    100% {
      transform: none;
    }
  }
</style>
