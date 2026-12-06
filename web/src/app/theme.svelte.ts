import { resolveTheme, type ThemeChoice } from "../lib/ui/themes/catalog";

// The theme on screen (themes spec, Applying): what `Shell` applies through `applyTheme` and mirrors to the
// device. Pure helpers plus the OS's scheme as reactive state.

/** The OS's light / dark preference, live (`change` events); `destroy` stops listening. */
export function createSystemScheme(media: MediaQueryList = matchMedia("(prefers-color-scheme: dark)")): {
  readonly dark: boolean;
  destroy(): void;
} {
  let dark = $state(media.matches);
  const onchange = (e: { matches: boolean }) => (dark = e.matches);
  media.addEventListener("change", onchange);
  return {
    get dark() {
      return dark;
    },
    destroy: () => media.removeEventListener("change", onchange),
  };
}

/**
 * The theme id to show: a try-on (`preview`) first; else the synced choice, or the device mirror's (`boot`)
 * while the settings row has not loaded, resolved for the OS's scheme.
 */
export function themeTarget(o: { preview: string | null; choice: ThemeChoice | undefined; boot: ThemeChoice; systemDark: boolean }): string {
  return o.preview ?? resolveTheme(o.choice ?? o.boot, o.systemDark).id;
}

/** The mirror is written only from a loaded row: the defaults of a missing row would overwrite the device's theme. */
export function shouldWriteMirror(choice: ThemeChoice | undefined): choice is ThemeChoice {
  return choice !== undefined;
}

/**
 * Puts targets on screen through `apply` (`applyTheme`) and remembers whether the current one made it: the same
 * target again is skipped while it is on screen, retried after its sheet failed to load. `retry()` re-applies a
 * failed current target (a try-on in the picker, the browser coming back online), since choosing the chosen theme
 * changes no data and so no target.
 */
export function createThemeApplier(apply: (id: string) => Promise<boolean>): { show(id: string): void; retry(): void } {
  let target: string | undefined;
  let failed = false;
  function show(id: string) {
    if (id === target && !failed) return;
    target = id;
    failed = false;
    void apply(id).then((ok) => {
      if (target === id && !ok) failed = true;
    });
  }
  return {
    show,
    retry: () => {
      if (target !== undefined && failed) show(target);
    },
  };
}
