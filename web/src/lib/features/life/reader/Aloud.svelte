<script lang="ts">
  import Pause from '@lucide/svelte/icons/pause';
  import Play from '@lucide/svelte/icons/play';
  import SkipBack from '@lucide/svelte/icons/skip-back';
  import SkipForward from '@lucide/svelte/icons/skip-forward';
  import X from '@lucide/svelte/icons/x';
  import { t } from '../../../core/i18n';
  import type { Reading } from './reading.svelte';
  import type { Voice } from './voice.svelte';

  /** The book is being read aloud: stop, go a sentence back or on, the pace and the voice. */
  let { reading, voice }: { reading: Reading; voice: Voice } = $props();
  const isOn = $derived(voice.state === 'on');
  const PACES = [0.8, 1, 1.2, 1.5, 1.8];
  const pace = $derived(reading.settings.rate);
  const nextPace = () => reading.set('rate', PACES.find((one) => one > pace + 0.01) ?? PACES[0]!);
</script>

<div class="aloud" role="group" aria-label={t('Reading aloud')}>
  <button type="button" class="pace" aria-label={t('Pace')} onclick={nextPace}>{pace}×</button>
  <button type="button" class="rd-icon" aria-label={t('The sentence before')} onclick={() => voice.skip(-1)}><SkipBack size={18} /></button>
  <button type="button" class="rd-icon play" aria-label={isOn ? t('Pause') : t('Continue')} onclick={() => reading.listen()}>{#if isOn}<Pause size={20} />{:else}<Play size={20} />{/if}</button>
  <button type="button" class="rd-icon" aria-label={t('The next sentence')} onclick={() => voice.skip(1)}><SkipForward size={18} /></button>
  {#if voice.voices.length > 1}
    <select aria-label={t('Voice')} value={reading.settings.voice || voice.voices[0]!.voiceURI} onchange={(event) => reading.set('voice', event.currentTarget.value)}>
      {#each voice.voices as one (one.voiceURI)}<option value={one.voiceURI}>{one.name}</option>{/each}
    </select>
  {/if}
  <button type="button" class="rd-icon" aria-label={t('Stop reading aloud')} onclick={() => voice.off()}><X size={18} /></button>
</div>

<style>
  .aloud {
    display: flex;
    gap: 2px;
    align-items: center;
    max-width: calc(100vw - 20px);
    padding: 5px 7px;
    border-radius: 26px;
    background: var(--card);
    box-shadow:
      0 0 0 1px var(--line),
      0 10px 34px rgb(0 0 0 / 20%);
  }
  .pace {
    min-width: 46px;
    height: 38px;
    border: 0;
    border-radius: 19px;
    background: none;
    color: inherit;
    font: 550 14px/1 inherit;
    font-variant-numeric: tabular-nums;
    cursor: var(--cursor-hand);
  }
  .aloud .play {
    background: var(--ink);
    color: var(--paper);
  }
  select {
    width: 108px;
    min-width: 0;
    height: 38px;
    padding: 0 6px;
    border: 0;
    border-radius: 12px;
    background: none;
    color: var(--mut);
    font: inherit;
    text-overflow: ellipsis;
    cursor: var(--cursor-hand);
  }
</style>
