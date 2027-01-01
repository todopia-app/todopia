<script lang="ts">
  import type { Commands } from "../../commands";
  import { locale, t } from "../../core/i18n";
  import { CURRENCY_IDS, type CurrencyId } from "../../life/domain/currencies";
  import { lifePreferences } from "../../life/preferences";
  import { preferences } from "../../model/settings";
  import type { SyncEngine } from "../../sync";
  import { Button, Segmented, TextInput } from "../../ui";
  import { installation } from "../../ui/install.svelte";
  import Group from "./Group.svelte";
  import Row from "./Row.svelte";
  import Switch from "./Switch.svelte";

  // The pages beside the calendar (ADR 0097): the side menu, what Today calls the person, the currency, the scene's sky,
  // and the app on this device (ADR 0079).
  let { commands, engine, userId }: { commands: Commands; engine: SyncEngine; userId: string | undefined } = $props();

  const loaded = $derived(userId !== undefined && engine.settingsOf(userId) !== undefined);
  const navHidden = $derived(preferences(engine, userId).navHidden);
  const life = $derived(lifePreferences(engine));

  const names = new Intl.DisplayNames(locale(), { type: "currency" });
  const currencies = CURRENCY_IDS.map((id) => ({ id, label: `${id} · ${names.of(id) ?? id}` }));

  const SKIES: { value: "outside" | "own"; label: string }[] = [
    { value: "outside", label: t("As outside") },
    { value: "own", label: t("My own hour") },
  ];

  const STEPS = {
    share: [t("Tap the share button of Safari."), t("Choose “Add to Home Screen”.")],
    menu: [t("Open the browser’s menu."), t("Choose “Install app” or “Add to Home screen”.")],
    browser: [t("Open todopia.app in Safari or Chrome: the app you came from cannot install it.")],
  };
  const way = $derived(installation.way);
</script>

<div class="groups">
  <Group label={t("Side menu")} disabled={!loaded}>
    <Row label={t("Side menu")} hint={t("Today, journal, books, money and the other pages beside the calendar. Hidden, they stay in ⌘K.")} as="label">
      {#snippet children({ hintId })}
        <Switch checked={!navHidden} describedby={hintId} onchange={() => commands.run("settings.sideMenu")} />
      {/snippet}
    </Row>
  </Group>
  <Group title={t("Today")}>
    <Row label={t("Your name")} hint={t("How Today says hello.")}>
      {#snippet children({ labelId })}
        <TextInput value={life.name} attrs={{ "aria-labelledby": labelId, maxlength: 60, autocomplete: "given-name", onchange: (e) => commands.run("life.setName", { name: e.currentTarget.value }) }} />
      {/snippet}
    </Row>
    <Row label={t("Today's sky")} hint={t("As outside: the sunrise, sunset and weather of your place. Or always the hour you like, chosen on the picture.")}>
      <Segmented label={t("Today's sky")} value={life.livingSky ? "outside" : "own"} options={SKIES} onselect={(sky) => (sky === "outside") !== life.livingSky && commands.run("life.livingSky")} />
    </Row>
    <Row label={t("Currency")} hint={t("For money and goals. Amounts are not converted.")}>
      {#snippet children({ labelId })}
        <select aria-labelledby={labelId} value={life.currency} onchange={(e) => commands.run("life.setCurrency", { currency: e.currentTarget.value as CurrencyId })}>
          {#each currencies as { id, label } (id)}<option value={id}>{label}</option>{/each}
        </select>
      {/snippet}
    </Row>
  </Group>
  {#if way}
    <Group title={t("On this device")}>
      <Row label={t("Install the app")} hint={way === "prompt" ? t("An icon of its own and a window without the browser.") : STEPS[way].join(" ")}>
        {#if way === "prompt"}<Button onclick={() => commands.run("app.install")}>{t("Install")}</Button>{/if}
      </Row>
    </Group>
  {/if}
</div>

<style>
  .groups {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }
  select {
    max-width: 15rem;
    height: 2.125rem;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-control);
    background: var(--muted);
    color: inherit;
    font: inherit;
    font-size: var(--text-13);
  }
</style>
