<script lang="ts">
  import { usePlanner } from '../../../life/planner.svelte';
  import { noteLine } from './note-line';

  const planner = usePlanner();
  const { plan } = planner;
  const t = $derived(planner.t.notesPeek);
  const SHOWN = 3;
  const notes = $derived(plan.notes.slice(0, SHOWN));
  /** Lines of an empty page. */
  const blankLines = $derived(notes.length ? 0 : SHOWN);
</script>

<section class="card pinn">
  <div class="ch">
    <h2>{t.title}</h2>
    {#if notes.length}<a href="/app/notes">{t.all}</a>{:else}<button class="more" disabled={planner.locked} onclick={() => plan.newNote()}>{t.write}</button>{/if}
  </div>
  {#each notes as note (note.id)}
    <button class="pn" onclick={() => plan.openNote(note.id)}><b>{note.title || planner.t.common.untitled}</b><span>{noteLine(note.text, planner.f.comma)}</span></button>
  {/each}
  {#each { length: blankLines }, i (i)}<div class="pn blank"></div>{/each}
</section>
