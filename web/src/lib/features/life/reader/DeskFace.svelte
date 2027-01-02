<script lang="ts">
  import ALargeSmall from '@lucide/svelte/icons/a-large-small';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import Bookmark from '@lucide/svelte/icons/bookmark';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Headphones from '@lucide/svelte/icons/headphones';
  import Maximize from '@lucide/svelte/icons/maximize';
  import Minimize from '@lucide/svelte/icons/minimize';
  import Search from '@lucide/svelte/icons/search';
  import TableOfContents from '@lucide/svelte/icons/table-of-contents';
  import Undo2 from '@lucide/svelte/icons/undo-2';
  import { t, tn } from '../../../core/i18n';
  import Aloud from './Aloud.svelte';
  import Clock from './Clock.svelte';
  import Contents from './Contents.svelte';
  import Find from './Find.svelte';
  import Look from './Look.svelte';
  import type { Reading } from './reading.svelte';
  import Slider from './Slider.svelte';

  // The reader on a computer: the pages alone, and what is done with them comes with the pointer and goes with it.
  interface Props {
    reading: Reading;
    title: string;
    onclose: () => void;
    isWhole: boolean;
    onwhole: () => void;
  }
  let { reading, title, onclose, isWhole, onwhole }: Props = $props();

  type Panel = 'contents' | 'search' | 'look';
  let panel = $state<Panel | null>(null);
  /** The bars are seen: at first, while the pointer moves near them, and as long as something of them is open. */
  let isNear = $state(true);
  let leaving: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    if (reading.state.is === 'open') rest(2600);
    return () => clearTimeout(leaving);
  });
  function rest(ms: number) {
    clearTimeout(leaving);
    leaving = setTimeout(() => (isNear = false), ms);
  }
  const NEAR = 84;
  function near({ clientY, pointerType }: PointerEvent) {
    if (pointerType === 'touch') return;
    if (clientY < NEAR || clientY > innerHeight - NEAR) {
      clearTimeout(leaving);
      isNear = true;
    } else if (isNear) rest(700);
  }

  export function show(what: Panel) {
    panel = panel === what ? null : what;
  }
  export function escape(): boolean {
    if (!panel) return false;
    panel = null;
    return true;
  }
  /** The outer edges turn; the middle is for reading and selecting. */
  export function press(x: number) {
    if (panel) panel = null;
    else if (x < 0.12) reading.previous();
    else if (x > 0.88) reading.next();
    else if (matchMedia('(pointer: coarse)').matches) isNear = !isNear;
  }

  const place = $derived(reading.place);
  const pages = $derived(reading.book?.pages ?? 1);
  const chapter = $derived(reading.doc?.toc[place?.line ?? -1]?.title ?? '');
  const isShown = $derived(isNear || panel !== null || reading.state.is !== 'open');
</script>

<svelte:window onpointermove={near} />

