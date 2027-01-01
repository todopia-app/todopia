<script lang="ts">
  import type { Move } from '../../../../life/domain/types';
  import { usePlanner } from '../../../../life/planner.svelte';
  import Modal from '../../ui/Modal.svelte';
  import AccountForm from './AccountForm.svelte';
  import TransferForm from './TransferForm.svelte';

  /** A new account or a transfer in a window of its own: the page's plus, the commands, and a transfer that is changed. */
  let { form, transfer, onclose, ondone }: { form: 'account' | 'transfer'; transfer?: Extract<Move, { kind: 'transfer' }>; onclose: () => void; ondone?: () => void } = $props();

  const planner = usePlanner();
  const t = $derived(planner.t.accounts);
  const title = $derived(transfer ? planner.t.common.edit : form === 'account' ? t.newTitle : t.transferTitle);
  function finish() {
    // Closing takes this form and what it was given with it.
    const then = ondone;
    onclose();
    then?.();
  }
</script>

<Modal width={400} label={title} {onclose}>
  <h2>{title}</h2>
  {#if form === 'account'}<AccountForm ondone={finish} />{:else}<TransferForm {transfer} ondone={finish} />{/if}
</Modal>
