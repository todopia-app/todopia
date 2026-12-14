<script lang="ts">
  import { createAuthClient } from "../lib/auth";
  import { createAccount, createAccountEngine } from "../lib/model/account.svelte";
  import { loadAuth, loadedAuth } from "./auth-chunk";
  import { remember } from "./connect-intent";
  import { parseRoute } from "./router.svelte";
  import Shell from "./Shell.svelte";

  const auth = createAuthClient();
  const account = createAccount({ auth, newEngine: createAccountEngine });
  void account.start();

  // The signed-out screens are a lazy chunk (M5a R1): loaded when the status becomes `signedOut`, so
  // a signed-in start never fetches it. Nothing renders until it arrives; a failed load shows a line
  // and the next status change to `signedOut` retries.
  let fetched = $state<ReturnType<typeof loadedAuth>>();
  let failed = $state(false);
  const screens = $derived(fetched ?? loadedAuth());
  // Signed out on an assistant's consent page (`/app/connect/<request>`, AI assistants spec §1.2): the auth screens have
  // no return-to, so the request is remembered before they show and the signed-in `Shell` takes it (`connect-intent.ts`).
  $effect(() => {
    if (account.status !== "signedOut") return;
    const route = parseRoute(location.pathname);
    if (route.name === "connect") remember(route.request);
  });
  $effect(() => {
    if (account.status !== "signedOut" || screens) return;
    failed = false;
    loadAuth().then(
      (m) => (fetched = m),
      () => (failed = true),
    );
  });
</script>

{#if account.status === "signedOut"}
  {#if screens}
    <screens.AuthScreens {auth} offline={account.offline} beforeSignIn={(o) => account.beforeSignIn(o)} onSignedIn={(me) => account.signedIn(me)} />
  {:else if failed}
    <p role="alert">Could not load. Reload the page.</p>
  {/if}
{:else if account.status === "signedIn"}
  <Shell {account} {auth} />
{/if}
