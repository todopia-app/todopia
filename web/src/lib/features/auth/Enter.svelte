<script lang="ts">
  // Sign in and sign up: one screen with two sets of words, so what was typed stays when the visitor switches.
  import { t } from "../../core/i18n";
  import type { AuthClient, Me, SignInWays } from "../../auth";
  import { messageFor } from "../../commands/messages";
  import { pageTouch } from "../../stats";
  import { Button } from "../../ui";
  import TextInput from "../../ui/TextInput.svelte";
  import CodeStep from "../../widgets/CodeStep.svelte";
  import { AUTH_PATHS, followLink, type AuthRoute } from "./routes";
  import Ways from "./Ways.svelte";

  let {
    auth,
    up,
    ways,
    notice,
    coding = $bindable(),
    chosen = $bindable(),
    beforeSignIn,
    onSignedIn,
    onNavigate,
  }: {
    auth: AuthClient;
    /** Sign up; otherwise sign in. */
    up: boolean;
    ways: SignInWays;
    /** A message to show above the form (the OAuth `?error=`). */
    notice?: string;
    /** The sign-up's code was sent: the screen asks for it. */
    coding: boolean;
    /** The email's fields are open in place of the buttons. */
    chosen: boolean;
    /** Resolves when no earlier sign-out is still waiting for the server; awaited before anything that creates a session. */
    beforeSignIn: (o?: { leavingPage?: boolean }) => Promise<void>;
    onSignedIn: (me: Me) => void | Promise<void>;
    onNavigate: (route: AuthRoute) => void;
  } = $props();

  // Without a provider the email is the only way in: its fields show at once.
  const byEmail = $derived(chosen || ways.names.length === 0);
  let email = $state("");
  // In memory only; it stays there through the code step, whose "Send a new code" repeats the sign-up request.
  let password = $state("");
  const errorId = $props.id();
  /** What went wrong, and on which of the two screens. */
  let failed = $state<{ up: boolean; message: string }>();
  const error = $derived(failed?.up === up ? failed.message : undefined);
  let busy = $state(false);

  async function onSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    busy = true;
    failed = undefined;
    const signingUp = up;
    if (!signingUp) await beforeSignIn();
    const r = signingUp ? await auth.signUp(email, password) : await auth.signIn(email, password);
    if (!r.ok) failed = { up: signingUp, message: messageFor(r.error.code, r.error.retryAfter) };
    else if (r.value) await onSignedIn(r.value);
    else if (up) coding = true; // else: gone to sign in meanwhile
    busy = false;
  }

  const invalid = $derived({ "aria-invalid": error ? "true" : undefined, "aria-describedby": error ? errorId : undefined } as const);
</script>

{#if up && coding}
  <h1>{t("Check your email")}</h1>
  <CodeStep
    {email}
    submitLabel={t("Confirm")}
    submit={(code) => auth.verifySignUp(email, code, { attribution: pageTouch() })}
    resend={() => auth.signUp(email, password)}
    {beforeSignIn}
    {onSignedIn}
    onBack={() => (coding = false)}
  />
{:else}
  <div>
    <h1>{up ? t("Plan your life on a calendar") : t("Welcome back")}</h1>
    <p class="lead">{up ? t("Drag your to-dos into your week. See what fits and what can wait.") : t("Your week is where you left it.")}</p>
  </div>
  {#if notice}<p role="alert" class="problem" data-testid="notice">{notice}</p>{/if}
  <div>
    {#if byEmail}
      <form class="step" onsubmit={onSubmit}>
        <TextInput type="email" placeholder={t("Email")} bind:value={email} autofocus attrs={{ "aria-label": t("Email"), required: true, autocomplete: "email", ...invalid }} />
        <TextInput
          type="password"
          placeholder={up ? t("Password, 10 characters or more") : t("Password")}
          bind:value={password}
          attrs={{ "aria-label": t("Password"), required: true, minlength: up ? 10 : undefined, autocomplete: up ? "new-password" : "current-password", ...invalid }}
        />
        {#if error}<p id={errorId} role="alert" class="problem">{error}</p>{/if}
        <Button type="submit" variant="primary" disabled={busy}>{up ? t("Create account") : t("Sign in")}</Button>
      </form>
    {:else}
      <div class="step"><Ways {auth} names={ways.names} {beforeSignIn} onEmail={() => (chosen = true)} /></div>
    {/if}
    <!-- One quiet line whatever it says: the form does not move when the fields open. -->
    {#if !up || ways.trial || ways.names.length > 0}
      <p class="under">
        {#if chosen && ways.names.length > 0}<button type="button" onclick={() => (chosen = false)}>{t("Other ways")}</button>{:else if up && ways.trial}{t("Free for 14 days, no card")}{/if}
        {#if !up && byEmail}<a href={AUTH_PATHS.reset} onclick={(e) => followLink(e, () => onNavigate("reset"))}>{t("Forgot password?")}</a>{/if}
      </p>
    {/if}
  </div>
{/if}

<style>
  /* The buttons and the fields take each other's place. CSS, not `svelte/transition`: that would put its runtime (1 KB)
     into the app shell. */
  .step {
    animation: step 180ms ease;
  }
  @keyframes step {
    from {
      opacity: 0;
    }
  }
  form {
    display: grid;
    gap: 0.625rem;
  }
  .under {
    display: flex;
    justify-content: center;
    gap: 1.5rem;
    min-height: 1.25rem;
    margin: 0.875rem 0 0;
    color: var(--muted-foreground);
    font-size: 0.8125rem;
    line-height: 1.25rem;
  }
  @media (prefers-reduced-motion: reduce) {
    .step {
      animation: none;
    }
  }
</style>
