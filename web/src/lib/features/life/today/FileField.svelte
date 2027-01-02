<script lang="ts">
  import BookUp from '@lucide/svelte/icons/book-up';
  import X from '@lucide/svelte/icons/x';
  import { t } from '../../../core/i18n';
  import type { BookFile } from '../../../life/domain/types';
  import { usePlanner } from '../../../life/planner.svelte';
  import { BOOK_FILES, problemOf, takeFile } from './book-file';
  import type { NewFile } from './take-file';

  /** The file of a book, to be read here. `ontaken`: one was chosen and read. */
  let { file = $bindable(), ontaken }: { file: BookFile | undefined; ontaken: (taken: NewFile) => void } = $props();
  const planner = usePlanner();

  let input: HTMLInputElement;
  let busy = $state(false);
  let problem = $state('');

  async function take() {
    const [chosen] = input.files ?? [];
    input.value = '';
    if (!chosen) return;
    busy = true;
    problem = '';
    try {
      const taken = await takeFile(planner, chosen);
      file = taken.file;
      ontaken(taken);
    } catch (error) {
      problem = problemOf(error);
    } finally {
      busy = false;
    }
  }
</script>

<div class="file">
  <button type="button" class="chip lg" disabled={busy || planner.locked} onclick={() => input.click()}><BookUp size={15} />{busy ? t('Reading the file…') : file ? t('Another file') : t('Add the book’s file')}</button>
  {#if file}<button type="button" class="chip lg" aria-label={t('Remove the file {name}', { name: file.name })} onclick={() => (file = undefined)}><span>{file.name || file.type.toUpperCase()}</span><X size={15} /></button>{/if}
  <input type="file" accept={BOOK_FILES} hidden bind:this={input} onchange={take} />
  {#if problem}<p role="alert">{problem}</p>{:else if !file}<p>{t('EPUB, FB2, PDF or TXT, to read it here.')}</p>{/if}
</div>

<style>
  .file {
    display: flex;
    flex-wrap: wrap;
    gap: 7px;
    align-items: center;
  }
  .file .chip {
    max-width: 100%;
    background: var(--row);
  }
  .file span {
    max-width: 180px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  p {
    flex-basis: 100%;
    margin: 0;
    color: var(--mut);
    font-size: 12.5px;
  }
  p[role='alert'] {
    color: var(--destructive);
  }
</style>
