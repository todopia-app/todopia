<script lang="ts">
  interface Props {
    x: number;
    y: number;
    /** How wide its round is; seconds for one round; where on it the fish begins. */
    round: number;
    seconds: number;
    from: number;
    size: number;
    patches: string;
    body?: string;
  }
  /** A koi that swims in a slow circle under the water, seen flat from the bridge. */
  let { x, y, round, seconds, from, size, patches, body = "#fff8f0" }: Props = $props();
</script>

<g transform="translate({x} {y}) scale(1 .42)">
  <g class="swim" style:animation-duration="{seconds}s" style:animation-delay="{-from * seconds}s">
    <g transform="translate(0 {-round}) scale({size} {size * 1.7})">
      <path d="M8 6Q2 16 -6 15Q-2 9 0 5ZM8 -6Q2 -16 -6 -15Q-2 -9 0 -5Z" fill={body} opacity=".75" />
      <g class="tail">
        <path d="M-15 0Q-26 -3 -36 -11Q-33 -3 -29 0Q-33 3 -36 11Q-26 3 -15 0Z" fill={body} opacity=".85" />
      </g>
      <path d="M26 0C24 -8 10 -9 0 -7C-9 -5 -15 -2 -20 0C-15 2 -9 5 0 7C10 9 24 8 26 0Z" fill={body} />
      <path d="M22 -3C18 -8 10 -8 7 -6C5 -2 8 3 13 3C18 3 22 1 22 -3ZM0 -7C-6 -6 -9 -4 -9 -1C-6 3 0 4 3 1C5 -2 3 -6 0 -7ZM-13 -2Q-17 0 -12 2Q-10 0 -13 -2Z" fill={patches} />
    </g>
  </g>
</g>

<style>
  .swim {
    animation: swim 40s linear infinite;
  }
  .tail {
    transform-origin: -14px 0;
    animation: wag 0.9s ease-in-out infinite alternate;
  }
  :global([data-resting]) :is(.swim, .tail) {
    animation-play-state: paused;
  }
  @keyframes swim {
    to {
      transform: rotate(360deg);
    }
  }
  @keyframes wag {
    from {
      transform: rotate(-13deg);
    }
    to {
      transform: rotate(13deg);
    }
  }
</style>
