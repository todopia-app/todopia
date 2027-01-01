<script lang="ts">
  import { tick } from "svelte";
  import { t as tr } from "../lib/core/i18n";
  import type { Commands } from "../lib/commands";
  import { Popover, THEMES, type ThemeChoice } from "../lib/ui";
  import ThemePicker from "../lib/widgets/ThemePicker.svelte";

  // The top bar's theme window (themes spec): the picker in a popover under the Theme button, a lazy chunk.
  // Opening preloads every theme's sheet, so trying one on is instant; `Esc` or a press outside ends the try-on
  // and closes; a choice keeps it open for more comparing. Focus goes to the chosen tile.
  let {
    anchor,
    commands,
    choice,
    systemDark,
    onpreview,
    onclose,
  }: {
    anchor: HTMLElement | null;
    commands: Commands;
    choice: ThemeChoice;
    systemDark: boolean;
    onpreview: (id: string | null) => void;
    onclose: () => void;
  } = $props();

  let picker = $state<ThemePicker>();

  $effect(() => {
    for (const t of THEMES) void t.load?.().catch(() => {});
    void tick().then(() => picker?.focusChosen());
  });

  // While the window shows, its button says so (`aria-haspopup` + `aria-expanded`): screen readers hear it, and the app's
  // tooltip keeps off the button instead of covering the window (spec 2026-11-30-tooltips). Set here, in the lazy
  // window, since the shell has no room for an `IconButton` prop (ADR 0053). The anchor's button may be another popup's
  // (the account menu's avatar opens this window, quiet UI 2026-12-13): its own `aria-haspopup` comes back on close.
  $effect(() => {
    const button = anchor?.querySelector("button");
    const popup = button?.getAttribute("aria-haspopup");
    button?.setAttribute("aria-haspopup", "dialog");
    button?.setAttribute("aria-expanded", "true");
    return () => {
      if (popup) button?.setAttribute("aria-haspopup", popup);
      else button?.removeAttribute("aria-haspopup");
      button?.setAttribute("aria-expanded", "false");
    };
  });

  function close() {
    onpreview(null);
    onclose();
  }
</script>

<Popover {anchor} open label={tr("Theme")} placement="bottom-end" onclose={close} returnFocus={() => anchor?.querySelector("button")}>
  <div class="window">
    <ThemePicker bind:this={picker} {commands} {choice} {systemDark} {onpreview} />
  </div>
</Popover>

<style>
  .window {
    /* Two side-by-side Light | Dark columns: compact enough that the calendar stays visible during live hover preview. */
    width: 23.5rem;
    max-width: calc(100vw - 2 * var(--space-4));
    padding: 0.625rem;
  }
</style>
