<script lang="ts">
  /** Lightning in a scene's own line, in the moment in which `Falling` lights the sky. Drawn inside its picture. */
  let { d, thunder, colour = '#fff3c9', ink }: { d: string; thunder: number; colour?: string; /** An outline, where the scene is drawn with one. */ ink?: string } = $props();
</script>

{#if thunder > 0.5}<path class="bolt" {d} fill={colour} stroke={ink} stroke-width="1.4" stroke-linejoin="round" />{/if}

<style>
  .bolt {
    opacity: 0;
    animation: strike 13s linear infinite;
  }
  @keyframes strike {
    0%,
    61.4%,
    67%,
    100% {
      opacity: 0;
    }
    62%,
    65% {
      opacity: 0.95;
    }
    63.5% {
      opacity: 0.3;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .bolt {
      animation: none;
    }
  }
</style>
