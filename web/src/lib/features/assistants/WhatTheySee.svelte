<script lang="ts">
  import { t } from "../../core/i18n";

  // What assistants may see (ADR 0101, ADR 0103): Money and the Journal, each open to all of them or to none. The person
  // answers it first on the consent page. The settings are the person's, kept by sync, so this needs no connection to the server and no assistant.
  type PrivatePage = "money" | "journal";
  let { sees, onchange }: { sees: Record<PrivatePage, boolean>; onchange: (page: PrivatePage, on: boolean) => void } = $props();

  const id = $props.id();
  const PAGES: { page: PrivatePage; name: string; hint: string }[] = [
    { page: "money", name: t("Money"), hint: t("They see your accounts and everything you spend and earn, and can write it down for you.") },
    { page: "journal", name: t("Journal"), hint: t("They see your moods and everything you wrote, and can add to it.") },
  ];
</script>

<div class="part">
  <h4 class="title" id="{id}-title">{t("What assistants may see")}</h4>
  <p class="note">{t("Habits, sleep, books and the pinboard are open to the assistants you connect.")}</p>
  <ul class="card" aria-labelledby="{id}-title">
    {#each PAGES as { page, name, hint } (page)}
      <li class="row" data-page={page}>
        <label class="text" for="{id}-{page}">
          <span class="name" id="{id}-{page}-name">{name}</span>
          <span class="hint" id="{id}-{page}-hint">{hint}</span>
        </label>
        <!-- `checked` + `onchange`, not `bind:checked`: see ConsentPage's switch. -->
        <input id="{id}-{page}" type="checkbox" role="switch" class="switch" aria-labelledby="{id}-{page}-name" aria-describedby="{id}-{page}-hint" checked={sees[page]} onchange={(e) => onchange(page, e.currentTarget.checked)} />
      </li>
    {/each}
  </ul>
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
  .note {
    margin: 0;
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
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-3) 0;
  }
  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    cursor: var(--cursor-hand);
  }
  .name {
    font-size: var(--text-13);
  }
  .hint {
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }
  /* The consent page's switch, the settings' look. */
  .switch {
    appearance: none;
    position: relative;
    flex: none;
    width: 2.125rem;
    height: 1.25rem;
    margin: 0;
    border-radius: var(--radius-control);
    background: var(--border);
    cursor: var(--cursor-hand);
    transition: background-color var(--transition-duration-fast) var(--ease-out);
  }
  .switch::after {
    content: "";
    position: absolute;
    top: 0.125rem;
    left: 0.125rem;
    width: 1rem;
    height: 1rem;
    border-radius: max(0px, calc(var(--radius-control) - 0.125rem));
    background: var(--background);
    box-shadow: var(--shadow-xs);
    transition: translate var(--transition-duration-fast) var(--ease-out);
  }
  .switch:checked {
    background: var(--primary);
  }
  .switch:checked::after {
    translate: 0.875rem 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .switch,
    .switch::after {
      transition: none;
    }
  }
</style>
