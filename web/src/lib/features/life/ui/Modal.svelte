<script lang="ts">
  import X from '@lucide/svelte/icons/x';
  import type { Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import { usePlanner } from '../../../life/planner.svelte';
  import { giveBack, isByKeys } from './give-back';

  interface Props {
    onclose: () => void;
    /** What a screen reader calls it; the visible heading, usually. */
    label: string;
    /** In pixels; a phone makes it narrower. */
    width?: number;
    class?: ClassValue;
    children: Snippet;
  }
  let { onclose, label, width = 460, class: extra, children }: Props = $props();
  const planner = usePlanner();

  /** Opens above everything and gives the focus back to whatever had it. */
  function open(dialog: HTMLDialogElement) {
    const opener = document.activeElement;
    const byKeys = isByKeys();
    dialog.showModal();
    return () => {
      dialog.close();
      giveBack(opener, byKeys);
    };
  }

  function cancel(event: Event) {
    // Whoever shows the dialog decides when it goes.
    event.preventDefault();
    event.stopPropagation();
    onclose();
  }

  /** Only a press that began on the backdrop closes: selecting text may end outside the card. */
  let pressedBackdrop = false;
</script>

<dialog
  class="veil"
  aria-modal="true"
  aria-label={label}
  {@attach open}
  oncancel={cancel}
  onpointerdown={(event) => (pressedBackdrop = event.target === event.currentTarget)}
  onclick={(event) => {
    if (pressedBackdrop && event.target === event.currentTarget) onclose();
  }}
>
  <div class={['modal', extra]} style:width="{width}px">
    {@render children()}
    <button class="x" type="button" aria-label={planner.t.common.close} onclick={onclose}><X size={17} /></button>
  </div>
</dialog>
