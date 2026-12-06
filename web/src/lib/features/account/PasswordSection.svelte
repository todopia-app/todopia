<script lang="ts">
  import type { ProviderName } from "../../auth";
  import { providerName, type Commands } from "../../commands";
  import { messageFor } from "../../commands/messages";
  import { Button } from "../../ui";
  import Field from "../../ui/Field.svelte";
  import { joinNames, settle } from "./settings";

  // The Password section of the settings screen (spec M1c §5.2): the change form, or, for an
  // account without a password, the note that explains how to add one.
  let {
    commands,
    hasPassword,
    linked,
  }: { commands: Commands; hasPassword: boolean; linked: readonly ProviderName[] } = $props();

  const errorId = $props.id();
  let current = $state("");
  let password = $state("");
  let error = $state<string>();
  let busy = $state(false);

  async function onSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    busy = true;
    error = undefined;
    const o = await settle(commands.run("account.changePassword", { current, password }));
    if (o.ok) {
      current = password = "";
    } else if (o.error !== "cancelled") {
      error = messageFor(o.error, o.retryAfter);
    }
    busy = false;
  }
</script>

{#if hasPassword}
  <form class="form" onsubmit={onSubmit}>
    <Field
      label="Current password"
      type="password"
      bind:value={current}
      required
      autocomplete="current-password"
      aria-invalid={error ? "true" : undefined}
      aria-describedby={error ? errorId : undefined}
    />
    <Field
      label="New password"
      type="password"
      bind:value={password}
      required
      minlength={10}
      autocomplete="new-password"
      aria-invalid={error ? "true" : undefined}
      aria-describedby={error ? errorId : undefined}
    />
    {#if error}<p id={errorId} role="alert" class="error">{error}</p>{/if}
    <div>
      <Button type="submit" variant="primary" disabled={busy}>Change password</Button>
    </div>
  </form>
{:else}
  <p class="note">
    You sign in with {joinNames(linked.map(providerName))}. To add a password, sign out and use “Forgot password” on
    the sign-in screen.
  </p>
{/if}

<style>
  .form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    max-width: 28rem;
  }
  .note {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-15);
  }
  .error {
    margin: 0;
    color: var(--pop-red-ink);
    font-size: var(--text-15);
  }
</style>
