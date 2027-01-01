<script lang="ts">
  import { onDestroy } from "svelte";
  import { t } from "../lib/core/i18n";
  import type { AskOptions, ConfirmOptions } from "../lib/commands";
  import { Button, Dialog } from "../lib/ui";

  // The `confirm` and `ask` ports of the commands (spec M1c §2.2; M5b A20): one modal `Dialog`.
  // `confirm`: "Cancel" then the confirm button, true on the latter and false on "Cancel", `Esc` or
  // ×. `ask`: the choices as buttons in order (the first focused, a `danger` one in the danger
  // style) then "Cancel", the chosen `value`, undefined on "Cancel", `Esc` or ×. A second question
  // while one is open answers the first so (only one question at a time), and so does unmounting
  // (the session ended under it), so no command waits forever.
  let open = $state.raw<{ o: AskOptions; isConfirm: boolean; resolve: (v: string | undefined) => void }>();

  onDestroy(() => open?.resolve(undefined));

  function show(o: AskOptions, isConfirm: boolean): Promise<string | undefined> {
    open?.resolve(undefined);
    return new Promise((resolve) => (open = { o, isConfirm, resolve }));
  }

  export function confirm(o: ConfirmOptions): Promise<boolean> {
    return show({ title: o.title, body: o.body, choices: [{ value: "", label: o.confirmLabel, danger: o.danger }] }, true).then((v) => v !== undefined);
  }

  export function ask(o: AskOptions): Promise<string | undefined> {
    return show(o, false);
  }

  function answer(v: string | undefined) {
    const q = open;
    open = undefined;
    q?.resolve(v);
  }
</script>

{#snippet cancel()}<Button onclick={() => answer(undefined)}>{t("Cancel")}</Button>{/snippet}

<!-- Keyed by the question: a second one remounts the dialog, so its opening focus runs again. -->
{#key open}
  {#if open}
    {@const { o, isConfirm } = open}
    <Dialog title={o.title} onclose={() => answer(undefined)}>
      <p class="body">{o.body}</p>
      <div class="actions" class:ask={!isConfirm}>
        {#if isConfirm}{@render cancel()}{/if}
        {#each o.choices as c (c.value)}
          <Button variant={c.danger ? "danger" : isConfirm ? "primary" : "secondary"} onclick={() => answer(c.value)}>{c.label}</Button>
        {/each}
        {#if !isConfirm}{@render cancel()}{/if}
      </div>
    </Dialog>
  {/if}
{/key}

<style>
  .body {
    margin: 0 0 var(--space-4);
    font-size: var(--text-13);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }
  /* Three answers and Cancel: one per row, full width, so long labels fit a phone. */
  .ask {
    flex-direction: column;
    align-items: stretch;
  }
</style>
