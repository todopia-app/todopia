<script lang="ts">
  import type { Commands } from "../../commands";
  import { languageName, LANGUAGES, t, type LangChoice } from "../../core/i18n";
  import { Icon } from "../../ui";
  import { CommandMenu } from "../../widgets";
  import Row from "./Row.svelte";

  // The UI's language (ADR 0098): a menu of Auto and the 29, each by its own name, so everyone finds theirs whatever the
  // app speaks now. Choosing one runs `settings.language`, which starts the app again in it.
  let { commands, language }: { commands: Commands; language: LangChoice } = $props();
  const id = $props.id();
  let open = $state(false);
  let button = $state<HTMLButtonElement>();

  const nameOf = (l: LangChoice) => (l === "" ? t("Auto") : languageName(l));
  const entries = $derived(
    (["", ...LANGUAGES.map((l) => l.code)] as LangChoice[]).map((l) => ({
      id: "settings.language" as const,
      args: { language: l },
      label: nameOf(l),
      checked: l === language,
    })),
  );
</script>

<Row label={t("Language")} hint={t("Auto follows your browser. The app reloads in the new language.")}>
  {#snippet children({ labelId })}
    <button
      bind:this={button}
      id="{id}-button"
      aria-labelledby="{labelId} {id}-button"
      type="button"
      class="trigger"
      aria-haspopup="menu"
      aria-expanded={open}
      onclick={() => (open = !open)}
    >
      {nameOf(language)}<Icon name="chevron-down" />
    </button>
  {/snippet}
</Row>

{#if open}
  <CommandMenu {commands} anchor={button} {entries} onclose={() => (open = false)} />
{/if}

<style>
  /* The Calendar section's menu trigger: Loam's secondary pill that carries the current value. */
  .trigger {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    box-sizing: border-box;
    height: 2rem;
    padding: 0 var(--space-3) 0 var(--space-4);
    border: 1px solid transparent;
    border-radius: var(--radius-control);
    background: var(--secondary);
    color: var(--secondary-foreground);
    box-shadow: var(--shadow-2xs);
    font: inherit;
    font-size: var(--text-13);
    font-weight: 600;
    white-space: nowrap;
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  .trigger:disabled {
    cursor: var(--cursor-arrow);
  }
  .trigger[aria-expanded="true"] {
    background: var(--accent);
  }
  @media (hover: hover) and (pointer: fine) {
    .trigger:hover:not(:disabled) {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  @media (pointer: coarse) {
    .trigger {
      height: 2.75rem;
    }
  }
</style>
