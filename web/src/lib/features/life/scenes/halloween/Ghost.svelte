<script lang="ts">
  /** Somebody who does not know that they have died. It comes out from behind the manor, looks at you, and is gone; a while
      later it stands far off among the graves. Most of the time there is nobody. */
  let { night }: { night: number } = $props();
  const id = $props.id();
</script>

<g transform="translate(1082 330)" opacity={0.5 + Math.min(1, night * 1.2) * 0.42}>
  <defs>
    <linearGradient id="{id}-shroud" gradientUnits="userSpaceOnUse" y1="-104" x2="-10" y2="22">
      <stop stop-color="#eef3ee" stop-opacity=".95" />
      <stop offset=".34" stop-color="#cfd8dc" stop-opacity=".8" />
      <stop offset=".7" stop-color="#a7b0cc" stop-opacity=".4" />
      <stop offset="1" stop-color="#9aa2c8" stop-opacity="0" />
    </linearGradient>
    <linearGradient id="{id}-fold" gradientUnits="userSpaceOnUse" y1="-76" y2="14">
      <stop stop-color="#39345c" stop-opacity=".62" />
      <stop offset="1" stop-color="#39345c" stop-opacity="0" />
    </linearGradient>
    <radialGradient id="{id}-cold">
      <stop stop-color="#cfe6e6" stop-opacity=".34" />
      <stop offset="1" stop-color="#b9cfe6" stop-opacity="0" />
    </radialGradient>
  </defs>
  <g class="gh-way">
    <ellipse cy="-52" rx="62" ry="78" fill="url(#{id}-cold)" />
    <g class="gh-drift">
      <!-- What is left of the shroud trails behind -->
      <path class="gh-rag" d="M-13 -46Q-26 -22 -30 -2Q-36 14 -50 20Q-38 4 -38 -10Q-34 -34 -20 -58Z" fill="url(#{id}-shroud)" />
      <path class="gh-rag late" d="M12 -48Q20 -24 17 -4Q15 12 22 24Q8 14 7 -4Q4 -26 4 -46Z" fill="url(#{id}-shroud)" />
      <path d="M-1 -106Q11 -107 14 -94Q16 -82 12 -74Q22 -68 23 -52Q24 -34 17 -18Q14 -4 18 8Q8 2 6 -8Q3 8 -5 20Q-4 6 -8 -4Q-14 10 -26 16Q-20 2 -21 -14Q-24 -34 -19 -54Q-17 -68 -11 -74Q-15 -84 -13 -94Q-10 -105 -1 -106Z" fill="url(#{id}-shroud)" />
      <path d="M-8 -70Q-14 -46 -12 -18Q-6 -40 -4 -68ZM7 -70Q14 -48 11 -14Q5 -36 3 -68ZM-1 -62Q-3 -34 0 -6Q3 -34 1 -62Z" fill="url(#{id}-fold)" />
      <!-- The hollows and the jaw that has come loose -->
      <path d="M-10 -92Q-6 -97 -2 -91Q-2 -84 -6 -83Q-10 -85 -10 -92ZM3 -91Q7 -97 11 -92Q11 -85 7 -83Q3 -84 3 -91Z" fill="#0d0a1c" />
      <path d="M-4 -78Q0 -81 4.500 -78Q6 -66 1 -60Q-5 -65 -4 -78Z" fill="#0d0a1c" opacity=".92" />
      <path d="M-.6 -84.500L-1.400 -81.500M1.400 -84.500L2 -81.500" stroke="#0d0a1c" stroke-width="1" stroke-linecap="round" opacity=".6" />
      <path d="M-11 -82Q-8 -76 -6.500 -68M12 -82Q9.500 -76 8 -68" fill="none" stroke="#39345c" stroke-width="1.600" stroke-linecap="round" opacity=".45" />
    </g>
  </g>
</g>

<style>
  .gh-way {
    animation: gh-way 97s linear -7s infinite;
  }
  .gh-drift {
    animation: gh-drift 6.7s ease-in-out infinite alternate;
  }
  .gh-rag {
    transform-origin: -14px -50px;
    animation: gh-rag 4.3s ease-in-out infinite alternate;
  }
  .late {
    transform-origin: 8px -48px;
    animation-duration: 5.9s;
    animation-direction: alternate-reverse;
  }
  :global([data-resting]) :is(.gh-way, .gh-drift, .gh-rag) {
    animation-play-state: paused;
  }
  /* Out from behind the wall, slower and slower, it stops to look; then the graves, smaller, only for a moment. */
  @keyframes gh-way {
    0%,
    12% {
      transform: translate(-104px, 4px);
      opacity: 0;
    }
    14% {
      opacity: 0.4;
    }
    19% {
      transform: translate(-22px, -4px);
      opacity: 0.86;
    }
    22% {
      transform: translate(0, -8px);
      opacity: 1;
    }
    27% {
      transform: translate(10px, -10px);
      opacity: 1;
    }
    32% {
      transform: translate(34px, -16px);
      opacity: 0;
    }
    32.1%,
    62% {
      transform: translate(-792px, 44px) scale(0.62);
      opacity: 0;
    }
    66%,
    70% {
      opacity: 0.6;
    }
    76%,
    100% {
      transform: translate(-762px, 40px) scale(0.62);
      opacity: 0;
    }
  }
  @keyframes gh-drift {
    from {
      transform: translateY(3px) rotate(-1.2deg);
    }
    to {
      transform: translateY(-4px) rotate(1.4deg);
    }
  }
  @keyframes gh-rag {
    from {
      transform: rotate(-5deg) scaleY(0.94);
    }
    to {
      transform: rotate(6deg) scaleY(1.05);
    }
  }
</style>
