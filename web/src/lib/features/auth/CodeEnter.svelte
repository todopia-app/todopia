<script lang="ts">
  import { onMount } from "svelte";
  import { t } from "../../core/i18n";
  import { claimPurchase, firstPurchase, type FirstPurchase } from "../../billing/first";
  import type { AuthClient, Me } from "../../auth";
  import { messageFor } from "../../commands/messages";
  import { pageTouch } from "../../stats";
  import { Button } from "../../ui";
  import TextInput from "../../ui/TextInput.svelte";
  import CodeStep from "../../widgets/CodeStep.svelte";

  // The one way in on a site without passwords and providers (ADR 0111): an address, then the code sent to it. The same
  // for somebody new and somebody back, so there is no "sign up" here. Who has just paid on the landing (pay first) is told
  // which address to enter; whatever address they prove, the purchase of this browser comes to it.
  let {
    auth,
    coding = $bindable(),
    beforeSignIn,
    onSignedIn,
  }: {
    auth: AuthClient;
    /** The code was sent: the screen asks for it. */
    coding: boolean;
    /** Resolves when no earlier sign-out is still waiting for the server; awaited before anything that creates a session. */
    beforeSignIn: (o?: { leavingPage?: boolean }) => Promise<void>;
    onSignedIn: (me: Me) => void | Promise<void>;
  } = $props();

  let email = $state("");
  const errorId = $props.id();
  let error = $state<string>();
  let busy = $state(false);

  /** What this browser bought before it has an account. */
  let bought = $state.raw<FirstPurchase>();
  const paid = $derived(bought?.state === "waiting" || bought?.state === "taken");
  onMount(() => void firstPurchase().then((p) => (bought = p)));

  /** The purchase first, so the planner opens with it; one that cannot be claimed now waits (the paywall claims it again). */
  async function signedIn(me: Me) {
    if (bought && bought.state !== "none" && !(await claimPurchase())) console.warn("sign-in: the purchase could not be claimed yet; it waits");
    await onSignedIn(me);
  }

  async function onSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    busy = true;
    error = undefined;
    const r = await auth.requestCode(email);
    if (r.ok) coding = true;
    else error = messageFor(r.error.code, r.error.retryAfter);
    busy = false;
  }
</script>

{#if coding}
  <h1>{t("Check your email")}</h1>
  <CodeStep
    {email}
    submitLabel={t("Sign in")}
    submit={(code) => auth.verifyCode(email, code, { attribution: pageTouch() })}
    resend={() => auth.requestCode(email)}
    {beforeSignIn}
    onSignedIn={signedIn}
    onBack={() => (coding = false)}
  />
{:else}
  <div>
    <h1>{paid ? t("Thank you! It’s yours.") : t("Sign in")}</h1>
    <p class="lead">
      {#if paid && bought?.email}{t("Enter the email you paid with: {email}.", { email: bought.email })}{/if}
      {t("We’ll email you a code. No password needed.")}
    </p>
  </div>
  <form onsubmit={onSubmit}>
    <TextInput
      type="email"
      placeholder={t("Email")}
      bind:value={email}
      autofocus
      attrs={{ "aria-label": t("Email"), required: true, autocomplete: "email", "aria-invalid": error ? "true" : undefined, "aria-describedby": error ? errorId : undefined }}
    />
    {#if error}<p id={errorId} role="alert" class="problem">{error}</p>{/if}
    <Button type="submit" variant="primary" disabled={busy}>{t("Send a code")}</Button>
  </form>
{/if}

<style>
  form {
    display: grid;
    gap: 0.625rem;
  }
</style>
