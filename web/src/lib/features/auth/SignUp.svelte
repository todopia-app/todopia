<script lang="ts">
  import type { AuthClient, Me } from "../../auth";
  import CodeStep from "../../widgets/CodeStep.svelte";
  import { Button } from "../../ui";
  import Field from "../../ui/Field.svelte";
  import { messageFor } from "../../commands/messages";
  import { pageTouch } from "../../stats";
  import ProviderButtons from "./ProviderButtons.svelte";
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
  let password = $state("");
  let source = $state("");
  let codeSent = $state(false);
  const errorId = $props.id();
  let error = $state<string>();
  let busy = $state(false);

  async function onSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    busy = true;
    error = undefined;
    const r = await auth.signUp(email, password);
    if (r.ok) codeSent = true;
    else error = messageFor(r.error.code, r.error.retryAfter);
    busy = false;
  }
</script>

<h1 class="text-2xl font-semibold">Create your account</h1>
{#if codeSent}
  <!-- The password stays in memory so "Send a new code" can repeat the sign-up request. -->
  <CodeStep
    {email}
    submitLabel="Create account"
    submit={(code) => auth.verifySignUp(email, code, { source, attribution: pageTouch() })}
    resend={() => auth.signUp(email, password)}
    {beforeSignIn}
    {onSignedIn}
    onBack={() => (codeSent = false)}
  />
{:else}
  <Field label="How did you hear about todopia? (optional)" bind:value={source} maxlength={200} autocomplete="off" />
  <form class="flex flex-col gap-4" onsubmit={onSubmit}>
    <Field label="Email" type="email" bind:value={email} focus required autocomplete="email" aria-invalid={error ? "true" : undefined} aria-describedby={error ? errorId : undefined} />
    <Field label="Password (10 to 128 characters)" type="password" bind:value={password} required minlength={10} autocomplete="new-password" aria-invalid={error ? "true" : undefined} aria-describedby={error ? errorId : undefined} />
    {#if error}<p id={errorId} role="alert" class="text-sm text-[color:var(--pop-red-ink)]">{error}</p>{/if}
    <Button type="submit" variant="primary" disabled={busy}>Send a code</Button>
    <p class="text-sm">
      Already have an account?
      <a href="/app/signin" class="underline" onclick={(e) => followLink(e, () => onNavigate("signin"))}>Sign in</a>
    </p>
  </form>
  <ProviderButtons {auth} {beforeSignIn} {source} />
{/if}
