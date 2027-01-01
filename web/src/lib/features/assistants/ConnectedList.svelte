<script lang="ts">
  import { t } from "../../core/i18n";
  import { errorText, type AssistantResult, type Grant } from "../../assistants";
  import { Button } from "../../ui";
  import AssistantMark from "./AssistantMark.svelte";
  import { ago, dayMonth } from "./words";

  // Settings → AI assistants, part 2: Connected (AI assistants spec §1.1). One row per connection: its mark and name (an
  // assistant on a computer says so: each computer is its own connection, §1.2), what it may do, when it connected and
  // was last used, and Disconnect (`assistants.disconnect` through `ondisconnect`, which asks first). Presentational: the
  // section loads the list and reloads it once a disconnect settles.
  let {
    result,
    busy,
    now,
    ondisconnect,
  }: { result: AssistantResult<Grant[]>; busy: string | undefined; now: number; ondisconnect: (g: Grant) => void } = $props();

  const label = (g: Grant) => (g.native ? t("{name} · on a computer", { name: g.name }) : g.name);
  const when = (g: Grant) => {
    const used = Date.parse(g.lastUsedAt);
    const connected = t("Connected {date}", { date: dayMonth(Date.parse(g.createdAt), now) });
    return Number.isNaN(used) ? connected : `${connected} · ${t("last used {ago}", { ago: ago(used, now) })}`;
  };
</script>

<div class="part">
  <h4 class="title">{t("Connected")}</h4>
  {#if !result.ok}
    <p class="alert" role="alert">{errorText(result.code)}</p>
  {:else if result.value.length === 0}
    <p class="empty-card">{t("No assistant connected yet.")}</p>
  {:else}
    <ul class="card" aria-label={t("Connected assistants")}>
      {#each result.value as g (g.id)}
        <li class="row" data-grant={g.id}>
          <AssistantMark known={g.known} />
          <span class="text">
            <span class="name">{label(g)}</span>
            <span class="note">{g.write ? t("Can view and change") : t("Can view")}</span>
            <span class="note">{when(g)}</span>
          </span>
          <Button disabled={busy === g.id} onclick={() => ondisconnect(g)}>{t("Disconnect")}<span class="sr"> {label(g)}</span></Button>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .part {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .title {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-12);
    font-weight: 500;
  }
  .empty-card {
    margin: 0;
    padding: 0.875rem var(--space-4);
    border-radius: var(--radius-lg);
    background: var(--card);
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
  /* A settings group's card: rows on --card, divided by a groove of the ground. */
  .card {
    margin: 0;
    padding: 0 var(--space-4);
    border-radius: var(--radius-lg);
    background: var(--card);
    color: var(--card-foreground);
    list-style: none;
  }
  .row + .row {
    border-top: 1px solid var(--background);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2) var(--space-3);
    padding: var(--space-3) 0;
  }
  .text {
    display: flex;
    flex: 1 1 12rem;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .name,
  .note,
  .alert {
    margin: 0;
    font-size: var(--text-13);
    overflow-wrap: anywhere;
  }
  .note {
    color: var(--muted-foreground);
  }
  /* A row's details read as a settings row's hint (Row.svelte). */
  .row .note {
    font-size: var(--text-12);
  }
  .alert {
    color: var(--pop-red-ink);
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
