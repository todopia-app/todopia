<script lang="ts">
  import type { AuthClient, Me } from "../../auth";
  import { Button } from "../../ui";
  import Field from "../../ui/Field.svelte";
  import { messageFor } from "../../commands/messages";
  import ProviderButtons from "./ProviderButtons.svelte";
  import { followLink, type AuthRoute } from "./routes";

  let {
    auth,
    notice,
    beforeSignIn,
    onSignedIn,
    onNavigate,
  }: {
    auth: AuthClient;
    /** A message to show above the form (the OAuth `?error=`). */
    notice?: string;
    /** Resolves when no earlier sign-out is still waiting for the server; awaited before anything that creates a session. */
    beforeSignIn: (o?: { leavingPage?: boolean }) => Promise<void>;
    onSignedIn: (me: Me) => void | Promise<void>;
    onNavigate: (route: AuthRoute) => void;
  } = $props();

  let email = $state("");
  let password = $state("");
  const errorId = $props.id();
  let error = $state<string>();
  let busy = $state(false);

  async function onSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    busy = true;
    error = undefined;
    await beforeSignIn();
    const r = await auth.signIn(email, password);
    if (r.ok) await onSignedIn(r.value);
    else error = messageFor(r.error.code, r.error.retryAfter);
    busy = false;
  }
</script>

<h1 class="text-2xl font-semibold">Sign in</h1>
{#if notice}<p role="alert" class="text-sm text-[color:var(--pop-red-ink)]" data-testid="notice">{notice}</p>{/if}
<ProviderButtons {auth} {beforeSignIn} />
<form class="flex flex-col gap-4" onsubmit={onSubmit}>
  <Field label="Email" type="email" bind:value={email} focus required autocomplete="email" aria-invalid={error ? "true" : undefined} aria-describedby={error ? errorId : undefined} />
  <Field label="Password" type="password" bind:value={password} required autocomplete="current-password" aria-invalid={error ? "true" : undefined} aria-describedby={error ? errorId : undefined} />
  {#if error}<p id={errorId} role="alert" class="text-sm text-[color:var(--pop-red-ink)]">{error}</p>{/if}
  <Button type="submit" variant="primary" disabled={busy}>Sign in</Button>
  <div class="flex items-center justify-between text-sm">
    <a href="/app/reset" class="underline" onclick={(e) => followLink(e, () => onNavigate("reset"))}>Forgot password?</a>
    <a href="/app/signup" class="underline" onclick={(e) => followLink(e, () => onNavigate("signup"))}>Create an account</a>
  </div>
</form>
