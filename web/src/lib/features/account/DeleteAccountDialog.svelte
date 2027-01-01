<script lang="ts">
  import { onMount } from "svelte";
  import { t } from "../../core/i18n";
  import type { Commands } from "../../commands";
  import { messageFor } from "../../commands/messages";
  import { Dialog } from "../../ui";
  import CodeStep from "../../widgets/CodeStep.svelte";
  import { settle, toResult } from "./settings";

  // The delete-account confirmation (spec M1c §5.4). Opening it mails the code
  // (`account.sendDeleteCode`); a send that fails is shown here, "Send a new code" repeats it.
  // Success ends in the sign-in screen (the account controller tears the session down), so the
  // dialog has nothing to do afterwards.
  let { email, commands, onclose }: { email: string; commands: Commands; onclose: () => void } = $props();

  // Only the send made on open reports here; a failed "Send a new code" shows in `CodeStep`.
  let sendError = $state<string>();
  // True while the delete (or a resend) is in flight: `Esc` / × must not drop its outcome, and
  // reopening would mail another code.
  let busy = $state(false);

  const send = () => settle(commands.run("account.sendDeleteCode"));

  onMount(() => {
    void send().then((o) => {
      sendError = o.ok || o.error === "cancelled" ? undefined : messageFor(o.error, o.retryAfter);
    });
  });
</script>

<Dialog title={t("Delete account")} onclose={() => !busy && onclose()}>
  <div class="content">
    {#if sendError}<p role="alert" class="error">{sendError}</p>{/if}
    <CodeStep
      {email}
      intro={t("This permanently deletes your account and all its tasks on every device. We sent a code to {email}.", { email })}
      danger
      bind:busy
      submitLabel={t("Delete forever")}
      submit={async (code) => toResult(await settle(commands.run("account.confirmDelete", { code })))}
      resend={async () => toResult(await send())}
      onSignedIn={() => {}}
    />
  </div>
</Dialog>

<style>
  .content {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .error {
    margin: 0;
    color: var(--pop-red-ink);
    font-size: var(--text-13);
  }
</style>
