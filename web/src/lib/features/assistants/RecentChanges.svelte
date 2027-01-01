<script lang="ts">
  import { t as tr } from "../../core/i18n";
  import { errorText, type Action, type AssistantErrorCode } from "../../assistants";
  import { Button } from "../../ui";
  import AssistantMark from "./AssistantMark.svelte";
  import { ago } from "./words";

  // Settings → AI assistants, part 3: Recent changes (AI assistants spec §1.1, §4). The assistants' changes of the last
  // 30 days, newest first, 20 a page with "Show more": the assistant's mark, its name and the time, the change's line, a
  // disclosure of what it touched (the titles at the time) and Undo (`assistants.undo` through `onundo`), or "Undone".
  // No redo. Presentational: the section loads the pages and marks a row undone once its undo succeeds.
  let {
    actions,
    error,
    more,
    moreError,
    loadingMore,
    undoing,
    now,
    onundo,
    onmore,
  }: {
    actions: Action[];
    /** The first page failed. */
    error: AssistantErrorCode | undefined;
    /** Another page follows. */
    more: boolean;
    /** The last "Show more" failed; it can be tried again. */
    moreError: AssistantErrorCode | undefined;
    loadingMore: boolean;
    undoing: readonly string[];
    now: number;
    onundo: (a: Action) => void;
    onmore: () => void;
  } = $props();
</script>

<div class="part">
  <h4 class="title">{tr("Recent changes")}</h4>
  {#if error}
    <p class="alert" role="alert">{errorText(error)}</p>
  {:else if actions.length === 0}
    <p class="empty-card">{tr("No changes in the last 30 days.")}</p>
  {:else}
    <ul class="card" aria-label={tr("Recent changes")}>
      {#each actions as a (a.id)}
        <li class="row" data-action={a.id}>
          <AssistantMark known={a.known} />
          <span class="text">
            <span class="summary">{a.summary}</span>
            <span class="note">{`${a.client} · ${ago(Date.parse(a.createdAt), now)}`}</span>
            {#if a.titles.length > 0}
              <details class="touched">
                <summary>{tr("What it changed")}</summary>
                <ul>
                  {#each a.titles as t, i (i)}<li>{t || tr("Untitled")}</li>{/each}
                </ul>
              </details>
            {/if}
          </span>
          {#if a.undone}
            <span class="note">{tr("Undone")}</span>
          {:else if !a.final}
            <Button disabled={undoing.includes(a.id)} onclick={() => onundo(a)}>{tr("Undo")}<span class="sr"> {a.summary}</span></Button>
          {/if}
        </li>
      {/each}
    </ul>
    {#if moreError}<p class="alert" role="alert">{errorText(moreError)}</p>{/if}
    {#if more}
      <div><Button variant="ghost" disabled={loadingMore} onclick={onmore}>{tr("Show more")}</Button></div>
    {/if}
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
    align-items: flex-start;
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
  .summary,
  .note,
  .alert,
  .touched {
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
  .touched summary {
    color: var(--muted-foreground);
    cursor: var(--cursor-hand);
  }
  .touched ul {
    margin: var(--space-1) 0 0;
    padding-left: var(--space-5);
    list-style: disc;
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
