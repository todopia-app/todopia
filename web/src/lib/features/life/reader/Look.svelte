<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Sun from '@lucide/svelte/icons/sun';
  import SunDim from '@lucide/svelte/icons/sun-dim';
  import { t } from '../../../core/i18n';
  import type { Reading } from './reading.svelte';
  import { defaults, familyOf, FONT_IDS, FONTS, PAPERS, STEPS, THEMES, TURNS, type ReaderTheme, type Turn } from './settings';
  import Stepper from './Stepper.svelte';

  /** How the page looks: what one changes often, and behind More what one sets once. `wide`: two pages can lie side by side here. */
  let { reading, wide }: { reading: Reading; wide: boolean } = $props();

  const s = $derived(reading.settings);
  let isMore = $state(false);

  const THEME_NAMES: Record<ReaderTheme, string> = { auto: t('As in the app'), light: t('Light'), sepia: t('Sepia'), dark: t('Dark'), black: t('Black'), own: t('Your own colours') };
  const TURN_NAMES: Record<Turn, string> = { curl: t('Like paper'), slide: t('Slide'), none: t('At once') };
  const percent = (value: number) => `${Math.round(value * 100)}%`;
  /** What the button below sets back: the page's shape, not its light. */
  const LAID = ['font', 'size', 'weight', 'line', 'gap', 'indent', 'margin', 'justify', 'hyphens', 'double', 'clock', 'awake', 'zoom', 'trim'] as const;
  const [darkest, brightest] = STEPS.brightness;
  const paperOf = (theme: ReaderTheme) => (theme === 'own' ? { paper: s.paper, ink: s.ink } : theme === 'auto' ? null : PAPERS[theme]);

  function reset() {
    const base = defaults({ phone: !wide, still: s.turn === 'none' });
    for (const key of LAID) reading.set(key, base[key] as never);
  }
</script>

