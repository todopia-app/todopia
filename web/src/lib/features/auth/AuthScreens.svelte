<script lang="ts">
  import { onMount } from "svelte";
  import { t } from "../../core/i18n";
  import { site } from "../../core/site";
  import type { AuthClient, Me, SignInWays } from "../../auth";
  import { isOAuthErrorCode } from "../../commands";
  import { messageFor } from "../../commands/messages";
  import { pageTouch, withTouch } from "../../stats";
  import Enter from "./Enter.svelte";
  import Reset from "./Reset.svelte";
  import { AUTH_PATHS, followLink, planSearch, routeOf, withoutError, type AuthRoute } from "./routes";
  import Week from "./Week.svelte";

  let {
    auth,
    offline = false,
    beforeSignIn,
    onSignedIn,
  }: {
    auth: AuthClient;
    /** The server could not be reached when the app started. */
    offline?: boolean;
    /** Resolves when no earlier sign-out is still waiting for the server; awaited before a sign-in call or an OAuth redirect. */
    beforeSignIn: (o?: { leavingPage?: boolean }) => Promise<void>;
    onSignedIn: (me: Me) => void | Promise<void>;
  } = $props();

  let route = $state<AuthRoute>(routeOf(location.pathname));

  // The visit's attribution (funnel analytics spec §5.1), captured before `go` or the error notice below rewrite the
  // URL; the sign-up screens send it with the account they create, and the way to the landing carries it.
  const landing = withTouch("/", pageTouch());

  // An OAuth failure redirects to /app/signin?error=<code>: show it once, then drop it from the URL (only it: a
  // `?plan=` the start carried stays, billing spec §5.5).
  let notice = $state<string>();
  {
    const code = new URLSearchParams(location.search).get("error");
    if (isOAuthErrorCode(code) && routeOf(location.pathname) === "signin") {
      notice = messageFor(code);
      history.replaceState(null, "", location.pathname + withoutError(location.search));
    }
  }

  // The providers and the trial decide what the form is made of, so it shows once they are known, whole: nothing in it
  // pops in or moves. A server that takes too long leaves the email.
  const WAIT_MS = 3000;
  let ways = $state.raw<SignInWays>();
  onMount(() => {
    const settle = (w: SignInWays) => (ways ??= w);
    const late = setTimeout(settle, WAIT_MS, { names: [], trial: false });
    void auth.providers().then((r) => settle(r.ok ? r.value : { names: [], trial: false }));
    return () => clearTimeout(late);
  });

  /** A code was sent to the address and the screen asks for it. */
  let coding = $state(false);
  /** The email's fields are open in place of the buttons. */
  let chosen = $state(false);
  // The fields and their button take three rows, the ways in two (one without Google): the week takes the rest, so the
  // form stands still when the fields open.
  const spare = $derived(!ways || chosen || ways.names.length === 0 ? 0 : ways.names.includes("google") ? 1 : 2);
  function show(next: AuthRoute) {
    route = next;
    coding = false;
  }

  function go(next: AuthRoute) {
    if (next === route) return;
    // The landing's `?plan=` stays across sign-in ↔ sign-up (billing spec §5.5).
    history.pushState(null, "", AUTH_PATHS[next] + planSearch(location.search));
    show(next);
    notice = undefined;
  }
</script>

<svelte:window onpopstate={() => show(routeOf(location.pathname))} />

