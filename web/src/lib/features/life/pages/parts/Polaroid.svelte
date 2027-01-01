<script lang="ts">
  import Photo from '../../art/Photo.svelte';

  /** One of our pinboard pictures, tilted a little. */
  let { art, tilt = -4 }: { art: string; tilt?: number } = $props();
</script>

<div class="print" style:rotate="{tilt}deg"><div><Photo {art} /></div></div>

<style>
  .print {
    width: 124px;
    padding: 7px 7px 24px;
    border-radius: 4px;
    background: #fff;
    box-shadow: 0 18px 34px -18px rgba(60, 50, 80, 0.42), 0 2px 5px rgba(60, 50, 80, 0.08);
  }
  .print > div {
    aspect-ratio: 1;
    overflow: hidden;
    border-radius: 2px;
  }
  .print :global(svg) {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
</style>