<header class={{ shown: isShown }}>
  <button type="button" class="rd-icon" aria-label={t('Back to the books')} title={t('Back to the books')} onclick={onclose}><ArrowLeft size={19} /></button>
  <button type="button" class="rd-icon" aria-label={t('Contents')} title={t('Contents')} aria-expanded={panel === 'contents'} onclick={() => show('contents')}><TableOfContents size={19} /></button>
  <p>{title}</p>
  {#if reading.voice}<button type="button" class="rd-icon" aria-label={t('Read aloud')} title={t('Read aloud')} aria-pressed={reading.voice.state !== 'off'} onclick={() => reading.listen()}><Headphones size={19} /></button>{/if}
  <button type="button" class="rd-icon" aria-label={t('Search in the book')} title={t('Search in the book')} aria-expanded={panel === 'search'} onclick={() => show('search')}><Search size={18} /></button>
  <button type="button" class="rd-icon" aria-label={t('Text and theme')} title={t('Text and theme')} aria-expanded={panel === 'look'} onclick={() => show('look')}><ALargeSmall size={22} /></button>
  <button type="button" class="rd-icon" aria-label={isWhole ? t('Leave full screen') : t('Full screen')} title={isWhole ? t('Leave full screen') : t('Full screen')} onclick={onwhole}>{#if isWhole}<Minimize size={18} />{:else}<Maximize size={18} />{/if}</button>
  <button type="button" class={['rd-icon', 'ribbon', { on: reading.isBookmarked }]} aria-label={reading.isBookmarked ? t('Remove the bookmark') : t('Bookmark this page')} title={reading.isBookmarked ? t('Remove the bookmark') : t('Bookmark this page')} aria-pressed={reading.isBookmarked} disabled={!place || !reading.canMark} onclick={() => reading.toggleBookmark()}>
    <Bookmark size={19} fill={reading.isBookmarked ? 'currentColor' : 'none'} />
  </button>
</header>

{#if place}
  {#if !place.isFirst}<button type="button" class="side before" aria-label={t('The page before')} tabindex="-1" onclick={() => reading.previous()}><ChevronLeft size={26} /></button>{/if}
  <button type="button" class="side after" aria-label={t('The next page')} tabindex="-1" onclick={() => reading.next()}><ChevronRight size={26} /></button>

  <footer class={{ shown: isShown }}>
    <span class="chapter">{chapter}</span>
    <div class="middle">
      <div class="numbers">
        {#if reading.back}<button type="button" class="back" onclick={() => void reading.goBack()}><Undo2 size={14} />{t('Back to page {n}', { n: reading.back.page })}</button>{/if}
        <span>{t('{page} of {pages}', { page: place.page, pages })}</span>
      </div>
      <div class="line"><Slider {reading} /></div>
    </div>
    <span class="left">{#if place.left !== null}{place.left ? tn(place.left, '{n} page left in the chapter', '{n} pages left in the chapter') : t('The last page of the chapter')}{/if}{#if reading.settings.clock}<Clock />{/if}</span>
  </footer>
{/if}

{#if reading.voice && reading.voice.state !== 'off'}<div class="voice"><Aloud {reading} voice={reading.voice} /></div>{/if}

{#if panel}
  <div class={['panel', panel]} role="group" aria-label={panel === 'contents' ? t('Contents') : panel === 'search' ? t('Search in the book') : t('Text and theme')}>
    {#if panel === 'contents'}<Contents {reading} ongo={() => (panel = null)} />
    {:else if panel === 'search'}<Find {reading} ongo={() => {}} />
    {:else}<Look {reading} wide />{/if}
  </div>
{/if}

<style>
  header,
  footer {
    position: absolute;
    right: 0;
    left: 0;
    z-index: 10;
    display: flex;
    align-items: center;
  }
  header {
    top: 0;
    gap: 2px;
    height: 54px;
    padding: 0 12px;
  }
  header > :global(.rd-icon),
  header .rd-icon {
    opacity: 0;
    transition: opacity 0.25s;
  }
  header.shown .rd-icon,
  header:focus-within .rd-icon,
  header .ribbon.on {
    opacity: 1;
  }
  header.shown .rd-icon:disabled {
    opacity: 0.35;
  }
  .ribbon.on {
    color: #d5533f;
    background: none !important;
  }
  header p {
    flex: 1;
    min-width: 0;
    /* As wide on the left as on the right: the title stands over the fold. */
    margin: 0 12px 0 126px;
    overflow: hidden;
    color: var(--mut);
    font-size: 13px;
    text-align: center;
    text-overflow: ellipsis;
    white-space: nowrap;
    pointer-events: none;
  }
  footer {
    bottom: 0;
    gap: 24px;
    height: 48px;
    padding: 0 28px;
    color: var(--mut);
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
  }
  .chapter,
  .left {
    display: flex;
    flex: 1;
    gap: 14px;
    min-width: 0;
    overflow: hidden;
    opacity: 0;
    text-overflow: ellipsis;
    white-space: nowrap;
    transition: opacity 0.25s;
  }
  .chapter {
    display: block;
  }
  .left {
    justify-content: flex-end;
  }
  footer.shown :is(.chapter, .left) {
    opacity: 1;
  }
  .middle {
    position: relative;
    flex: 0 1 46%;
    height: 100%;
    text-align: center;
  }
  .numbers {
    position: absolute;
    inset: 0;
    display: flex;
    gap: 14px;
    align-items: center;
    justify-content: center;
    transition: transform 0.25s;
  }
  .line {
    position: absolute;
    inset: 16px 0 auto;
    display: flex;
    opacity: 0;
    transition: opacity 0.25s;
  }
  footer.shown .numbers,
  footer:focus-within .numbers {
    transform: translateY(-15px);
  }
  footer.shown .line,
  footer:focus-within .line {
    opacity: 1;
    pointer-events: auto;
  }
  .back {
    display: flex;
    gap: 5px;
    align-items: center;
    padding: 4px 10px;
    border: 0;
    border-radius: 12px;
    background: var(--soft);
    color: var(--ink);
    font: inherit;
    cursor: var(--cursor-hand);
    pointer-events: auto;
  }
  .side {
    position: absolute;
    top: 54px;
    bottom: 48px;
    z-index: 5;
    display: grid;
    place-items: center;
    width: min(64px, 6vw);
    padding: 0;
    border: 0;
    background: none;
    color: var(--mut);
    cursor: var(--cursor-hand);
  }
  .side :global(svg) {
    opacity: 0;
    transition: opacity 0.2s;
  }
  .side:hover :global(svg) {
    opacity: 1;
  }
  .before {
    left: 0;
  }
  .after {
    right: 0;
  }
  .voice {
    position: absolute;
    right: 0;
    bottom: 54px;
    left: 0;
    z-index: 15;
    display: flex;
    justify-content: center;
    pointer-events: none;
  }
  .voice :global(.aloud) {
    pointer-events: auto;
  }
  .panel {
    position: absolute;
    top: 58px;
    z-index: 20;
    display: flex;
    flex-direction: column;
    width: 344px;
    max-height: calc(100dvh - 74px);
    padding: 18px;
    border-radius: 20px;
    background: var(--card);
    box-shadow:
      0 0 0 1px var(--line),
      0 18px 60px rgb(0 0 0 / 22%);
    animation: panel 0.16s ease-out;
  }
  .panel.look {
    right: 60px;
    overflow-y: auto;
  }
  .panel.search {
    right: 60px;
    height: min(620px, calc(100dvh - 74px));
  }
  .panel.contents {
    left: 14px;
    width: 372px;
    height: calc(100dvh - 74px);
  }
  @keyframes panel {
    from {
      opacity: 0;
      transform: translateY(-5px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .panel {
      animation: none;
    }
  }
</style>