{#snippet toggle(key: 'justify' | 'hyphens' | 'double' | 'clock' | 'awake' | 'trim', label: string)}
  <label class="toggle">
    <span>{label}</span>
    <input type="checkbox" role="switch" checked={s[key]} onchange={(event) => reading.set(key, event.currentTarget.checked)} />
  </label>
{/snippet}

<div class="look">
  <label class="brightness-line">
    <SunDim size={19} />
    <input type="range" aria-label={t('Brightness')} min={darkest} max={brightest} step="0.01" value={s.brightness} style:--p={percent((s.brightness - darkest) / (brightest - darkest))} oninput={(event) => reading.set('brightness', event.currentTarget.valueAsNumber)} />
    <Sun size={21} />
  </label>

  <div class="themes" role="group" aria-label={t('Theme')}>
    {#each THEMES as theme (theme)}
      {@const colours = paperOf(theme)}
      <button type="button" class="theme" data-theme={theme} aria-pressed={s.theme === theme} aria-label={THEME_NAMES[theme]} title={THEME_NAMES[theme]} style:--p={colours?.paper} style:--i={colours?.ink} onclick={() => reading.set('theme', theme)}>Aa</button>
    {/each}
  </div>
  {#if s.theme === 'own'}
    <div class="colours">
      <label><input type="color" value={s.paper} oninput={(event) => reading.set('paper', event.currentTarget.value)} />{t('Paper')}</label>
      <label><input type="color" value={s.ink} oninput={(event) => reading.set('ink', event.currentTarget.value)} />{t('Text')}</label>
    </div>
  {/if}

  {#if reading.isPdf}
    <Stepper {reading} key="zoom" label={t('Zoom')} shown={percent(s.zoom)} />
    {@render toggle('trim', t('Cut off empty margins'))}
  {:else}
    <div class="size" role="group" aria-label={t('Text size')}>
      <button type="button" aria-label={t('Smaller text')} disabled={!reading.canStep('size', -1)} onclick={() => reading.step('size', -1)}>A</button>
      <output>{s.size}</output>
      <button type="button" class="big" aria-label={t('Larger text')} disabled={!reading.canStep('size', 1)} onclick={() => reading.step('size', 1)}>A</button>
    </div>
    <div class="fonts" role="group" aria-label={t('Font')}>
      {#each FONT_IDS as font (font)}
        <button type="button" aria-pressed={s.font === font} style:font-family={familyOf(font)} onclick={() => reading.set('font', font)}>{FONTS[font].name}</button>
      {/each}
    </div>
  {/if}

  <div class="turn">
    <span>{t('Page turning')}</span>
    <div class="seg" role="group" aria-label={t('Page turning')}>
      {#each TURNS as turn (turn)}<button type="button" aria-pressed={s.turn === turn} onclick={() => reading.set('turn', turn)}>{TURN_NAMES[turn]}</button>{/each}
    </div>
  </div>

  <button type="button" class="more" aria-expanded={isMore} onclick={() => (isMore = !isMore)}>{t('More settings')}<ChevronDown size={16} /></button>
  {#if isMore}
    <div class="rest">
      {#if !reading.isPdf}
        <Stepper {reading} key="line" label={t('Line spacing')} shown={s.line.toFixed(1)} />
        <Stepper {reading} key="gap" label={t('Space between paragraphs')} shown={String(s.gap)} />
        <Stepper {reading} key="indent" label={t('First line indent')} shown={String(s.indent)} />
        <Stepper {reading} key="weight" label={t('Text weight')} shown={String(s.weight)} />
      {/if}
      <Stepper {reading} key="margin" label={t('Side margins')} shown={String(s.margin)} />
      {#if !reading.isPdf}
        {@render toggle('justify', t('Justified text'))}
        {@render toggle('hyphens', t('Hyphenation'))}
      {/if}
      {#if wide}{@render toggle('double', t('Two pages side by side'))}{/if}
      {@render toggle('clock', t('Show the time'))}
      {@render toggle('awake', t('Keep the screen on'))}
      <button type="button" class="reset" onclick={reset}>{t('Reset these settings')}</button>
    </div>
  {/if}
</div>

<style>
  .look {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .brightness-line {
    display: flex;
    gap: 12px;
    align-items: center;
    color: var(--mut);
  }
  input[type='range'] {
    flex: 1;
    min-width: 0;
    height: 28px;
    margin: 0;
    appearance: none;
    background: none;
    cursor: var(--cursor-hand);
  }
  input[type='range']::-webkit-slider-runnable-track {
    height: 6px;
    border-radius: 3px;
    background: linear-gradient(90deg, var(--ink) var(--p), var(--line) var(--p));
  }
  input[type='range']::-moz-range-track {
    height: 6px;
    border-radius: 3px;
    background: linear-gradient(90deg, var(--ink) var(--p), var(--line) var(--p));
  }
  input[type='range']::-webkit-slider-thumb {
    width: 22px;
    height: 22px;
    margin-top: -8px;
    appearance: none;
    border: 0;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 5px rgb(0 0 0 / 30%);
  }
  input[type='range']::-moz-range-thumb {
    width: 22px;
    height: 22px;
    border: 0;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 5px rgb(0 0 0 / 30%);
  }
  .themes {
    display: flex;
    justify-content: space-between;
  }
  .theme {
    width: 42px;
    height: 42px;
    padding: 0;
    border: 1px solid color-mix(in srgb, var(--ink) 22%, transparent);
    border-radius: 50%;
    background: var(--p);
    color: var(--i);
    font: 500 14px/1 var(--book-font);
    cursor: var(--cursor-hand);
  }
  .theme[data-theme='auto'] {
    background: linear-gradient(115deg, #fff 50%, #1f2023 50%);
    color: #8a8a8e;
  }
  .theme[aria-pressed='true'] {
    border-color: transparent;
    box-shadow:
      0 0 0 2px var(--card),
      0 0 0 4px var(--ink);
  }
  .colours {
    display: flex;
    gap: 22px;
    color: var(--mut);
  }
  .colours label {
    display: flex;
    gap: 9px;
    align-items: center;
    cursor: var(--cursor-hand);
  }
  .colours input {
    width: 32px;
    height: 32px;
    padding: 0;
    overflow: hidden;
    border: 1px solid var(--line);
    border-radius: 50%;
    background: none;
    cursor: var(--cursor-hand);
  }
  .colours input::-webkit-color-swatch-wrapper {
    padding: 0;
  }
  .colours input::-webkit-color-swatch {
    border: 0;
  }
  .size {
    display: flex;
    align-items: center;
    height: 44px;
    border-radius: 14px;
    background: var(--soft);
  }
  .size button {
    flex: 1;
    height: 100%;
    border: 0;
    border-radius: inherit;
    background: none;
    color: inherit;
    font: 500 15px/1 var(--book-font);
    cursor: var(--cursor-hand);
  }
  .size .big {
    font-size: 24px;
  }
  .size button:disabled {
    opacity: 0.35;
  }
  .size output {
    width: 3em;
    color: var(--mut);
    font-variant-numeric: tabular-nums;
    text-align: center;
  }
  .fonts {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
  }
  .fonts button {
    min-height: 42px;
    padding: 4px;
    border: 0;
    border-radius: 12px;
    background: none;
    color: inherit;
    font-size: 15px;
    line-height: 1.1;
    cursor: var(--cursor-hand);
  }
  .fonts button[aria-pressed='true'] {
    background: var(--soft);
    box-shadow: inset 0 0 0 1.5px var(--ink);
  }
  @media (hover: hover) {
    .fonts button:hover {
      background: var(--soft);
    }
  }
  .turn {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .turn > span {
    color: var(--mut);
    font-size: 13px;
  }
  .seg {
    display: flex;
    gap: 3px;
    padding: 3px;
    border-radius: 13px;
    background: var(--soft);
  }
  .seg button {
    flex: 1;
    min-height: 34px;
    padding: 2px 6px;
    border: 0;
    border-radius: 10px;
    background: none;
    color: inherit;
    font: inherit;
    line-height: 1.15;
    cursor: var(--cursor-hand);
  }
  .seg button[aria-pressed='true'] {
    background: var(--card);
    box-shadow: 0 1px 4px rgb(0 0 0 / 16%);
  }
  .more,
  .reset {
    display: flex;
    gap: 6px;
    align-items: center;
    align-self: center;
    min-height: 32px;
    padding: 0 10px;
    border: 0;
    border-radius: 16px;
    background: none;
    color: var(--mut);
    font: inherit;
    cursor: var(--cursor-hand);
  }
  .more :global(svg) {
    transition: transform 0.2s;
  }
  .more[aria-expanded='true'] :global(svg) {
    transform: rotate(180deg);
  }
  .rest {
    display: flex;
    flex-direction: column;
  }
  .toggle {
    display: flex;
    gap: 12px;
    align-items: center;
    min-height: 42px;
    cursor: var(--cursor-hand);
  }
  .toggle span {
    flex: 1;
  }
  .toggle input {
    position: relative;
    flex: none;
    width: 42px;
    height: 26px;
    margin: 0;
    appearance: none;
    border-radius: 13px;
    background: color-mix(in srgb, var(--ink) 20%, transparent);
    cursor: var(--cursor-hand);
    transition: background 0.18s;
  }
  .toggle input::after {
    content: '';
    position: absolute;
    top: 3px;
    left: 3px;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 3px rgb(0 0 0 / 25%);
    transition: transform 0.18s;
  }
  .toggle input:checked {
    background: color-mix(in srgb, var(--ink) 78%, transparent);
  }
  .toggle input:checked::after {
    background: var(--card);
    transform: translateX(16px);
  }
  .reset {
    margin-top: 8px;
  }
</style>
