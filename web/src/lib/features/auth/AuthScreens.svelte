<script lang="ts">
  import { on } from "svelte/events";
  import type { AuthClient, Me } from "../../auth";
  import { isOAuthErrorCode } from "../../commands";
  import { messageFor } from "../../commands/messages";
  import { pageTouch } from "../../stats";
  import { WIDE } from "../../surf/splash";
  import Reset from "./Reset.svelte";
  import { AUTH_PATHS, planSearch, routeOf, withoutError, type AuthRoute } from "./routes";
  import SignIn from "./SignIn.svelte";
  import SignUp from "./SignUp.svelte";
  import SurfStage from "./SurfStage.svelte";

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

  /** Room for the surf beside the form. */
  const room = matchMedia(WIDE);
  let wide = $state(room.matches);
  $effect(() => on(room, "change", () => (wide = room.matches)));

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

<!-- Wide: the surf on the left, the form on its quieter panel. Narrow: the form's card alone, centred, at most 24rem, with a
     1rem gutter on each side. -->
<div class:wide>
  {#if wide}<SurfStage />{/if}
  <div class="side">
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
  </div>
</div>

<style>
  /* A white Loam card (components.css `ds-card`) on the cream page. */
  .card {
    border: 1px solid var(--border);
    border-radius: var(--radius-xl);
    background: var(--card);
    color: var(--card-foreground);
    box-shadow: var(--shadow-sm);
  }

  /* The app's own frame: a recessed ground on the left, the sidebar's colour on the right (Shell). The page's splash
     (`app/index.html`) stands exactly where the surf does. */
  .wide {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 32rem;
    box-sizing: border-box;
    height: 100dvh;
    padding: 0.5rem 0 0.5rem 0.5rem;
    background: var(--theme-sidebar-bg, color-mix(in oklch, var(--sidebar) 48%, var(--background)));
  }
  .wide .side {
    display: grid;
    align-content: safe center;
    overflow-y: auto;
    animation: arrive 500ms ease both;
  }
  @keyframes arrive {
    from {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .wide .side {
      animation: none;
    }
  }
  /* On the panel the form is no card, and its parts have no lines. */
  .wide .card {
    margin-block: 0;
    border: 0;
    background: transparent;
    box-shadow: none;
  }
  .wide .side :global(h1) {
    margin-bottom: 0.5rem;
    font-size: 1.75rem;
    letter-spacing: -0.02em;
  }
  .wide .side :global(.divider) {
    justify-content: center;
  }
  .wide .side :global(.divider::before),
  .wide .side :global(.divider::after) {
    content: none;
  }
  .wide .side :global(.provider) {
    border-color: transparent;
    box-shadow: none;
  }
  .wide .side :global(.provider.quiet),
  .wide .side :global(input) {
    border-color: transparent;
    background: color-mix(in oklch, var(--foreground) 7%, var(--background));
  }
  .wide .side :global(input:focus) {
    border-color: var(--ring);
  }
  .wide .side :global(input:-webkit-autofill) {
    box-shadow: inset 0 0 0 100px color-mix(in oklch, var(--foreground) 7%, var(--background));
    -webkit-text-fill-color: var(--foreground);
  }
  .wide .side :global(a.underline) {
    color: var(--muted-foreground);
    text-decoration: none;
  }
  .wide .side :global(a.underline:hover) {
    color: var(--foreground);
  }
</style>
