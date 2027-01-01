<svelte:options runes />

<script lang="ts">
  import { t } from "../core/i18n";
  // The mark of a note (notes spec §5.2), in the place of a task's checkbox wherever a task row shows one
  // outside the calendar. A labelled image, not a control: a note is never done. Drawn in the checkbox's own
  // geometry (owner 2026-11-21, after TickTick's: was Feather `file-text`, then Lucide `sticky-note`): the
  // 18 px box, its 1.5 px stroke and 6 px corners (`--radius-card` / 4), with two lines of text and its
  // bottom-right corner folded, so a note reads as a box of the same size that cannot be ticked. In
  // `--muted-foreground`, the checkbox's resting border. 22 px on a coarse pointer, as the checkbox.
</script>

<span class="note-mark" role="img" aria-label={t("Note")}
  ><svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"
    ><path d="M11.5 17.25H6A5.25 5.25 0 0 1 .75 12V6A5.25 5.25 0 0 1 6 .75h6A5.25 5.25 0 0 1 17.25 6v5.5zV13a1.5 1.5 0 0 1 1.5-1.5h4.25M5 6h8M5 9.5h4.5" /></svg
  ></span>

<style>
  .note-mark svg {
    width: 100%;
  }
  .note-mark {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 1.125rem;
    height: 1.125rem;
    color: var(--muted-foreground);
  }
  @media (pointer: coarse) {
    .note-mark {
      width: 1.375rem;
      height: 1.375rem;
    }
  }
</style>
