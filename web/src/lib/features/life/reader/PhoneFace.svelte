<script lang="ts">
  import ALargeSmall from '@lucide/svelte/icons/a-large-small';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import Bookmark from '@lucide/svelte/icons/bookmark';
  import Headphones from '@lucide/svelte/icons/headphones';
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
  import Sheet from './Sheet.svelte';
  import Slider from './Slider.svelte';

  // The reader on a phone: one page and nothing else. A press in its middle brings the bars, another one takes them away.
  let { reading, title, onclose }: { reading: Reading; title: string; onclose: () => void } = $props();

  type Panel = 'contents' | 'search' | 'look';
  let panel = $state<Panel | null>(null);
  let areBars = $state(false);

  export function show(what: Panel) {
    areBars = false;
    panel = what;
  }
  export function escape(): boolean {
    if (!panel && !areBars) return false;
    panel = null;
    areBars = false;
    return true;
  }
  export function press(x: number) {
    if (areBars) areBars = false;
    else if (x < 0.28) reading.previous();
    else if (x > 0.72) reading.next();
    else areBars = true;
  }

  const place = $derived(reading.place);
  const pages = $derived(reading.book?.pages ?? 1);
  const chapter = $derived(reading.doc?.toc[place?.line ?? -1]?.title ?? '');
  const isShown = $derived(areBars || reading.state.is !== 'open');
  const close = () => (panel = null);
</script>

{#if place}
  <div class={['foot', { gone: areBars }]} aria-hidden="true">
    <span>{#if reading.settings.clock}<Clock />{/if}</span>
    <span>{place.page} / {pages}</span>
    <span>{#if place.left !== null}{tn(place.left, '{n} page left', '{n} pages left')}{/if}</span>
  </div>
  {#if reading.isBookmarked && !areBars}<i class="ribbon"></i>{/if}
{/if}

<header class={{ shown: isShown }} inert={!isShown}>
  <button type="button" class="rd-icon" aria-label={t('Back to the books')} onclick={onclose}><ArrowLeft size={22} /></button>
  <p><b>{title}</b>{#if reading.book?.author}<small>{reading.book.author}</small>{/if}</p>
  <button type="button" class={['rd-icon', { on: reading.isBookmarked }]} aria-label={reading.isBookmarked ? t('Remove the bookmark') : t('Bookmark this page')} aria-pressed={reading.isBookmarked} disabled={!place || !reading.canMark} onclick={() => reading.toggleBookmark()}>
    <Bookmark size={22} fill={reading.isBookmarked ? 'currentColor' : 'none'} />
  </button>
</header>

{#if place}
  <footer class={{ shown: areBars }} inert={!areBars}>
    {#if reading.back}<button type="button" class="back" onclick={() => void reading.goBack()}><Undo2 size={15} />{t('Back to page {n}', { n: reading.back.page })}</button>{/if}
    <p><b>{chapter}</b><small>{t('{page} of {pages}', { page: place.page, pages })}</small></p>
    <Slider {reading} />
    <nav>
      <button type="button" class="rd-icon" aria-label={t('Contents')} onclick={() => show('contents')}><TableOfContents size={22} /></button>
      <button type="button" class="rd-icon" aria-label={t('Search in the book')} onclick={() => show('search')}><Search size={21} /></button>
      {#if reading.voice}
        <button
          type="button"
          class="rd-icon"
          aria-label={t('Read aloud')}
          aria-pressed={reading.voice.state !== 'off'}
          onclick={() => {
            reading.listen();
            areBars = false;
          }}><Headphones size={21} /></button
        >
      {/if}
      <button type="button" class="rd-icon" aria-label={t('Text and theme')} onclick={() => show('look')}><ALargeSmall size={25} /></button>
    </nav>
  </footer>
{/if}

{#if reading.voice && reading.voice.state !== 'off' && !areBars && !reading.chosen}<div class="voice"><Aloud {reading} voice={reading.voice} /></div>{/if}

{#if panel === 'contents'}
  <Sheet label={t('Contents')} tall onclose={close}><Contents {reading} ongo={close} /></Sheet>
{:else if panel === 'search'}
  <Sheet label={t('Search in the book')} tall onclose={close}><Find {reading} ongo={close} /></Sheet>
{:else if panel === 'look'}
  <!-- The page is seen above it: a change shows at once. -->
  <Sheet label={t('Text and theme')} clear onclose={close}><Look {reading} wide={false} /></Sheet>
{/if}

<style>
  .foot {
    position: absolute;
    right: 24px;
    bottom: calc(env(safe-area-inset-bottom, 0px) + 10px);
    left: 24px;
    z-index: 5;
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    gap: 8px;
    color: var(--mut);
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    opacity: 0.85;
    pointer-events: none;
    transition: opacity 0.2s;
  }
  .foot.gone {
    opacity: 0;
  }
  .foot span:last-child {
    text-align: end;
  }
  .ribbon {
    position: absolute;
    top: 0;
    right: 26px;
    z-index: 5;
    width: 15px;
    height: calc(env(safe-area-inset-top, 0px) + 26px);
    background: #d5533f;
    clip-path: polygon(0 0, 100% 0, 100% 100%, 50% calc(100% - 7px), 0 100%);
    pointer-events: none;
  }
  header,
  footer {
    position: absolute;
    right: 0;
    left: 0;
    z-index: 10;
    background: var(--card);
    transition:
      transform 0.26s cubic-bezier(0.2, 0.8, 0.3, 1),
      visibility 0.26s;
  }
  header {
    top: 0;
    display: flex;
    gap: 6px;
    align-items: center;
    padding: calc(env(safe-area-inset-top, 0px) + 6px) 8px 6px;
    border-bottom: 1px solid var(--line);
    visibility: hidden;
    transform: translateY(-100%);
  }
  header .rd-icon,
  nav .rd-icon {
    width: 46px;
    height: 46px;
  }
  header .on {
    color: #d5533f;
    background: none;
  }
  p {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
    margin: 0;
    text-align: center;
  }
  p > * {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  b {
    font-weight: 600;
  }
  small {
    color: var(--mut);
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
  }
  footer {
    bottom: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 14px 22px calc(env(safe-area-inset-bottom, 0px) + 8px);
    border-top: 1px solid var(--line);
    visibility: hidden;
    transform: translateY(100%);
  }
  .shown {
    visibility: visible;
    transform: none;
  }
  footer :global(.slider) {
    flex: none;
  }
  nav {
    display: flex;
    justify-content: space-between;
  }
  .back {
    display: flex;
    gap: 6px;
    align-items: center;
    align-self: center;
    min-height: 34px;
    padding: 0 14px;
    border: 0;
    border-radius: 17px;
    background: var(--soft);
    color: inherit;
    font: inherit;
  }
  .voice {
    position: absolute;
    right: 10px;
    bottom: calc(env(safe-area-inset-bottom, 0px) + 34px);
    left: 10px;
    z-index: 15;
    display: flex;
    justify-content: center;
    pointer-events: none;
  }
  .voice :global(.aloud) {
    pointer-events: auto;
  }
  @media (prefers-reduced-motion: reduce) {
    header,
    footer {
      transition: none;
    }
  }
</style>
