<script lang="ts">
  import { onMount } from "svelte";
  import { t } from "../../core/i18n";
  import { createAssistantsClient, type Action, type AssistantErrorCode, type AssistantResult, type AssistantsClient, type Grant } from "../../assistants";
  import type { Commands } from "../../commands";
  import FullVersion from "../../widgets/FullVersion.svelte";
  import ConnectedList from "./ConnectedList.svelte";
  import ConnectPanel from "./ConnectPanel.svelte";
  import RecentChanges from "./RecentChanges.svelte";
  import WhatTheySee from "./WhatTheySee.svelte";

  // Settings → AI assistants (AI assistants spec §1.1, §6; its own lazy chunk, handed to the settings screen by `app`):
  // Connect, What assistants may see, Connected and Recent changes. The two lists are server data the section awaits, like the import's runs
  // (invariant 1 is about the person's own data); Disconnect and Undo are commands (`assistants.disconnect`, which asks
  // first, and `assistants.undo`), which say their outcome in a notice. The connections reload once a disconnect
  // settles; a change reads "Undone" once its undo succeeds. Every failure of a list is an inline alert; offline, one
  // line stands for both lists and they load again when the browser is back online.
  let {
    commands,
    sees,
    client = createAssistantsClient(),
    origin = location.origin,
    now = Date.now,
    clipboard = navigator.clipboard,
  }: {
    commands: Commands;
    /** The private pages that are open to assistants (ADR 0101), from the person's settings. */
    sees: Record<"money" | "journal", boolean>;
    client?: AssistantsClient;
    origin?: string;
    now?: () => number;
    clipboard?: { writeText(text: string): Promise<void> };
  } = $props();

  let grants = $state<AssistantResult<Grant[]>>();
  /** The first page's failure; `undefined` once it loaded (or before). */
  let actionsError = $state<AssistantErrorCode>();
  let actionsLoaded = $state(false);
  let actions = $state<Action[]>([]);
  /** The cursor of the next page, "" at the end. */
  let next = $state("");
  let loadingMore = $state(false);
  let moreError = $state<AssistantErrorCode>();
  /** The connection whose disconnect is in flight: its button is disabled, so a second click opens no second question. */
  let disconnecting = $state<string>();
  let undoing = $state<string[]>([]);

  const offline = $derived((grants && !grants.ok && grants.code === "offline") || actionsError === "offline");

  async function loadGrants() {
    grants = await client.grants();
  }

  async function loadActions() {
    const r = await client.actions();
    actionsLoaded = true;
    actionsError = r.ok ? undefined : r.code;
    moreError = undefined;
    if (!r.ok) return;
    actions = r.value.actions;
    next = r.value.next;
  }

  const load = () => Promise.all([loadGrants(), loadActions()]);

  onMount(() => {
    void load();
  });

  async function showMore() {
    loadingMore = true;
    const r = await client.actions(next);
    loadingMore = false;
    moreError = r.ok ? undefined : r.code;
    if (!r.ok) return;
    actions = [...actions, ...r.value.actions];
    next = r.value.next;
  }

  async function disconnect(g: Grant) {
    disconnecting = g.id;
    const out = commands.run("assistants.disconnect", { grantId: g.id, name: g.name });
    if (typeof out !== "string") await out;
    disconnecting = undefined;
    await loadGrants();
  }

  async function undo(a: Action) {
    undoing = [...undoing, a.id];
    const out = commands.run("assistants.undo", { actionId: a.id, summary: a.summary });
    const done = typeof out === "string" ? undefined : await out;
    undoing = undoing.filter((id) => id !== a.id);
    if (done?.ok) actions = actions.map((x) => (x.id === a.id ? { ...x, undone: true } : x));
  }
</script>

<svelte:window ononline={() => offline && void load()} />

<div class="section">
  <!-- On Chill no assistant connects and a connected one is paused (ADR 0110). -->
  {#if commands.available("billing.upgrade")}<FullVersion {commands} what="assistants" paused={grants?.ok === true && grants.value.length > 0} />{:else}<ConnectPanel {origin} {clipboard} />{/if}
  <WhatTheySee {sees} onchange={(page, on) => commands.run("settings.assistantsSee", { page, on })} />
  {#if offline}
    <p class="alert" role="alert">{t("AI assistants need a connection.")}</p>
  {:else if !grants || !actionsLoaded}
    <p class="note" role="status">{t("Loading…")}</p>
  {:else}
    <ConnectedList result={grants} busy={disconnecting} now={now()} ondisconnect={disconnect} />
    <RecentChanges {actions} error={actionsError} more={next !== ""} {moreError} {loadingMore} {undoing} now={now()} onundo={undo} onmore={showMore} />
  {/if}
</div>

<style>
  .section {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }
  .note,
  .alert {
    margin: 0;
    font-size: var(--text-13);
  }
  .note {
    color: var(--muted-foreground);
  }
  .alert {
    color: var(--pop-red-ink);
  }
</style>
