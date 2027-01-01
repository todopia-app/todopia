<script lang="ts">
  import { untrack } from 'svelte';
  import type { PlanEvent } from '../../../life/domain/types';
  import { usePlanner } from '../../../life/planner.svelte';
  import Modal from '../ui/Modal.svelte';
  import { draftOf, eventOf, fromTimeField, moveStart, toTimeField } from './event-times';

  /** A new task with a time, begun with what is known: `{ date }`, `{ s: 9 }`. One that is there opens in todopia's own editor. */
  let { event, onclose }: { event: Partial<PlanEvent>; onclose: () => void } = $props();
  const planner = usePlanner();
  const t = $derived(planner.t.eventForm);
  const common = $derived(planner.t.common);

  let draft = $state.raw(untrack(() => draftOf(event, planner.s.day)));
  const hasTitle = $derived(draft.title.trim() !== '');

  function save(submit: SubmitEvent) {
    submit.preventDefault();
    if (!hasTitle) return;
    planner.plan.addEvent(eventOf(draft));
    onclose();
  }
</script>

<Modal {onclose} width={420} label={t.newTitle}>
  <h2>{t.newTitle}</h2>
  <form onsubmit={save}>
    <div class="flds">
      <!-- svelte-ignore a11y_autofocus -->
      <input autofocus placeholder={t.what} aria-label={t.what} value={draft.title} oninput={({ currentTarget }) => (draft = { ...draft, title: currentTarget.value })} />
      <input type="date" aria-label={common.day} required value={draft.date} onchange={({ currentTarget }) => currentTarget.value && (draft = { ...draft, date: currentTarget.value })} />
      {#if !draft.allDay}
        <div class="row">
          <input
            type="time"
            aria-label={t.from}
            required
            value={toTimeField(draft.s)}
            onchange={({ currentTarget }) => (draft = moveStart(draft, fromTimeField(currentTarget.value) ?? draft.s))}
          />
          <input
            type="time"
            aria-label={t.until}
            required
            value={toTimeField(draft.e)}
            onchange={({ currentTarget }) => (draft = { ...draft, e: fromTimeField(currentTarget.value) ?? draft.e })}
          />
        </div>
      {/if}
      <label class="chk"><input type="checkbox" checked={draft.allDay} onchange={({ currentTarget }) => (draft = { ...draft, allDay: currentTarget.checked })} />{t.allDay}</label>
    </div>
    <div class="row end">
      <button class="btn" disabled={!hasTitle || planner.locked}>{common.save}</button>
    </div>
  </form>
</Modal>
