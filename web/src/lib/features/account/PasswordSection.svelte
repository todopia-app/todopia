<script lang="ts">
  import { t } from "../../core/i18n";
  import { site } from "../../core/site";
  import type { ProviderName } from "../../auth";
  import { providerName, type Commands } from "../../commands";
  import { messageFor } from "../../commands/messages";
  import Field from "../../ui/Field.svelte";
  import { joinNames, settle } from "./settings";

  // The Password section of the settings screen (spec M1c §5.2): the change form, or, for an
  // account without a password, the note that explains how to add one.
  let {
    commands,
    hasPassword,
    linked,
    codeOnly = site.codeOnly,
  }: { commands: Commands; hasPassword: boolean; linked: readonly ProviderName[]; codeOnly?: boolean } = $props();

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
    <div class="fields">
      <Field
        label={t("Current password")}
        type="password"
        bind:value={current}
        required
        autocomplete="current-password"
        aria-invalid={error ? "true" : undefined}
        aria-describedby={error ? errorId : undefined}
      />
      <Field
        label={t("New password")}
        type="password"
        bind:value={password}
        required
        minlength={10}
        autocomplete="new-password"
        aria-invalid={error ? "true" : undefined}
        aria-describedby={error ? errorId : undefined}
      />
    </div>
    {#if error}<p id={errorId} role="alert" class="error">{error}</p>{/if}
    <div class="foot">
      <button type="submit" class="submit" disabled={busy}>{t("Change password")}</button>
    </div>
  </form>
{:else}
  <p class="note">
    {#if linked.length > 0}
      {t("You sign in with {providers}. To add a password, sign out and use “Forgot password” on the sign-in screen.", { providers: joinNames(linked.map(providerName)) })}
    {:else if codeOnly}
      {t("We’ll email you a code. No password needed.")}
    {:else}
      <!-- Made by a code on Chill Planner (ADR 0111): here a password is a way in. -->
      {t("To add a password, sign out and use “Forgot password” on the sign-in screen.")}
    {/if}
  </p>
{/if}

<style>
  .form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-3) 0;
  }
  .fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-3);
  }
  .fields :global(.field) {
    --input: var(--background);
  }
  .fields :global(.label) {
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }
  .fields :global(.input) {
    border-color: color-mix(in oklch, var(--border) 82%, transparent);
  }
  .foot {
    display: flex;
    justify-content: flex-end;
  }
  .submit {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 2rem;
    padding: 0 0.875rem;
    border: 0;
    border-radius: var(--radius-control);
    background: var(--background);
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-13);
    font-weight: 500;
    cursor: var(--cursor-hand);
    box-shadow:
      inset 0 0 0 1px color-mix(in oklch, var(--border) 82%, transparent),
      var(--shadow-xs);
  }
  .submit:disabled {
    opacity: 0.45;
    cursor: default;
  }
  @media (hover: hover) and (pointer: fine) {
    .submit:not(:disabled):hover {
      background: var(--accent);
      color: var(--accent-foreground);
      box-shadow:
        inset 0 0 0 1px color-mix(in oklch, var(--border) 95%, transparent),
        var(--shadow-sm);
    }
  }
  .note {
    margin: 0;
    padding: var(--space-3) 0;
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
  .error {
    margin: 0;
    color: var(--pop-red-ink);
    font-size: var(--text-13);
  }
  @media (max-width: 36rem) {
    .fields {
      grid-template-columns: 1fr;
    }
  }
</style>
