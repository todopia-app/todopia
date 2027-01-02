<script lang="ts">
  import ImageUp from '@lucide/svelte/icons/image-up';
  import Link2 from '@lucide/svelte/icons/link-2';
  import X from '@lucide/svelte/icons/x';
  import { t } from '../../../core/i18n';
  import type { Book } from '../../../life/domain/types';
  import { PictureError } from '../../../life/photos';
  import { usePlanner } from '../../../life/planner.svelte';
  import { isEnter } from '../ui/keys';
  import { pictureIn } from './pictures';

  /** The cover of a book: a picture from this computer, one behind a link, one that is pasted, or a drawn one. */
  let { look = $bindable() }: { look: Pick<Book, 'c' | 'art' | 'cover'> } = $props();
  const planner = usePlanner();
  const words = $derived(planner.t.books);

  const PICTURES = ['waves', 'sun', 'hill', 'dot', 'arch'] as const;
  const COLOURS = ['#2f689c', '#dfa836', '#a53058', '#1f7370', '#c8402b', '#4d7a49', '#1e2530', '#9a86c6', '#e9e0ca'];
  const REASONS = {
    'not-a-picture': t('This file is not a picture.'),
    'not-reached': t('There is no picture behind this link.'),
    offline: t('No connection: try the link again later, or choose a file.')
  };

  let file: HTMLInputElement;
  let byLink = $state(false);
  let address = $state('');
  let busy = $state(false);
  let problem = $state('');

  async function take(picture: Promise<{ id: string }>) {
    busy = true;
    problem = '';
    try {
      look.cover = (await picture).id;
      byLink = false;
      address = '';
    } catch (error) {
      if (!(error instanceof PictureError)) throw error;
      problem = REASONS[error.reason];
    } finally {
      busy = false;
    }
  }
  function choose() {
    const [picture] = file.files ?? [];
    file.value = '';
    if (picture) void take(planner.photos.add(picture));
  }
  function follow() {
    const link = address.trim();
    if (link) void take(planner.photos.addFrom(/^https?:\/\//i.test(link) ? link : `https://${link}`));
  }
  function paste(event: ClipboardEvent) {
    const picture = pictureIn(event.clipboardData);
    if (!picture) return;
    event.preventDefault();
    void take(planner.photos.add(picture));
  }
</script>

<svelte:window onpaste={paste} />

<div class="own" role="group" aria-label={words.cover}>
  <div class="ways">
    <button type="button" class="chip lg" disabled={busy || planner.locked} onclick={() => file.click()}><ImageUp size={15} />{t('Choose a file')}</button>
    <button type="button" class={['chip lg', { on: byLink }]} aria-expanded={byLink} disabled={busy || planner.locked} onclick={() => (byLink = !byLink)}><Link2 size={15} />{t('By link')}</button>
    {#if look.cover}<button type="button" class="chip lg" onclick={() => (look.cover = undefined)}><X size={15} />{t('Remove the picture')}</button>{/if}
    <input type="file" accept="image/*" hidden bind:this={file} onchange={choose} />
  </div>
  {#if byLink}
    <div class="link-in">
      <input
        {@attach (field) => field.focus()}
        type="url"
        inputmode="url"
        placeholder="https://"
        aria-label={t('Link to a picture')}
        bind:value={address}
        onkeydown={(event) => {
          if (!isEnter(event)) return;
          event.preventDefault();
          follow();
        }}
      />
      <button type="button" class="btn" disabled={busy || !address.trim()} onclick={follow}>{t('Get it')}</button>
    </div>
  {/if}
  {#if busy}<p role="status">{t('Fetching the picture…')}</p>{:else if problem}<p role="alert">{problem}</p>{/if}
  {#if !look.cover}
    <div class="drawn">
      {#each PICTURES as art (art)}
        <button type="button" class={['chip', { on: look.art === art }]} aria-pressed={look.art === art} onclick={() => (look.art = art)}>{words.pictures[art]}</button>
      {/each}
    </div>
    <div class="picks sw" role="group" aria-label={planner.t.common.colour}>
      {#each COLOURS as color, i (color)}
        <button type="button" class={{ on: look.c === color }} aria-label={words.colours[i]} aria-pressed={look.c === color} style:background={color} onclick={() => (look.c = color)}></button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .own,
  .ways,
  .drawn {
    display: flex;
    flex-wrap: wrap;
    gap: 7px;
  }
  .own :global(.chip:not(.on)) {
    background: var(--row);
  }
  .own {
    flex-direction: column;
    gap: 11px;
    /* Another matter than the book's file above it. */
    margin-top: 8px;
  }
  .link-in {
    display: flex;
    gap: 8px;
  }
  .link-in input {
    flex: 1;
    min-width: 0;
  }
  p {
    margin: 0;
    font-size: 12.5px;
    color: var(--mut);
  }
  p[role='alert'] {
    color: var(--destructive);
  }
</style>
