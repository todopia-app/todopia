<script lang="ts">
  import type { AuthClient, Me } from "../../auth";
  import { isOAuthErrorCode } from "../../commands";
  import { messageFor } from "../../commands/messages";
  import { pageTouch } from "../../stats";
  import Reset from "./Reset.svelte";
  import { AUTH_PATHS, planSearch, routeOf, withoutError, type AuthRoute } from "./routes";
  import SignIn from "./SignIn.svelte";
  import SignUp from "./SignUp.svelte";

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
  // URL; the sign-up screens send it with the account they create.
  pageTouch();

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

  function go(next: AuthRoute) {
    if (next === route) return;
    // The landing's `?plan=` stays across sign-in ↔ sign-up (billing spec §5.5).
    history.pushState(null, "", AUTH_PATHS[next] + planSearch(location.search));
    route = next;
    notice = undefined;
  }
</script>

<svelte:window onpopstate={() => (route = routeOf(location.pathname))} />

<!-- Centred at every width; at most 24rem, with a 1rem gutter on each side on narrow screens. -->
<main class="card mx-auto my-8 flex w-[min(24rem,calc(100%-2rem))] flex-col gap-4 p-8" data-testid="auth">
  {#if offline}
    <p role="status" class="text-sm text-[color:var(--muted-foreground)]" data-testid="offline">
      You are offline. Connect to the internet to sign in.
    </p>
  {/if}
  {#if route === "signup"}
    <SignUp {auth} {beforeSignIn} {onSignedIn} onNavigate={go} />
  {:else if route === "reset"}
    <Reset {auth} {beforeSignIn} {onSignedIn} onNavigate={go} />
  {:else}
    <SignIn {auth} {notice} {beforeSignIn} {onSignedIn} onNavigate={go} />
  {/if}
</main>

<style>
  /* A white Loam card (components.css `ds-card`) on the cream page. */
  .card {
    border: 1px solid var(--border);
    border-radius: var(--radius-xl);
    background: var(--card);
    color: var(--card-foreground);
    box-shadow: var(--shadow-sm);
  }
</style>