<div class="page">
  <main>
    {#if ways}
      <div class="form" data-testid="auth">
        <div class="brand"><img src={site.mark?.icon ?? "/logo.webp"} alt="" width="28" height="28" />{site.name}</div>
        {#if offline}<p role="status" class="lead" data-testid="offline">{t("You are offline. Connect to the internet to sign in.")}</p>{/if}
        {#if site.codeOnly}
          <!-- A chunk of its own: only this site has it. -->
          {#await import("./CodeEnter.svelte") then m}
            <m.default {auth} bind:coding {beforeSignIn} {onSignedIn} />
          {:catch}
            <p role="alert">{t("Could not load. Reload the page.")}</p>
          {/await}
        {:else if route === "reset"}
          <Reset {auth} bind:coding {beforeSignIn} {onSignedIn} onNavigate={go} />
        {:else}
          <Enter {auth} up={route === "signup"} {ways} {notice} bind:coding bind:chosen {beforeSignIn} {onSignedIn} onNavigate={go} />
        {/if}
      </div>
      <!-- Halfway through a code or a reset nothing leads away. A self-hosted server has no landing. -->
      {#if route !== "reset" && !coding && !site.codeOnly}
        {@const other = route === "signup" ? "signin" : "signup"}
        <div class="last">
          {#if ways.trial}<Week href={landing} {spare} />{/if}
          <p>
            {route === "signup" ? t("Have an account?") : t("New here?")}
            <a href={AUTH_PATHS[other] + planSearch(location.search)} onclick={(e) => followLink(e, () => go(other))}>{route === "signup" ? t("Sign in") : t("Start free")}</a>
          </p>
        </div>
      {/if}
    {/if}
  </main>
</div>

<style>
  .page {
    --control: 3rem;
    --control-radius: 0.875rem;
    --quiet: color-mix(in oklch, var(--foreground) 7%, var(--background));
    --quiet-hover: color-mix(in oklch, var(--foreground) 11%, var(--background));
    box-sizing: border-box;
    height: 100dvh;
    background: var(--background);
    color: var(--foreground);
  }
  main {
    display: grid;
    grid-template-rows: minmax(max-content, 1fr) auto;
    justify-items: center;
    box-sizing: border-box;
    height: 100%;
    padding-top: 1.5rem;
    overflow-y: auto;
  }
  .form,
  .last {
    width: min(21rem, 100% - 2rem);
    animation: arrive 400ms ease both;
  }
  .form {
    display: grid;
    align-content: center;
    gap: 1.5rem;
    padding-bottom: 1.5rem;
  }
  .last p {
    padding-block: 1rem 1.25rem;
    color: var(--muted-foreground);
    font-size: 0.875rem;
    text-align: center;
  }
  .last a {
    color: var(--foreground);
    font-weight: 500;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-bottom: 0.5rem;
    font-size: 1.0625rem;
    font-weight: 600;
    letter-spacing: -0.015em;
  }
  @keyframes arrive {
    from {
      opacity: 0;
    }
  }

  /* What the screens share: their words, and `ui`'s controls at the size of the provider buttons. */
  .form :global(h1) {
    font-size: 2.25rem;
    font-weight: 600;
    line-height: 1.08;
    letter-spacing: -0.035em;
    text-wrap: balance;
  }
  .form :global(h1 + .lead) {
    margin-top: 0.875rem;
  }
  .form :global(h1 + form) {
    margin-top: -0.625rem;
  }
  .form :global(.lead) {
    color: var(--muted-foreground);
    font-size: 0.9375rem;
    line-height: 1.5;
    text-wrap: balance;
  }
  .form :global(.problem) {
    color: var(--pop-red-ink);
    font-size: 0.875rem;
  }
  .form :global(.foot) {
    display: flex;
    align-items: center;
    gap: 1rem;
    color: var(--muted-foreground);
    font-size: 0.875rem;
  }
  .form :global(:is(a, button).underline) {
    color: var(--muted-foreground);
    text-decoration: none;
  }
  @media (hover: hover) and (pointer: fine) {
    .form :global(:is(.foot, .under) :is(a, button):hover),
    .form :global(:is(a, button).underline:hover:not(:disabled)) {
      color: var(--foreground);
    }
  }
  .form :global(input.input),
  .form :global(button.btn) {
    height: var(--control);
    border-radius: var(--control-radius);
    font-size: 1rem;
  }
  .form :global(input.input) {
    padding-left: 1rem;
    background: var(--quiet);
  }
  .form :global(input.input:hover:not(:disabled):not(:focus-visible)) {
    background: var(--quiet-hover);
  }
  .form :global(input.input:focus-visible) {
    background: color-mix(in oklch, var(--foreground) 13%, var(--background));
  }
  .form :global(input.input:-webkit-autofill) {
    box-shadow: inset 0 0 0 100px var(--quiet);
    -webkit-text-fill-color: var(--foreground);
  }
  .form :global(button.reveal) {
    right: 0.5rem;
    bottom: calc((var(--control) - 1.75rem) / 2);
    width: 1.75rem;
    height: 1.75rem;
  }
  /* A low window keeps the form whole. */
  @media (max-height: 47rem) {
    .page {
      --control: 2.75rem;
    }
    main {
      padding-top: 1rem;
    }
    .form {
      gap: 1.125rem;
      padding-bottom: 1rem;
    }
    .last p {
      padding-block: 0.5rem 0.75rem;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .form,
    .last {
      animation: none;
    }
  }
</style>
