<script lang="ts">
  import type { AuthClient, Me } from "../../auth";
  import CodeStep from "../../widgets/CodeStep.svelte";
  import { Button } from "../../ui";
  import Field from "../../ui/Field.svelte";
  import { messageFor } from "../../commands/messages";
  import { followLink, type AuthRoute } from "./routes";

  let {
    auth,
    beforeSignIn,
    onSignedIn,
    onNavigate,
  }: {
    auth: AuthClient;
    /** Resolves when no earlier sign-out is still waiting for the server; awaited before anything that creates a session. */
    beforeSignIn: (o?: { leavingPage?: boolean }) => Promise<void>;
    onSignedIn: (me: Me) => void | Promise<void>;
    onNavigate: (route: AuthRoute) => void;
  } = $props();

  let email = $state("");
  let codeSent = $state(false);
  const errorId = $props.id();
  let error = $state<string>();
  let busy = $state(false);

  async function onSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    busy = true;
    error = undefined;
    const r = await auth.requestReset(email);
    if (r.ok) codeSent = true;
    else error = messageFor(r.error.code, r.error.retryAfter);
    busy = false;
  }
</script>

<h1 class="text-2xl font-semibold">Reset your password</h1>
{#if codeSent}
  <CodeStep
    {email}
    newPassword
    submitLabel="Set password and sign in"
    submit={(code, password) => auth.confirmReset(email, code, password)}
    resend={() => auth.requestReset(email)}
    {beforeSignIn}
    {onSignedIn}
    onBack={() => (codeSent = false)}
  />
{:else}
  <form class="flex flex-col gap-4" onsubmit={onSubmit}>
    <Field label="Email" type="email" bind:value={email} focus required autocomplete="email" aria-invalid={error ? "true" : undefined} aria-describedby={error ? errorId : undefined} />
    {#if error}<p id={errorId} role="alert" class="text-sm text-[color:var(--pop-red-ink)]">{error}</p>{/if}
    <Button type="submit" variant="primary" disabled={busy}>Send a code</Button>
    <p class="text-sm">
      <a href="/app/signin" class="underline" onclick={(e) => followLink(e, () => onNavigate("signin"))}>Back to sign in</a>
    </p>
  </form>
{/if}
