<!-- Stands in for the piece of Money that `app` hands the tour. -->
<script lang="ts">
  let { sum, theme }: { sum: string; theme: string } = $props();
</script>

<p data-theme-given={theme}>{sum}</p>
