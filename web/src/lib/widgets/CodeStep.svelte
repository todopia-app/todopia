<script lang="ts" generics="T">
  import { t, tc } from "../core/i18n";
  import type { Result } from "../auth";
  import { normalizeCode } from "./code";
  import { Button } from "../ui";
  import Field from "../ui/Field.svelte";
  import { messageFor } from "../commands/messages";

  /** Seconds after sending before "Send a new code" is enabled. */
  const RESEND_AFTER = 60;

  let {
    email,
    intro,
    newPassword = false,
    danger = false,
    submitLabel,
    submit,
    resend,
    beforeSignIn,
    onSignedIn,
    onBack,
    busy = $bindable(false),
  }: {
    email: string;
    /** Replaces the default "We sent a 6-digit code to {email}…" line. */
    intro?: string;
    /** Also ask for a new password (password reset). */
    newPassword?: boolean;
    /** The submit button is red (a destructive confirmation). */
    danger?: boolean;
    submitLabel: string;
    submit: (code: string, password: string) => Promise<Result<T>>;
    resend: () => Promise<Result<void>>;
    /**
     * Optional only for flows that create no session (the account deletion). EVERY use that
     * creates a session (sign-up verify, reset confirm) must pass it: without it a slow sign-out
     * response can clear the new session's cookie (M1b invariant 11).
     * Sign-in flows: resolves when no earlier sign-out is still waiting for the server (its response would clear the new session cookie). */
    beforeSignIn?: (o?: { leavingPage?: boolean }) => Promise<void>;
    onSignedIn: (value: T) => void | Promise<void>;
    /** Shows "Use a different email" when given. */
    onBack?: () => void;
    /** True while a submit or resend is in flight (bind it to keep a surrounding dialog open). */
    busy?: boolean;
  } = $props();

  const errorId = $props.id();
  let code = $state("");
  let password = $state("");
  let error = $state<string>();
  let info = $state<string>();
  let secondsLeft = $state(RESEND_AFTER);

  // A pasted "123 456" becomes "123456" (no maxlength: it would cut the paste at 6 characters).
  $effect(() => {
    const n = normalizeCode(code);
    if (n !== code) code = n;
  });

  $effect(() => {
    const id = setInterval(() => {
      if (secondsLeft > 0) secondsLeft -= 1;
    }, 1000);
    return () => clearInterval(id);
  });

  async function onSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    busy = true;
    error = info = undefined;
    await beforeSignIn?.();
    const r = await submit(code, password);
    if (r.ok) await onSignedIn(r.value);
    else error = messageFor(r.error.code, r.error.retryAfter);
    busy = false;
  }

  async function sendNew() {
    if (busy || secondsLeft > 0) return;
    busy = true;
    error = info = undefined;
    const r = await resend();
    if (r.ok) {
      info = t("A new code was sent.");
      secondsLeft = RESEND_AFTER;
    } else {
      error = messageFor(r.error.code, r.error.retryAfter);
    }
    busy = false;
  }
</script>

<form class="flex flex-col gap-4" onsubmit={onSubmit}>
  <p class="text-sm text-[color:var(--muted-foreground)]">{intro ?? t("We sent a 6-digit code to {email}. It expires in 15 minutes.", { email })}</p>
  <Field
    label={tc("sign-in", "Code")}
    bind:value={code}
    focus
    required
    inputmode="numeric"
    autocomplete="one-time-code"
    pattern={"[0-9]{6}"}
    title={t("6 digits")}
    aria-invalid={error ? "true" : undefined}
    aria-describedby={error ? errorId : undefined}
  />
  {#if newPassword}
    <Field label={t("New password (10 to 128 characters)")} type="password" bind:value={password} required minlength={10} autocomplete="new-password" aria-invalid={error ? "true" : undefined} aria-describedby={error ? errorId : undefined} />
  {/if}
  {#if error}<p id={errorId} role="alert" class="text-sm text-[color:var(--pop-red-ink)]">{error}</p>{/if}
  {#if info}<p role="status" class="text-sm text-[color:var(--muted-foreground)]">{info}</p>{/if}
  <Button type="submit" variant={danger ? "danger" : "primary"} disabled={busy}>{submitLabel}</Button>
  <div class="flex items-center justify-between text-sm">
    <button type="button" onclick={sendNew} disabled={busy || secondsLeft > 0} class="underline disabled:no-underline disabled:opacity-60">
      {secondsLeft > 0 ? t("Send a new code in {n} s", { n: secondsLeft }) : t("Send a new code")}
    </button>
    {#if onBack}<button type="button" onclick={onBack} class="underline">{t("Use a different email")}</button>{/if}
  </div>
</form>
