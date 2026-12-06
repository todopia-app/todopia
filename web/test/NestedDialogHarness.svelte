<script lang="ts">
  import Dialog from "../src/lib/ui/Dialog.svelte";

  // A dialog opened inside another's body (Settings → Plan's confirms inside the settings dialog).
  let { onclose }: { onclose: () => void } = $props();
</script>

<Dialog title="Outer" {onclose}>
  <button type="button">Outer button</button>
  <Dialog title="Inner" {onclose}>
    <button type="button">A</button>
    <button type="button">B</button>
  </Dialog>
</Dialog>
