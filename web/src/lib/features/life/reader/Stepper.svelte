<script lang="ts">
  import Minus from '@lucide/svelte/icons/minus';
  import Plus from '@lucide/svelte/icons/plus';
  import type { Reading } from './reading.svelte';
  import type { Stepped } from './settings';

  /** A number with its − and +, in one line of the settings. */
  let { reading, key, label, shown }: { reading: Reading; key: Stepped; label: string; shown: string } = $props();
</script>

<div class="step" role="group" aria-label={label}>
  <span>{label}</span>
  <button type="button" class="rd-icon" aria-label="{label} −" disabled={!reading.canStep(key, -1)} onclick={() => reading.step(key, -1)}><Minus size={16} /></button>
  <output>{shown}</output>
  <button type="button" class="rd-icon" aria-label="{label} +" disabled={!reading.canStep(key, 1)} onclick={() => reading.step(key, 1)}><Plus size={16} /></button>
</div>

<style>
  .step {
    display: flex;
    gap: 2px;
    align-items: center;
    min-height: 42px;
  }
  span {
    flex: 1;
    min-width: 0;
  }
  output {
    min-width: 3.2em;
    color: var(--mut);
    font-variant-numeric: tabular-nums;
    text-align: center;
  }
</style>
