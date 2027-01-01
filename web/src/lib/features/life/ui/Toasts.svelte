<script lang="ts">
  import { usePlanner, type ToastMessage } from '../../../life/planner.svelte';
  import Icon from './Icon.svelte';
  import { nextUp, queue } from './toast-queue';

  const planner = usePlanner();

  const STAYS = 3300;
  /** Time to reach for the button. */
  const STAYS_WITH_ACTION = 6300;
  const LEAVES = 400;

  let waiting = $state.raw<ToastMessage[]>([]);
  const shown = $derived(waiting[0]);
  let isLeaving = $state(false);
  let box: HTMLElement;

  const showNext = () => (waiting = nextUp(waiting));
  function act({ action }: ToastMessage) {
    showNext();
    action?.run();
  }

  $effect(() => planner.on('toast', (message) => (waiting = queue(waiting, message))));

  $effect(() => {
    if (!shown) return;
    isLeaving = false;
    liftAboveDialogs();
    const stays = shown.action ? STAYS_WITH_ACTION : STAYS;
    const leaving = setTimeout(() => (isLeaving = true), stays);
    const gone = setTimeout(showNext, stays + LEAVES);
    return () => {
      clearTimeout(leaving);
      clearTimeout(gone);
    };
  });

  /** An open dialog covers the page; the newest popover covers the dialog. */
  function liftAboveDialogs() {
    if (!box.showPopover) return;
    if (box.matches(':popover-open')) box.hidePopover();
    box.showPopover();
  }
</script>

<div class="toasts" role="status" popover="manual" bind:this={box}>
  {#key shown}
    {#if shown}
      <div class={['toast', { out: isLeaving }]}>
        <Icon name={shown.icon} size={19} />
        <div>
          <b>{shown.title}</b>
          {#if shown.text}<span>{shown.text}</span>{/if}
        </div>
        {#if shown.action}<button onclick={() => act(shown)}>{shown.action.label}</button>{/if}
      </div>
    {/if}
  {/key}
</div>
