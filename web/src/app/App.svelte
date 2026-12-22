<script lang="ts">
  import { createAuthClient } from "../lib/auth";
  import { createAccount, createAccountEngine } from "../lib/model/account.svelte";
  import { leaveSplash } from "../lib/surf/splash";
  import { loadAuth, loadedAuth } from "./auth-chunk";
  import { remember } from "./connect-intent";
  import { firstData } from "./first-data";
  import { loadMotto } from "./motto-chunk";
  import { loadPinnedGoals } from "./pinned-goals-chunk";
  import { parseRoute } from "./router.svelte";
  import Shell from "./Shell.svelte";
  // After Shell: first, it reorders the shared chunk's modules, which then compress 0.6 KB worse.
  import { loadGoalRows } from "../lib/features/sidebar";

  let {
    onscreen,
  }: {
    /** Something is on the screen: the planner, a sign-in screen or the line that it could not load. May repeat. */
    onscreen: () => void;
  } = $props();

  const auth = createAuthClient();
  // A signed-in start holds its first frame for the device's data (`first-data.ts`); the account's refresh goes after it.
  let held = $state(false);
  const account = createAccount({
    auth,
    newEngine: createAccountEngine,
    firstFrame: async (engine) => {
      held = true;
      await firstData(engine, { motto: loadMotto, goalRows: () => Promise.all([loadGoalRows(), loadPinnedGoals()]) });
      held = false;
      await new Promise((resolve) => setTimeout(resolve, 0)); // the shell mounts in between
    },
  });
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
  // The sign-in paths paint the surf's picture before the app (`app/index.html`): it goes when no sign-in screen comes (a
  // session the device did not know of, a failed load). The screens let it go themselves.
  $effect(() => {
    if (account.status === "signedIn" || failed) leaveSplash();
  });
  $effect(() => {
    if (account.status !== "signedOut" || screens) return;
    failed = false;
    loadAuth().then(
      (m) => (fetched = m),
      () => (failed = true),
    );
  });
  $effect(() => {
    if (account.status === "signedIn" ? !held : account.status === "signedOut" && (screens || failed)) onscreen();
  });
</script>

{#if account.status === "signedOut"}
  {#if screens}
    <screens.AuthScreens {auth} offline={account.offline} beforeSignIn={(o) => account.beforeSignIn(o)} onSignedIn={(me) => account.signedIn(me)} />
  {:else if failed}
    <p role="alert">Could not load. Reload the page.</p>
  {/if}
{:else if account.status === "signedIn" && !held}
  <Shell {account} {auth} />
{/if}
