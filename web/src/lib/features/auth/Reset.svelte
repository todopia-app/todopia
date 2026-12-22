<script lang="ts">
  import type { AuthClient, Me } from "../../auth";
  import CodeStep from "../../widgets/CodeStep.svelte";
  import { Button } from "../../ui";
  import TextInput from "../../ui/TextInput.svelte";
  import { messageFor } from "../../commands/messages";
  import { followLink, type AuthRoute } from "./routes";

  let {
    auth,
    coding = $bindable(),
    beforeSignIn,
    onSignedIn,
    onNavigate,
  }: {
    auth: AuthClient;
    /** The code was sent: the screen asks for it. */
    coding: boolean;
    /** Resolves when no earlier sign-out is still waiting for the server; awaited before anything that creates a session. */
    beforeSignIn: (o?: { leavingPage?: boolean }) => Promise<void>;
    onSignedIn: (me: Me) => void | Promise<void>;
    onNavigate: (route: AuthRoute) => void;
  } = $props();

  let email = $state("");
  const errorId = $props.id();
  let error = $state<string>();
  let busy = $state(false);

  async function onSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    busy = true;
    error = undefined;
    const r = await auth.requestReset(email);
    if (r.ok) coding = true;
    else error = messageFor(r.error.code, r.error.retryAfter);
    busy = false;
  }
</script>

{#if coding}
  <h1>Check your email</h1>
  <CodeStep
    {email}
    newPassword
    submitLabel="Set password and sign in"
    submit={(code, password) => auth.confirmReset(email, code, password)}
    resend={() => auth.requestReset(email)}
    {beforeSignIn}
    {onSignedIn}
    onBack={() => (coding = false)}
  />
{:else}
  <div>
    <h1>Reset your password</h1>
    <p class="lead">We’ll email you a code to set a new one.</p>
  </div>
  <form onsubmit={onSubmit}>
    <TextInput
      type="email"
      placeholder="Email"
      bind:value={email}
      autofocus
      attrs={{ "aria-label": "Email", required: true, autocomplete: "email", "aria-invalid": error ? "true" : undefined, "aria-describedby": error ? errorId : undefined }}
    />
    {#if error}<p id={errorId} role="alert" class="problem">{error}</p>{/if}
    <Button type="submit" variant="primary" disabled={busy}>Send a code</Button>
  </form>
  <p class="foot">
    <a href="/app/signin" onclick={(e) => followLink(e, () => onNavigate("signin"))}>Back to sign in</a>
  </p>
{/if}

<style>
  form {
    display: grid;
    gap: 0.625rem;
  }
</style>
